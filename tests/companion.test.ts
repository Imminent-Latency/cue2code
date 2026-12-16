import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  assertPathInAllowedRoots,
  createCompanionServer,
  decodeWsFrames,
  encodeWsTextFrame,
  isOriginAllowed,
  verifyPairingToken,
} from "@cue2code/companion";
import { HttpWsBridgeTransport } from "@cue2code/agents";
import { createPinnedHostExtensions } from "../tools/cue2code-acp-host.mjs";

type UpgradeResult = {
  statusCode: number;
  head: string;
  socket: net.Socket;
  extra: Buffer;
};

function encodeMaskedClientFrame(opcode: number, payload: Buffer): Buffer {
  const mask = randomBytes(4);
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
  } else {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const maskedPayload = Buffer.from(payload);
  for (let i = 0; i < maskedPayload.length; i++) {
    maskedPayload[i] ^= mask[i & 3]!;
  }
  return Buffer.concat([header, mask, maskedPayload]);
}

function encodeMaskedClientTextFrame(text: string): Buffer {
  return encodeMaskedClientFrame(0x1, Buffer.from(text, "utf8"));
}

function rawUpgradeRequest(
  opts: {
    port: number;
    pathWithQuery: string;
    headers?: Record<string, string>;
  },
  openSockets?: Set<net.Socket>,
): Promise<UpgradeResult> {
  const { port, pathWithQuery, headers = {} } = opts;
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    openSockets?.add(socket);
    let buf: Buffer = Buffer.alloc(0);
    socket.on("error", reject);
    socket.on("connect", () => {
      const wsKey = randomBytes(16).toString("base64");
      const lines = [
        `GET ${pathWithQuery} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${wsKey}`,
        "Sec-WebSocket-Version: 13",
        ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
        "",
        "",
      ];
      socket.write(lines.join("\r\n"));
    });
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const sep = buf.indexOf("\r\n\r\n");
      if (sep >= 0) {
        socket.off("data", onData);
        const head = buf.subarray(0, sep).toString("utf8");
        const statusLine = head.split("\r\n")[0] ?? "";
        const statusCode = Number(statusLine.split(" ")[1] ?? 0);
        resolve({ statusCode, head, socket, extra: buf.subarray(sep + 4) });
      }
    };
    socket.on("data", onData);
  });
}

test("Companion security enforces origin allowlist, constant-time token check, and symlink-safe workspace jail", () => {
  assert.equal(isOriginAllowed("http://127.0.0.1:4318"), true);
  assert.equal(isOriginAllowed("http://localhost:3000"), true);
  assert.equal(isOriginAllowed("https://evil.example"), false);
  assert.equal(isOriginAllowed(undefined), false);
  assert.equal(isOriginAllowed("null"), false);

  assert.equal(verifyPairingToken("abc123", "abc123"), true);
  assert.equal(verifyPairingToken("abc124", "abc123"), false);
  assert.equal(verifyPairingToken("short", "longer"), false);

  const tmp = mkdtempSync(path.join(os.tmpdir(), "cue2code-sec-"));
  const workspace = path.join(tmp, "ws");
  const outside = path.join(tmp, "outside.txt");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(outside, "secret", "utf8");
  const linkPath = path.join(workspace, "escape-link.txt");
  symlinkSync(outside, linkPath);

  try {
    assert.ok(assertPathInAllowedRoots(path.join(workspace, "ok.txt"), [workspace]));
    assert.throws(
      () => assertPathInAllowedRoots(path.join(workspace, "../outside.txt"), [workspace]),
      /escapes/,
    );
    assert.throws(
      () => assertPathInAllowedRoots(linkPath, [workspace]),
      /escapes/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("decodeWsFrames handles byte-by-byte fragmentation, 16-bit extended payloads, and maxPayloadBytes limit", () => {
  const longText = "x".repeat(300);
  const frame = encodeWsTextFrame(longText);
  let buf: Buffer = Buffer.alloc(0);
  const decoded: Array<{ opcode: number; text: string }> = [];
  for (let i = 0; i < frame.length; i += 7) {
    buf = Buffer.concat([buf, frame.subarray(i, i + 7)]);
    const { frames, rest } = decodeWsFrames(buf);
    buf = Buffer.from(rest);
    for (const f of frames) {
      decoded.push({ opcode: f.opcode, text: f.payload.toString("utf8") });
    }
  }
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0]?.text, longText);
  assert.equal(buf.length, 0);

  assert.throws(
    () => decodeWsFrames(encodeMaskedClientTextFrame("too-big-payload"), 8),
    /max payload limit/,
  );
});

test("Companion WebSocket server enforces CSWSH, handles jailed fs/list + Ping/Pong + Close + invalid JSON, and pairs with HttpWsBridgeTransport", async (t) => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "cue2code-comp-ws-"));
  writeFileSync(path.join(workspace, "hello.txt"), "hi", "utf8");
  mkdirSync(path.join(workspace, ".git"), { recursive: true });
  writeFileSync(path.join(workspace, ".git", "config"), "ignored", "utf8");
  mkdirSync(path.join(workspace, "node_modules", "pkg"), { recursive: true });
  writeFileSync(path.join(workspace, "node_modules", "pkg", "index.js"), "ignored", "utf8");

  const openSockets = new Set<net.Socket>();
  const server = await createCompanionServer({
    port: 0,
    allowedWorkspaces: [workspace],
    lspServers: {
      rust: { command: process.execPath },
    },
    runners: {
      echo: { command: process.execPath, args: ["-e", "console.log('pinned-ok')"] },
    },
    acpProviders: [{ id: "mock-acp", label: "Mock ACP", authMode: "local" }],
  });
  t.after(async () => {
    for (const sock of openSockets) sock.destroy();
    await server.close();
    rmSync(workspace, { recursive: true, force: true });
  });

  // HTTP /health allows trusted origins and rejects foreign ones
  const healthOk = await fetch(`http://127.0.0.1:${server.port}/health`, {
    headers: { Origin: "http://127.0.0.1:4318" },
  });
  assert.equal(healthOk.status, 200);
  const healthBad = await fetch(`http://127.0.0.1:${server.port}/health`, {
    headers: { Origin: "https://evil.example" },
  });
  assert.equal(healthBad.status, 403);

  // Missing or foreign Origin rejected with 403
  const missingOrigin = await rawUpgradeRequest(
    { port: server.port, pathWithQuery: `/bridge?token=${server.token}` },
    openSockets,
  );
  assert.equal(missingOrigin.statusCode, 403);
  missingOrigin.socket.destroy();

  const foreignOrigin = await rawUpgradeRequest(
    {
      port: server.port,
      pathWithQuery: `/bridge?token=${server.token}`,
      headers: { Origin: "https://evil.example" },
    },
    openSockets,
  );
  assert.equal(foreignOrigin.statusCode, 403);
  foreignOrigin.socket.destroy();

  // Wrong pairing token rejected with 401
  const badToken = await rawUpgradeRequest(
    {
      port: server.port,
      pathWithQuery: `/bridge?token=wrong`,
      headers: { Origin: "http://127.0.0.1:4318" },
    },
    openSockets,
  );
  assert.equal(badToken.statusCode, 401);
  badToken.socket.destroy();

  // Valid Origin + pairing token succeeds and exercises RPC
  const conn = await rawUpgradeRequest(
    {
      port: server.port,
      pathWithQuery: `/bridge?token=${server.token}`,
      headers: { Origin: "http://127.0.0.1:4318" },
    },
    openSockets,
  );
  assert.equal(conn.statusCode, 101);

  let rx: Buffer = conn.extra;
  const nextFrame = (predicate: (f: { opcode: number; payload: Buffer }) => boolean): Promise<{ opcode: number; payload: Buffer }> =>
    new Promise((resolve) => {
      const scan = () => {
        const { frames, rest } = decodeWsFrames(rx);
        rx = Buffer.from(rest);
        for (const f of frames) {
          if (predicate(f)) return f;
        }
        return null;
      };
      const immediate = scan();
      if (immediate) {
        resolve(immediate);
        return;
      }
      const onData = (chunk: Buffer) => {
        rx = Buffer.concat([rx, chunk]);
        const hit = scan();
        if (hit) {
          conn.socket.off("data", onData);
          resolve(hit);
        }
      };
      conn.socket.on("data", onData);
    });

  const callRpc = async (
    id: number,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<any> => {
    const p = nextFrame((f) => f.opcode === 0x1);
    conn.socket.write(
      encodeMaskedClientTextFrame(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      ),
    );
    const frame = await p;
    return JSON.parse(frame.payload.toString("utf8"));
  };

  const caps = await callRpc(1, "bridge/capabilities");
  assert.equal(caps.result.version, "0.1.0");
  assert.equal(caps.result.providers[0]?.id, "mock-acp");

  const writeRes = await callRpc(2, "fs/write", {
    path: "sub/new.py",
    content: "print(42)\n",
  });
  assert.equal(writeRes.result.ok, true);

  const listRes = await callRpc(3, "fs/list", {});
  assert.deepEqual(Object.keys(listRes.result.files).sort(), ["hello.txt", "sub/new.py"]);

  const readRes = await callRpc(4, "fs/read", { path: "sub/new.py" });
  assert.equal(readRes.result.content, "print(42)\n");

  const escapeRes = await callRpc(5, "fs/read", { path: "../../etc/passwd" });
  assert.match(escapeRes.error.message, /escapes/);

  const unpinnedRunner = await callRpc(6, "runner/exec", { runnerId: "rm-rf" });
  assert.match(unpinnedRunner.error.message, /not pinned/);

  const pinnedRun = await callRpc(7, "runner/exec", { runnerId: "echo" });
  assert.match(pinnedRun.result.stdout, /pinned-ok/);

  // Invalid JSON returns JSON-RPC Parse error (-32700)
  const parseErrPromise = nextFrame((f) => f.opcode === 0x1);
  conn.socket.write(encodeMaskedClientTextFrame("{not-json"));
  const parseErr = JSON.parse((await parseErrPromise).payload.toString("utf8"));
  assert.equal(parseErr.error.code, -32700);

  // Ping (0x9) echoes Pong (0xa) with matching payload
  const pongPromise = nextFrame((f) => f.opcode === 0xa);
  conn.socket.write(encodeMaskedClientFrame(0x9, Buffer.from("ping-1")));
  const pong = await pongPromise;
  assert.equal(pong.payload.toString("utf8"), "ping-1");

  // Close (0x8) echoes Close (0x8)
  const closePromise = nextFrame((f) => f.opcode === 0x8);
  conn.socket.write(encodeMaskedClientFrame(0x8, Buffer.from([0x03, 0xe8])));
  const closeFrame = await closePromise;
  assert.equal(closeFrame.payload.readUInt16BE(0), 1000);
  conn.socket.destroy();

  // HttpWsBridgeTransport works with live companion server via custom WebSocket adapter
  class LoopbackTestWs extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = 0;
    private sock?: net.Socket;
    private buf: Buffer = Buffer.alloc(0);
    constructor(url: string) {
      super();
      const parsed = new URL(url);
      void rawUpgradeRequest(
        {
          port: Number(parsed.port),
          pathWithQuery: `${parsed.pathname}${parsed.search}`,
          headers: { Origin: "http://127.0.0.1:4318" },
        },
        openSockets,
      ).then((res) => {
        if (res.statusCode !== 101) {
          this.dispatchEvent(new Event("error"));
          return;
        }
        this.sock = res.socket;
        this.buf = res.extra;
        this.readyState = 1;
        this.sock.on("data", (chunk: Buffer) => {
          this.buf = Buffer.concat([this.buf, chunk]);
          const { frames, rest } = decodeWsFrames(this.buf);
          this.buf = Buffer.from(rest);
          for (const f of frames) {
            if (f.opcode === 0x1) {
              this.dispatchEvent(
                new MessageEvent("message", { data: f.payload.toString("utf8") }),
              );
            }
          }
        });
        this.dispatchEvent(new Event("open"));
      });
    }
    send(data: string) {
      this.sock?.write(encodeMaskedClientTextFrame(String(data)));
    }
    close() {
      this.readyState = 3;
      this.sock?.destroy();
    }
  }

  const transport = new HttpWsBridgeTransport({
    url: server.url,
    token: server.token,
    WebSocketImpl: LoopbackTestWs as unknown as typeof WebSocket,
  });
  const cap = await transport.probe();
  assert.equal(cap.available, true);
  assert.equal(cap.providers[0]?.id, "mock-acp");
  transport.dispose();
});

test("Native Messaging pinned host extensions stay disabled by default and enforce workspace/allowlist jails", () => {
  const defaultHost = createPinnedHostExtensions({});
  assert.equal(defaultHost.capabilities().fsEnabled, false);
  assert.throws(() => defaultHost.handle("fs/list", {}), /disabled/);
  assert.throws(
    () => defaultHost.handle("lsp/probe", { serverId: "bash" }),
    /not pinned/,
  );

  const ws = mkdtempSync(path.join(os.tmpdir(), "cue2code-host-pin-"));
  writeFileSync(path.join(ws, "main.rs"), "fn main() {}\n", "utf8");
  try {
    const pinnedHost = createPinnedHostExtensions({
      allowedWorkspaces: [ws],
      lspServers: { rust: { command: "rust-analyzer" } },
      runners: { rust: { command: "rustc" } },
    });
    assert.equal(pinnedHost.capabilities().fsEnabled, true);
    const list = pinnedHost.handle("fs/list", {});
    assert.equal(list.entries?.[0]?.name, "main.rs");
    assert.equal(pinnedHost.handle("lsp/probe", { serverId: "rust" }).command, "rust-analyzer");
    assert.throws(
      () => pinnedHost.handle("fs/read", { path: "../../etc/passwd" }),
      /escapes/,
    );
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("Chrome extension manifest declares pre-granted AoC/Systems Check hosts and lazy optional permissions for LeetCode/Ollama", () => {
  const manifest = JSON.parse(
    readFileSync("spikes/leetcode/extension/manifest.json", "utf8"),
  );
  assert.deepEqual(manifest.permissions, [
    "storage",
    "declarativeNetRequestWithHostAccess",
  ]);
  assert.deepEqual(manifest.optional_permissions, [
    "cookies",
    "nativeMessaging",
  ]);
  assert.deepEqual(manifest.host_permissions, [
    "https://adventofcode.com/*",
    "https://systemscheck.dev/*",
  ]);
  assert.deepEqual(manifest.optional_host_permissions, [
    "https://leetcode.com/*",
    "http://127.0.0.1/*",
    "http://localhost/*",
  ]);
});
