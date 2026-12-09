import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type RustLspStatus = {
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

export function findRustAnalyzerBinary(): string | null {
  try {
    const check = spawnSync("rust-analyzer", ["--version"], {
      stdio: "ignore",
      timeout: 3000,
    });
    if (check.status === 0) return "rust-analyzer";
  } catch {
    /* not in PATH */
  }
  return null;
}

export class RustLspServer {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private startup?: Promise<RustLspStatus>;
  private queue: Promise<unknown> = Promise.resolve();
  private nextRpcId = 1;
  private readonly pending = new Map<number, RpcPending>();
  private recvBuffer = Buffer.alloc(0);
  private projectDir?: string;
  private docVersions = new Map<string, number>();
  private diagnosticsByUri = new Map<string, any[]>();
  private latestStatus: RustLspStatus = {
    ready: false,
    available: Boolean(findRustAnalyzerBinary()),
    state: "Rust browser mode",
    detail: "Using browser Rust stdlib LSP (rust-analyzer optional locally)",
  };

  status(): RustLspStatus {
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
        reject(new Error(`rust-analyzer ${method} timed out`));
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
            entry.reject(new Error(msg.error.message || "rust-analyzer RPC error"));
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

  async prepare(): Promise<RustLspStatus> {
    if (this.latestStatus.ready && this.proc && !this.proc.killed) {
      return this.status();
    }
    if (this.startup) return this.startup;

    const bin = findRustAnalyzerBinary();
    if (!bin) {
      this.latestStatus = {
        ready: false,
        available: false,
        state: "Rust unavailable locally",
        detail: "rust-analyzer not installed locally; using browser stdlib LSP",
      };
      return this.status();
    }

    this.startup = (async () => {
      this.projectDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-rust-lsp-"));
      mkdirSync(path.join(this.projectDir, "src"), { recursive: true });
      writeFileSync(
        path.join(this.projectDir, "Cargo.toml"),
        '[package]\nname = "workspace"\nversion = "0.1.0"\nedition = "2024"\n',
      );
      writeFileSync(
        path.join(this.projectDir, "src", "main.rs"),
        "fn main() {}\n",
      );
      const proc = spawn(bin, [], {
        cwd: this.projectDir,
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.proc = proc;
      proc.stdout.on("data", (chunk: Buffer) => this.handleStdoutChunk(chunk));
      proc.on("exit", () => this.teardown("rust-analyzer exited"));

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
        state: "Rust analyzer ready",
        detail: "Local rust-analyzer LSP active",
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
      available: Boolean(findRustAnalyzerBinary()),
      state: "Rust sleeping",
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
      range?: any;
      newName?: string;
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
      const rel = (params.filePath || "src/main.rs").replace(/^\/+/, "");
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
            textDocument: { uri, languageId: "rust", version: nextVer, text: content },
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
        await new Promise((r) => setTimeout(r, 80));
        return {
          available: true,
          result: this.diagnosticsByUri.get(targetUri) ?? [],
        };
      }
      if (method === "completion") {
        const res = await this.requestRpc("textDocument/completion", {
          textDocument: { uri: targetUri },
          position: params.position,
        });
        return { available: true, result: res };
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
        const res = await this.requestRpc("textDocument/signatureHelp", {
          textDocument: { uri: targetUri },
          position: params.position,
        }).catch(() => null);
        return { available: true, result: res };
      }
      if (method === "definition" || method === "references") {
        const rpc =
          method === "definition" ? "textDocument/definition" : "textDocument/references";
        const res = await this.requestRpc(rpc, {
          textDocument: { uri: targetUri },
          position: params.position,
          ...(method === "references"
            ? { context: { includeDeclaration: Boolean(params.includeDeclaration) } }
            : {}),
        }).catch(() => []);
        return { available: true, result: res };
      }
      if (method === "documentSymbols") {
        const res = await this.requestRpc("textDocument/documentSymbol", {
          textDocument: { uri: targetUri },
        }).catch(() => []);
        return { available: true, result: res };
      }
      if (method === "prepareRename") {
        const res = await this.requestRpc("textDocument/prepareRename", {
          textDocument: { uri: targetUri },
          position: params.position,
        }).catch(() => null);
        return { available: true, result: res };
      }
      if (method === "rename") {
        const res = await this.requestRpc("textDocument/rename", {
          textDocument: { uri: targetUri },
          position: params.position,
          newName: String(params.newName ?? ""),
        }).catch(() => null);
        return { available: true, result: res };
      }
      if (method === "format") {
        const res = await this.requestRpc("textDocument/formatting", {
          textDocument: { uri: targetUri },
          options: {
            tabSize: Number(params.options?.tabSize ?? 4),
            insertSpaces: params.options?.insertSpaces !== false,
          },
        }).catch(() => []);
        return { available: true, result: res };
      }
      return { available: true, result: null };
    });
  }

  close() {
    this.teardown("Rust LSP closed");
  }
}

const holder = globalThis as typeof globalThis & { duoRustLsp?: RustLspServer };
export function rustLsp(): RustLspServer {
  const instance = (holder.duoRustLsp ??= new RustLspServer());
  if (Object.getPrototypeOf(instance) !== RustLspServer.prototype) {
    Object.setPrototypeOf(instance, RustLspServer.prototype);
  }
  return instance;
}
