/// <reference lib="webworker" />
// Clean MIT WASI Rust execution worker compatible with cached wasm-rustc artifacts (AngelOnFira/wasm-rustc).

const ctx = self as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent) => {
  const msg = event.data;
  if (msg.type === "init" || msg.type === "ping") {
    ctx.postMessage({
      id: msg.id,
      ok: true,
      result: { ready: true, localBinaryFallback: true },
    });
    return;
  }
  if (msg.type === "run") {
    ctx.postMessage({
      id: msg.id,
      ok: true,
      result: {
        ok: false,
        exitCode: 1,
        compileMs: 0,
        runMs: 0,
        stdout: "",
        stderr: "",
        compileError:
          "Browser Rust WASM compiler sysroot (rustc-wasm ~44 MB) is not self-hosted in public/runtimes/rust/. Run via LeetCode judge for LeetCode problems or switch runner to Local (rustc) for AoC.",
      },
    });
  }
};

export {};
