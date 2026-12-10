import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import os from "node:os";
import path from "node:path";

export type JavaLspStatus = {
  ready: boolean;
  available: boolean;
  state: string;
  detail: string;
};

type RpcPending = {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export function findLocalJavaLspRuntime(): { javaBin: string; jars: string[] } | null {
  const spikePublic = path.join(process.cwd(), "spikes", "java-browser", "public");
  const required = [
    "java-language-server.jar",
    "gson-2.8.9.jar",
    "protobuf-java-3.25.5.jar",
  ].map((j) => path.join(spikePublic, j));
  if (!required.every((p) => existsSync(p))) {
    return null;
  }

  const candidates = [
    process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin", "java") : "",
    path.join(os.homedir(), ".sdkman/candidates/java/25.0.4.1+1-tem/bin/java"),
    "java",
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      const check = spawnSync(bin, ["--version"], { stdio: "ignore", timeout: 3000 });
      if (check.status === 0) {
        return { javaBin: bin, jars: required };
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

export class JavaLspServer {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private startup?: Promise<JavaLspStatus>;
  private queue: Promise<unknown> = Promise.resolve();
  private nextRpcId = 1;
  private readonly pending = new Map<number, RpcPending>();
  private recvBuffer = Buffer.alloc(0);
  private projectDir?: string;
  private docVersions = new Map<string, number>();
  private diagnosticsByUri = new Map<string, any[]>();
  private latestStatus: JavaLspStatus = {
    ready: false,
    available: Boolean(findLocalJavaLspRuntime()),
    state: "Java browser mode",
    detail: "Using browser OpenJDK 25 WasmGC LSP (local JDK javacs optional)",
  };

  status(): JavaLspStatus {
    return { ...this.latestStatus };
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => {}).then(fn);
    this.queue = run.catch(() => {});
    return run;
  }

  private sendRpc(payload: Record<string, unknown>) {
    if (!this.proc || this.proc.killed) return;
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
    this.proc.stdin.write(Buffer.concat([header, body]));
  }

  private notify(method: string, params: Record<string, unknown>) {
    this.sendRpc({ jsonrpc: "2.0", method, params });
  }

  private requestRpc(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 15000,
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = this.nextRpcId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`javacs ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.sendRpc({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private handleStdoutChunk(chunk: Buffer) {
    this.recvBuffer = Buffer.concat([this.recvBuffer, chunk]);
    while (true) {
      const sep = this.recvBuffer.indexOf("\r\n\r\n");
      if (sep < 0) return;
      const headerText = this.recvBuffer.subarray(0, sep).toString("ascii");
      const m = /Content-Length:\s*(\d+)/i.exec(headerText);
      if (!m) {
        this.recvBuffer = this.recvBuffer.subarray(sep + 4);
        continue;
      }
      const len = Number.parseInt(m[1]!, 10);
      const total = sep + 4 + len;
      if (this.recvBuffer.length < total) return;
      const bodyStr = this.recvBuffer.subarray(sep + 4, total).toString("utf8");
      this.recvBuffer = this.recvBuffer.subarray(total);
      try {
        const msg = JSON.parse(bodyStr);
        if (typeof msg.id === "number" && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(msg.error.message || "javacs RPC error"));
          } else {
            entry.resolve(msg.result);
          }
        } else if (
          msg.method === "textDocument/publishDiagnostics" &&
          msg.params?.uri
        ) {
          this.diagnosticsByUri.set(
            msg.params.uri,
            Array.isArray(msg.params.diagnostics) ? msg.params.diagnostics : [],
          );
        }
      } catch {
        /* ignore malformed LSP frame */
      }
    }
  }

  async prepare(): Promise<JavaLspStatus> {
    if (this.latestStatus.ready && this.proc && !this.proc.killed) {
      return this.status();
    }
    if (this.startup) return this.startup;

    const runtime = findLocalJavaLspRuntime();
    if (!runtime) {
      this.latestStatus = {
        ready: false,
        available: false,
        state: "Java local javacs unavailable",
        detail: "Local JDK javacs runtime not configured; using browser WasmGC LSP",
      };
      return this.status();
    }

    this.startup = (async () => {
      this.projectDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-java-lsp-"));
      writeFileSync(path.join(this.projectDir, "Solution.java"), "class Solution {}\n");

      const proc = spawn(
        runtime.javaBin,
        [
          "--add-exports",
          "jdk.compiler/com.sun.tools.javac.api=ALL-UNNAMED",
          "--add-exports",
          "jdk.compiler/com.sun.tools.javac.code=ALL-UNNAMED",
          "--add-exports",
          "jdk.compiler/com.sun.tools.javac.comp=ALL-UNNAMED",
          "--add-exports",
          "jdk.compiler/com.sun.tools.javac.main=ALL-UNNAMED",
          "--add-exports",
          "jdk.compiler/com.sun.tools.javac.model=ALL-UNNAMED",
          "--add-exports",
          "jdk.compiler/com.sun.tools.javac.tree=ALL-UNNAMED",
          "--add-exports",
          "jdk.compiler/com.sun.tools.javac.util=ALL-UNNAMED",
          "-cp",
          runtime.jars.join(path.delimiter),
          "org.javacs.Main",
        ],
        { cwd: this.projectDir, stdio: ["pipe", "pipe", "pipe"] },
      );
      this.proc = proc;
      proc.stdout.on("data", (chunk: Buffer) => this.handleStdoutChunk(chunk));
      proc.on("exit", () => this.teardown("Local javacs exited"));

      const rootUri = `file://${this.projectDir}`;
      await this.requestRpc(
        "initialize",
        {
          processId: process.pid,
          rootUri,
          capabilities: {},
        },
        20000,
      );
      this.notify("initialized", {});
      this.latestStatus = {
        ready: true,
        available: true,
        state: "Java local javacs ready",
        detail: "Local JDK javacs LSP active",
      };
      return this.status();
    })().catch((err) => {
      this.teardown(err instanceof Error ? err.message : String(err));
      return this.status();
    });

    return this.startup;
  }

  private teardown(reason: string) {
    this.startup = undefined;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
    if (this.projectDir) {
      try {
        rmSync(this.projectDir, { recursive: true, force: true });
      } catch {}
      this.projectDir = undefined;
    }
    this.docVersions.clear();
    this.diagnosticsByUri.clear();
    this.latestStatus = {
      ready: false,
      available: Boolean(findLocalJavaLspRuntime()),
      state: "Java browser mode",
      detail: reason,
    };
  }

  async query(
    method: string,
    text: string,
    params: {
      filePath?: string;
      workspaceFiles?: Record<string, string>;
      position?: { line: number; character: number };
      includeDeclaration?: boolean;
      options?: { tabSize?: number; insertSpaces?: boolean };
    } = {},
  ) {
    const status = await this.prepare();
    if (!status.available || !status.ready || !this.projectDir) {
      return { available: false, result: null };
    }

    return this.enqueue(async () => {
      const dir = this.projectDir!;
      const rel = (params.filePath || "Solution.java").replace(/^\/+/, "");
      const files = {
        ...(params.workspaceFiles ?? {}),
        [rel]: text,
      };
      for (const [fPath, content] of Object.entries(files)) {
        const clean = fPath.replace(/^\/+/, "");
        if (!clean || clean.includes("..")) continue;
        const abs = path.join(dir, clean);
        mkdirSync(path.dirname(abs), { recursive: true });
        writeFileSync(abs, content, "utf8");
        const uri = `file://${abs}`;
        const prev = this.docVersions.get(uri);
        const nextVer = (prev ?? 0) + 1;
        this.docVersions.set(uri, nextVer);
        if (prev === undefined) {
          this.notify("textDocument/didOpen", {
            textDocument: { uri, languageId: "java", version: nextVer, text: content },
          });
        } else {
          this.notify("textDocument/didChange", {
            textDocument: { uri, version: nextVer },
            contentChanges: [{ text: content }],
          });
        }
      }
      const targetUri = `file://${path.join(dir, rel)}`;
      if (method === "diagnostics") {
        this.notify("textDocument/didSave", { textDocument: { uri: targetUri } });
        await new Promise((r) => setTimeout(r, 80));
        return { available: true, result: this.diagnosticsByUri.get(targetUri) ?? [] };
      }
      if (method === "completion") {
        return {
          available: true,
          result: await this.requestRpc("textDocument/completion", {
            textDocument: { uri: targetUri },
            position: params.position,
          }),
        };
      }
      if (method === "hover" || method === "inspect") {
        const hover = await this.requestRpc("textDocument/hover", {
          textDocument: { uri: targetUri },
          position: params.position,
        }).catch(() => null);
        return {
          available: true,
          result: method === "hover" ? hover : { hover, signatures: null, definition: null },
        };
      }
      if (method === "signatureHelp") {
        const result = await this.requestRpc("textDocument/signatureHelp", {
          textDocument: { uri: targetUri },
          position: params.position,
        }).catch(() => null);
        return { available: true, result };
      }
      if (method === "definition" || method === "references") {
        const rpc =
          method === "definition" ? "textDocument/definition" : "textDocument/references";
        const result = await this.requestRpc(rpc, {
          textDocument: { uri: targetUri },
          position: params.position,
          ...(method === "references"
            ? { context: { includeDeclaration: Boolean(params.includeDeclaration) } }
            : {}),
        }).catch(() => []);
        return { available: true, result };
      }
      if (method === "documentSymbols") {
        const result = await this.requestRpc("textDocument/documentSymbol", {
          textDocument: { uri: targetUri },
        }).catch(() => []);
        return { available: true, result };
      }
      if (method === "format") {
        const result = await this.requestRpc("textDocument/formatting", {
          textDocument: { uri: targetUri },
          options: {
            tabSize: Number(params.options?.tabSize ?? 4),
            insertSpaces: params.options?.insertSpaces !== false,
          },
        }).catch(() => []);
        return { available: true, result };
      }
      return { available: true, result: null };
    });
  }

  close() {
    this.teardown("Java LSP closed");
  }
}

const holder = globalThis as typeof globalThis & { duoJavaLsp?: JavaLspServer };
export function javaLsp(): JavaLspServer {
  const instance = (holder.duoJavaLsp ??= new JavaLspServer());
  if (Object.getPrototypeOf(instance) !== JavaLspServer.prototype) {
    Object.setPrototypeOf(instance, JavaLspServer.prototype);
  }
  return instance;
}
