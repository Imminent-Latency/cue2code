import { execFile } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import {
  computeWebSocketAccept,
  decodeWsFrames,
  encodeWsCloseFrame,
  encodeWsPongFrame,
  encodeWsTextFrame,
} from "./protocol.mjs";
import {
  assertPathInAllowedRoots,
  generatePairingToken,
  isOriginAllowed,
  loadCompanionConfig,
  verifyPairingToken,
} from "./security.mjs";

export * from "./protocol.mjs";
export * from "./security.mjs";

const execFileAsync = promisify(execFile);

function collectWorkspaceFiles(rootDir, baseDir = rootDir, out = {}) {
  for (const entry of readdirSync(baseDir)) {
    if (entry === "node_modules" || entry === ".git") continue;
    const full = path.join(baseDir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectWorkspaceFiles(rootDir, full, out);
    } else if (st.isFile() && st.size <= 1024 * 1024) {
      const rel = path.relative(rootDir, full).replace(/\\/g, "/");
      out[rel] = readFileSync(full, "utf8");
    }
  }
  return out;
}

export async function createCompanionServer(options = {}) {
  const fileConfig = options.configPath
    ? loadCompanionConfig(options.configPath)
    : {};
  const config = {
    allowedOrigins: options.allowedOrigins ?? fileConfig.allowedOrigins ?? [],
    allowedWorkspaces:
      options.allowedWorkspaces ?? fileConfig.allowedWorkspaces ?? [],
    lspServers: options.lspServers ?? fileConfig.lspServers ?? {},
    runners: options.runners ?? fileConfig.runners ?? {},
    acpProviders: options.acpProviders ?? fileConfig.acpProviders ?? [],
  };
  const token = options.token ?? generatePairingToken();
  const host = "127.0.0.1";
  const requestedPort = options.port ?? 4319;
  const sockets = new Set();

  async function dispatchRpc(method, params = {}) {
    if (method === "bridge/ping") {
      return { ok: true, version: "0.1.0" };
    }
    if (method === "bridge/capabilities") {
      return {
        version: "0.1.0",
        providers: config.acpProviders,
        methods: [
          "bridge/ping",
          "bridge/capabilities",
          "fs/list",
          "fs/read",
          "fs/write",
          "lsp/request",
          "runner/exec",
          "acp/providers",
        ],
        workspaces: config.allowedWorkspaces.length,
        lspServers: Object.keys(config.lspServers),
        runners: Object.keys(config.runners),
      };
    }
    if (method === "acp/providers") {
      return { providers: config.acpProviders };
    }
    if (method === "fs/list") {
      const root =
        typeof params.root === "string" && params.root.trim()
          ? assertPathInAllowedRoots(params.root, config.allowedWorkspaces)
          : assertPathInAllowedRoots(
              config.allowedWorkspaces[0] ?? "",
              config.allowedWorkspaces,
            );
      return { root, files: collectWorkspaceFiles(root) };
    }
    if (method === "fs/read") {
      const root = config.allowedWorkspaces[0] ?? "";
      const rawPath = String(params.path ?? "");
      const target = path.isAbsolute(rawPath)
        ? assertPathInAllowedRoots(rawPath, config.allowedWorkspaces)
        : assertPathInAllowedRoots(
            path.join(root, rawPath),
            config.allowedWorkspaces,
          );
      return { path: target, content: readFileSync(target, "utf8") };
    }
    if (method === "fs/write") {
      const root = config.allowedWorkspaces[0] ?? "";
      const rawPath = String(params.path ?? "");
      const target = path.isAbsolute(rawPath)
        ? assertPathInAllowedRoots(rawPath, config.allowedWorkspaces)
        : assertPathInAllowedRoots(
            path.join(root, rawPath),
            config.allowedWorkspaces,
          );
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, String(params.content ?? ""), "utf8");
      return { ok: true, path: target };
    }
    if (method === "lsp/request") {
      const id = String(params.serverId ?? "");
      const spec = config.lspServers[id];
      if (!spec || typeof spec.command !== "string") {
        throw new Error(`LSP server "${id}" is not pinned in companion config.`);
      }
      return { ok: true, serverId: id, command: spec.command, available: true };
    }
    if (method === "runner/exec") {
      const id = String(params.runnerId ?? "");
      const spec = config.runners[id];
      if (!spec || typeof spec.command !== "string") {
        throw new Error(`Runner "${id}" is not pinned in companion config.`);
      }
      const cwd = spec.cwd
        ? assertPathInAllowedRoots(spec.cwd, config.allowedWorkspaces)
        : config.allowedWorkspaces[0];
      const args = Array.isArray(spec.args) ? spec.args.map(String) : [];
      const res = await execFileAsync(spec.command, args, {
        cwd,
        timeout: Number(spec.timeoutMs ?? 10_000),
        maxBuffer: 256 * 1024,
      });
      return { stdout: res.stdout, stderr: res.stderr, exitCode: 0 };
    }
    throw new Error(`Unsupported companion method: ${method}`);
  }

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, config.allowedOrigins)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Origin not allowed" }));
      return;
    }
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, version: "0.1.0" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on("upgrade", (req, socket) => {
    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, config.allowedOrigins)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const reqUrl = new URL(req.url ?? "/bridge", "http://127.0.0.1");
    const authHeader = String(req.headers.authorization ?? "");
    const bearer = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const providedToken = reqUrl.searchParams.get("token") ?? bearer;

    if (!verifyPairingToken(providedToken, token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const wsKey = req.headers["sec-websocket-key"];
    if (typeof wsKey !== "string" || !wsKey) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const accept = computeWebSocketAccept(wsKey);
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );

    sockets.add(socket);
    let recvBuf = Buffer.alloc(0);

    socket.on("data", (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      let decoded;
      try {
        decoded = decodeWsFrames(recvBuf);
      } catch {
        socket.write(encodeWsCloseFrame(1009, "Frame too large"));
        socket.end();
        return;
      }
      recvBuf = decoded.rest;

      for (const frame of decoded.frames) {
        if (frame.opcode === 0x8) {
          socket.write(encodeWsCloseFrame(1000, ""));
          socket.end();
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeWsPongFrame(frame.payload));
          continue;
        }
        if (frame.opcode !== 0x1 && frame.opcode !== 0x0) continue;

        let msg;
        try {
          msg = JSON.parse(frame.payload.toString("utf8"));
        } catch {
          socket.write(
            encodeWsTextFrame(
              JSON.stringify({
                jsonrpc: "2.0",
                id: null,
                error: { code: -32700, message: "Parse error" },
              }),
            ),
          );
          continue;
        }

        const id = msg?.id ?? null;
        void dispatchRpc(String(msg?.method ?? ""), msg?.params ?? {})
          .then((result) => {
            if (!socket.destroyed) {
              socket.write(
                encodeWsTextFrame(JSON.stringify({ jsonrpc: "2.0", id, result })),
              );
            }
          })
          .catch((err) => {
            if (!socket.destroyed) {
              socket.write(
                encodeWsTextFrame(
                  JSON.stringify({
                    jsonrpc: "2.0",
                    id,
                    error: {
                      code: -32000,
                      message: err instanceof Error ? err.message : String(err),
                    },
                  }),
                ),
              );
            }
          });
      }
    });

    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => sockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;

  return {
    server,
    port: actualPort,
    token,
    url: `ws://127.0.0.1:${actualPort}/bridge`,
    close: async () => {
      for (const s of sockets) {
        try {
          s.write(encodeWsCloseFrame(1001, "Server closing"));
          s.destroy();
        } catch {}
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
