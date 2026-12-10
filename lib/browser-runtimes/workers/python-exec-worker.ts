/// <reference lib="webworker" />
import { runtimeFetchInit, workerRuntimeAssetUrl } from "../asset-cache";

const ctx = self as DedicatedWorkerGlobalScope;

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

let pyodide: any = null;
let sortedLoaded = false;

const readyPromise = (async () => {
  const mod = await dynamicImport(
    workerRuntimeAssetUrl("/runtimes/python/pyodide/pyodide.mjs"),
  );
  pyodide = await mod.loadPyodide({
    indexURL: `${workerRuntimeAssetUrl("/runtimes/python/pyodide")}/`,
  });
})();

async function ensureSortedContainers() {
  if (sortedLoaded) return;
  try {
    const sortedUrl = workerRuntimeAssetUrl(
      "/runtimes/python/sortedcontainers-files.json",
    );
    const res = await fetch(sortedUrl, runtimeFetchInit(sortedUrl));
    if (!res.ok) return;
    const files: Record<string, string> = await res.json();
    for (const [relPath, body] of Object.entries(files)) {
      const abs = `/site-packages/${relPath.replace(/^\/+/, "")}`;
      const dir = abs.slice(0, abs.lastIndexOf("/")) || "/";
      pyodide.FS.mkdirTree(dir);
      pyodide.FS.writeFile(abs, body);
    }
    sortedLoaded = true;
  } catch {
    /* Optional sortedcontainers bundle missing */
  }
}

ctx.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  try {
    await readyPromise;

    if (msg.type === "init" || msg.type === "ping") {
      await ensureSortedContainers();
      ctx.postMessage({ id: msg.id, ok: true, result: { version: pyodide.version } });
      return;
    }

    if (msg.type === "run") {
      await ensureSortedContainers();
      const {
        code = "",
        entryPath = "main.py",
        files = {},
        stdinText = "",
        args = [],
      } = msg;

      const out: string[] = [];
      const errOut: string[] = [];
      let stdinConsumed = false;
      pyodide.setStdout({ batched: (line: string) => out.push(line) });
      pyodide.setStderr({ batched: (line: string) => errOut.push(line) });
      pyodide.setStdin({
        stdin: () => {
          if (stdinConsumed || !stdinText) return undefined;
          stdinConsumed = true;
          return stdinText;
        },
      });

      pyodide.FS.mkdirTree("/work");
      pyodide.FS.chdir("/work");

      for (const [rawPath, content] of Object.entries(files as Record<string, string>)) {
        const abs = rawPath.startsWith("/") ? rawPath : `/work/${rawPath}`;
        const dir = abs.slice(0, abs.lastIndexOf("/")) || "/";
        pyodide.FS.mkdirTree(dir);
        pyodide.FS.writeFile(abs, content);
      }

      const normEntry = String(entryPath).replace(/^\/+/, "") || "main.py";
      const entryDir = normEntry.includes("/")
        ? `/work/${normEntry.slice(0, normEntry.lastIndexOf("/"))}`
        : "/work";
      const pyPaths = ["/site-packages", "/work", "/work/src", entryDir];

      pyodide.globals.set("__cue_code__", code);
      pyodide.globals.set("__cue_entry__", normEntry);
      pyodide.globals.set("__cue_paths__", pyodide.toPy([...new Set(pyPaths)]));
      pyodide.globals.set("__cue_argv__", pyodide.toPy([normEntry, ...(Array.isArray(args) ? args : [])]));

      const t0 = performance.now();
      let ok = true;
      let exc: string | null = null;
      try {
        await pyodide.runPythonAsync(`
import sys
for __p in list(__cue_paths__):
    if __p not in sys.path:
        sys.path.insert(0, __p)
sys.argv = list(__cue_argv__)
__ns = {"__name__": "__main__", "__file__": "/work/" + __cue_entry__}
exec(compile(__cue_code__, "/work/" + __cue_entry__, "exec"), __ns, __ns)
`);
      } catch (err) {
        ok = false;
        exc = err instanceof Error ? err.message : String(err);
      }
      const runMs = Math.round(performance.now() - t0);
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: {
          ok,
          exitCode: ok ? 0 : 1,
          runMs,
          stdout: out.join("\n") + (out.length ? "\n" : ""),
          stderr:
            errOut.join("\n") +
            (errOut.length && exc ? "\n" : "") +
            (exc ?? ""),
        },
      });
      return;
    }

    ctx.postMessage({ id: msg.id, ok: false, error: `Unknown python-exec message: ${msg.type}` });
  } catch (err) {
    ctx.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export {};
