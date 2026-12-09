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

function encodeMaskedClientTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const mask = randomBytes(4);
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x81;
    header[1] = 0x80 | len;
  } else {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const maskedPayload = Buffer.from(payload);
  for (let i = 0; i < maskedPayload.length; i++) {
    maskedPayload[i] ^= mask[i & 3]!;
  }
  return Buffer.concat([header, mask, maskedPayload]);
}

function rawUpgradeRequest(opts: {
  port: number;
  pathWithQuery: string;
  headers?: Record<string, string>;
}): Promise<UpgradeResult> {
  const { port, pathWithQuery, headers = {} } = opts;
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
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

test("Companion WebSocket server enforces CSWSH origin & pairing token and handles jailed RPC roundtrips", async (t) => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "cue2code-comp-ws-"));
  writeFileSync(path.join(workspace, "hello.txt"), "hi", "utf8");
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
    await server.close();
    rmSync(workspace, { recursive: true, force: true });
  });

  // 1. Missing or foreign Origin rejected with 403
  const missingOrigin = await rawUpgradeRequest({
    port: server.port,
    pathWithQuery: `/bridge?token=${server.token}`,
  });
  assert.equal(missingOrigin.statusCode, 403);
  missingOrigin.socket.destroy();

  const foreignOrigin = await rawUpgradeRequest({
    port: server.port,
    pathWithQuery: `/bridge?token=${server.token}`,
    headers: { Origin: "https://evil.example" },
  });
  assert.equal(foreignOrigin.statusCode, 403);
  foreignOrigin.socket.destroy();

  // 2. Wrong pairing token rejected with 401
  const badToken = await rawUpgradeRequest({
    port: server.port,
    pathWithQuery: `/bridge?token=wrong`,
    headers: { Origin: "http://127.0.0.1:4318" },
  });
  assert.equal(badToken.statusCode, 401);
  badToken.socket.destroy();

  // 3. Valid Origin + pairing token succeeds and exercises RPC
  const conn = await rawUpgradeRequest({
    port: server.port,
    pathWithQuery: `/bridge?token=${server.token}`,
    headers: { Origin: "http://127.0.0.1:4318" },
  });
  assert.equal(conn.statusCode, 101);

  let rx: Buffer = conn.extra;
  const callRpc = (
    id: number,
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<any> =>
    new Promise((resolve) => {
      const onData = (chunk: Buffer) => {
        rx = Buffer.concat([rx, chunk]);
        const { frames, rest } = decodeWsFrames(rx);
        rx = Buffer.from(rest);
        for (const f of frames) {
          if (f.opcode === 0x1) {
            conn.socket.off("data", onData);
            resolve(JSON.parse(f.payload.toString("utf8")));
            return;
          }
        }
      };
      conn.socket.on("data", onData);
      conn.socket.write(
        encodeMaskedClientTextFrame(
          JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        ),
      );
    });

  const caps = await callRpc(1, "bridge/capabilities");
  assert.equal(caps.result.version, "0.1.0");
  assert.equal(caps.result.providers[0]?.id, "mock-acp");

  const writeRes = await callRpc(2, "fs/write", {
    path: "sub/new.py",
    content: "print(42)\n",
  });
  assert.equal(writeRes.result.ok, true);

  const readRes = await callRpc(3, "fs/read", { path: "sub/new.py" });
  assert.equal(readRes.result.content, "print(42)\n");

  const escapeRes = await callRpc(4, "fs/read", { path: "../../etc/passwd" });
  assert.match(escapeRes.error.message, /escapes/);

  const unpinnedRunner = await callRpc(5, "runner/exec", { runnerId: "rm-rf" });
  assert.match(unpinnedRunner.error.message, /not pinned/);

  const pinnedRun = await callRpc(6, "runner/exec", { runnerId: "echo" });
  assert.match(pinnedRun.result.stdout, /pinned-ok/);

  // 4. Verify HttpWsBridgeTransport works with live companion server via custom WebSocket adapter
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
      void rawUpgradeRequest({
        port: Number(parsed.port),
        pathWithQuery: `${parsed.pathname}${parsed.search}`,
        headers: { Origin: "http://127.0.0.1:4318" },
      }).then((res) => {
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
  conn.socket.destroy();

  const serverFrame = encodeWsTextFrame('{"ok":true}');
  assert.ok(serverFrame.length > 0);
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

test("Chrome extension manifest and background worker use lazy optional MV3 permissions", () => {
  const manifest = JSON.parse(
    readFileSync("spikes/leetcode/extension/manifest.json", "utf8"),
  );
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.deepEqual(manifest.optional_permissions, [
    "cookies",
    "declarativeNetRequestWithHostAccess",
    "nativeMessaging",
  ]);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, [
    "https://leetcode.com/*",
    "https://adventofcode.com/*",
  ]);

  const bg = readFileSync("spikes/leetcode/extension/background.mjs", "utf8");
  assert.match(bg, /chrome\.cookies\?\.onChanged\?\.addListener/);
  assert.match(bg, /chrome\.permissions\?\.onAdded\?\.addListener/);
  assert.match(bg, /op==='permissionsStatus'/);
  assert.match(bg, /op==='requestPermissions'/);
});
