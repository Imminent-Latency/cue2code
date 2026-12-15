/// <reference lib="webworker" />
import { runtimeFetchInit, workerRuntimeAssetUrl } from "../asset-cache";

const ctx = self as DedicatedWorkerGlobalScope;

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

let QuickJS: any = null;
let libsGlobalSource = "";
let sucraseTransform: ((code: string, opts: { transforms: string[] }) => { code: string }) | null = null;

const readyPromise = (async () => {
  const qjsUrl = workerRuntimeAssetUrl("/runtimes/js/quickjs-ng.mjs");
  const libsUrl = workerRuntimeAssetUrl("/runtimes/js/leetcode-js-libs.global.js");
  const sucraseUrl = workerRuntimeAssetUrl("/runtimes/js/sucrase.mjs");
  const [qjsMod, libsTxt, sucraseMod] = await Promise.all([
    dynamicImport(qjsUrl),
    fetch(libsUrl, runtimeFetchInit(libsUrl)).then((r) => r.text()),
    dynamicImport(sucraseUrl),
  ]);
  QuickJS = await qjsMod.newQuickJSWASMModuleFromVariant(qjsMod.quickjsNgVariant);
  libsGlobalSource = libsTxt;
  sucraseTransform = sucraseMod.transform;
})();

function stripTsIfNeeded(code: string, isTs: boolean): string {
  if (!isTs) return code;
  if (!sucraseTransform) throw new Error("Sucrase TypeScript stripper unavailable");
  return sucraseTransform(code, { transforms: ["typescript"] }).code;
}

function installGlobals(vm: any, stdoutLines: string[], stderrLines: string[], stdinText: string, files: Record<string, string>) {
  const stringifyArg = (h: any) => {
    const v = vm.dump(h);
    return typeof v === "string" ? v : JSON.stringify(v);
  };
  const logFn = vm.newFunction("log", (...args: any[]) => {
    stdoutLines.push(args.map(stringifyArg).join(" "));
  });
  const errFn = vm.newFunction("error", (...args: any[]) => {
    stderrLines.push(args.map(stringifyArg).join(" "));
  });
  const con = vm.newObject();
  vm.setProp(con, "log", logFn);
  vm.setProp(con, "info", logFn);
  vm.setProp(con, "warn", errFn);
  vm.setProp(con, "error", errFn);
  vm.setProp(vm.global, "console", con);
  logFn.dispose();
  errFn.dispose();
  con.dispose();

  const filesJson = vm.newString(JSON.stringify(files));
  const stdinHandle = vm.newString(stdinText);
  vm.setProp(vm.global, "__CUE_FILES_JSON__", filesJson);
  vm.setProp(vm.global, "__CUE_STDIN__", stdinHandle);
  filesJson.dispose();
  stdinHandle.dispose();

  const setupRes = vm.evalCode(
    `${libsGlobalSource}
Object.assign(globalThis, __LCLibs);
const __cueFiles = JSON.parse(__CUE_FILES_JSON__);
globalThis.readFileText = (path) => {
  const clean = String(path || "").replace(/^\\.?\\//, "");
  if (clean in __cueFiles) return __cueFiles[clean];
  if (("src/" + clean) in __cueFiles) return __cueFiles["src/" + clean];
  throw new Error("File not found in /work: " + path);
};
globalThis.readStdin = () => __CUE_STDIN__;
`,
    "cue-bootstrap.js",
  );
  if (setupRes.error) {
    const msg = JSON.stringify(vm.dump(setupRes.error));
    setupRes.error.dispose();
    throw new Error(`JS runtime bootstrap error: ${msg}`);
  }
  setupRes.value.dispose();
}

ctx.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  try {
    await readyPromise;

    if (msg.type === "init" || msg.type === "ping") {
      ctx.postMessage({ id: msg.id, ok: true, result: { ready: true, engine: "quickjs-ng" } });
      return;
    }

    if (msg.type === "run") {
      const {
        code = "",
        entryPath = "main.js",
        files = {},
        stdinText = "",
        isTs = false,
        timeoutMs = 10_000,
        memoryLimitBytes = 64 * 1024 * 1024,
      } = msg;

      const rt = QuickJS.newRuntime();
      if (memoryLimitBytes > 0) rt.setMemoryLimit(memoryLimitBytes);
      let startExec = performance.now();
      let timedOut = false;
      if (timeoutMs > 0) {
        rt.setInterruptHandler(() => {
          if (performance.now() - startExec > timeoutMs) {
            timedOut = true;
            return true;
          }
          return false;
        });
      }

      const rawFiles = (files ?? {}) as Record<string, string>;
      const moduleMap = new Map<string, string>();
      for (const [k, v] of Object.entries(rawFiles)) {
        const clean = k.replace(/^\.?\//, "");
        const needsTs = isTs || clean.endsWith(".ts") || clean.endsWith(".mts");
        if (clean.endsWith(".js") || clean.endsWith(".mjs") || clean.endsWith(".ts") || clean.endsWith(".mts")) {
          moduleMap.set(clean, stripTsIfNeeded(v, needsTs));
        }
      }

      rt.setModuleLoader((moduleName: string) => {
        const clean = moduleName.replace(/^\.?\//, "");
        const candidates = [
          clean,
          `src/${clean}`,
          `${clean}.ts`,
          `${clean}.mts`,
          `${clean}.js`,
          `${clean}.mjs`,
          `src/${clean}.ts`,
          `src/${clean}.mts`,
          `src/${clean}.js`,
          `src/${clean}.mjs`,
          `${clean}/index.ts`,
          `${clean}/index.js`,
          `${clean}/index.mts`,
          `${clean}/index.mjs`,
          `src/${clean}/index.ts`,
          `src/${clean}/index.js`,
          `src/${clean}/index.mts`,
          `src/${clean}/index.mjs`,
        ];
        for (const cand of candidates) {
          const hit = moduleMap.get(cand);
          if (hit !== undefined) return hit;
        }
        return { error: new Error(`Cannot find module '${moduleName}'`) };
      });

      const vm = rt.newContext();
      const stdoutLines: string[] = [];
      const stderrLines: string[] = [];
      installGlobals(vm, stdoutLines, stderrLines, String(stdinText), rawFiles);

      const t0 = performance.now();
      let compileMs = 0;
      let jsCode = "";
      try {
        jsCode = stripTsIfNeeded(String(code), Boolean(isTs));
        compileMs = Math.round(performance.now() - t0);
      } catch (err) {
        vm.dispose();
        rt.dispose();
        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: {
            ok: false,
            exitCode: 1,
            compileMs: Math.round(performance.now() - t0),
            runMs: 0,
            stdout: "",
            stderr: "",
            compileError: err instanceof Error ? err.message : String(err),
          },
        });
        return;
      }

      const hasModules = moduleMap.size > 0 || /^\s*(?:import|export)\s/m.test(jsCode);
      startExec = performance.now();
      const res = vm.evalCode(
        jsCode,
        String(entryPath).replace(/^\/+/, "") || "main.js",
        hasModules ? { type: "module" } : undefined,
      );
      const runMs = Math.round(performance.now() - startExec);

      let ok = true;
      let runtimeErr = "";
      if (res.error) {
        ok = false;
        const dumped = vm.dump(res.error);
        runtimeErr =
          typeof dumped === "string"
            ? dumped
            : dumped?.message
              ? `${dumped.name || "Error"}: ${dumped.message}${dumped.stack ? "\n" + dumped.stack : ""}`
              : JSON.stringify(dumped);
        res.error.dispose();
      } else {
        res.value.dispose();
      }

      vm.dispose();
      rt.dispose();

      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: {
          ok,
          timedOut,
          exitCode: ok ? 0 : 1,
          compileMs,
          runMs,
          stdout: stdoutLines.join("\n") + (stdoutLines.length ? "\n" : ""),
          stderr:
            stderrLines.join("\n") +
            (stderrLines.length && runtimeErr ? "\n" : "") +
            runtimeErr,
        },
      });
      return;
    }

    ctx.postMessage({ id: msg.id, ok: false, error: `Unknown js-exec message: ${msg.type}` });
  } catch (err) {
    ctx.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export {};
