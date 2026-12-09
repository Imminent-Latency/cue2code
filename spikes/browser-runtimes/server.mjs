import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBrotliCompress, createGzip, constants as zlibConstants } from "node:zlib";

const rootDir = fileURLToPath(new URL("./", import.meta.url));
const port = Number(process.env.SPIKE_PORT || 4319);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".cjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".tar": "application/x-tar",
  ".bin": "application/octet-stream",
  ".data": "application/octet-stream",
  ".index": "application/octet-stream",
  ".webc": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".py": "text/x-python; charset=utf-8",
  ".ts": "application/typescript; charset=utf-8",
  ".zip": "application/zip",
  ".whl": "application/zip",
  ".md": "text/markdown; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const COMPRESSIBLE = new Set([
  ".html",
  ".js",
  ".mjs",
  ".cjs",
  ".css",
  ".json",
  ".wasm",
  ".tar",
  ".bin",
  ".data",
  ".index",
  ".svg",
  ".txt",
  ".py",
  ".ts",
  ".zip",
  ".whl",
]);

function coiHeadersFor(coiMode) {
  if (coiMode === "none") {
    return {
      "Cross-Origin-Resource-Policy": "cross-origin",
    };
  }
  if (coiMode === "credentialless") {
    return {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
      "Cross-Origin-Resource-Policy": "cross-origin",
    };
  }
  return {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
}

function resolveRequestPath(urlPath) {
  const clean = urlPath === "/" ? "/index.html" : urlPath;
  const decoded = decodeURIComponent(clean);
  const parts = decoded.split("/").filter(Boolean);
  if (parts.some((p) => p === ".." || p === ".")) return null;

  // Map /node_modules/* -> <spike>/node_modules/*, /vendor/* -> <spike>/vendor/*,
  // /build/* -> <spike>/build/*, otherwise -> <spike>/public/*
  let baseDir = path.join(rootDir, "public");
  let relParts = parts;
  if (
    parts[0] === "node_modules" ||
    parts[0] === "vendor" ||
    parts[0] === "build"
  ) {
    baseDir = path.join(rootDir, parts[0]);
    relParts = parts.slice(1);
  }
  const abs = path.resolve(baseDir, ...relParts);
  if (abs !== baseDir && !abs.startsWith(baseDir + path.sep)) return null;
  return abs;
}

export function startSpikeServer(listenPort = port) {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const reqUrl = new URL(
          req.url || "/",
          `http://127.0.0.1:${listenPort}`,
        );
        if (reqUrl.pathname === "/__ping") {
          const coi = reqUrl.searchParams.get("coi") || "require-corp";
          res.writeHead(200, {
            "Content-Type": "application/json",
            ...coiHeadersFor(coi),
          });
          res.end(JSON.stringify({ ok: true, port: listenPort, coi }));
          return;
        }
        if (reqUrl.pathname === "/__popup") {
          const coi = reqUrl.searchParams.get("coi") || "require-corp";
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            ...coiHeadersFor(coi),
          });
          res.end(
            `<!doctype html><script>window.opener?.postMessage({type:"popup-ready",hasOpener:Boolean(window.opener)},"*");window.__popupLoaded=true;</script><p>Popup OK</p>`,
          );
          return;
        }

        const absPath = resolveRequestPath(reqUrl.pathname);
        if (!absPath || !existsSync(absPath)) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Not found");
          return;
        }
        const stat = statSync(absPath);
        if (!stat.isFile()) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Not a file");
          return;
        }

        const ext = path.extname(absPath).toLowerCase();
        const contentType = MIME_TYPES[ext] || "application/octet-stream";
        const coiMode =
          reqUrl.searchParams.get("coi") ||
          req.headers["x-spike-coi"] ||
          "require-corp";
        const baseHeaders = {
          "Content-Type": contentType,
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
          ...coiHeadersFor(coiMode),
        };

        const range = req.headers.range;
        if (range) {
          const m = /^bytes=(\d*)-(\d*)$/i.exec(range);
          if (!m) {
            res.writeHead(416, baseHeaders);
            res.end();
            return;
          }
          const start = m[1] ? Number(m[1]) : 0;
          const end = m[2]
            ? Math.min(Number(m[2]), stat.size - 1)
            : stat.size - 1;
          if (start > end || start >= stat.size) {
            res.writeHead(416, {
              ...baseHeaders,
              "Content-Range": `bytes */${stat.size}`,
            });
            res.end();
            return;
          }
          res.writeHead(206, {
            ...baseHeaders,
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Content-Length": String(end - start + 1),
          });
          createReadStream(absPath, { start, end }).pipe(res);
          return;
        }

        const acceptEncoding = String(req.headers["accept-encoding"] || "");
        const allowCompress =
          stat.size > 1024 &&
          COMPRESSIBLE.has(ext) &&
          reqUrl.searchParams.get("raw") !== "1";

        if (allowCompress && /\bbr\b/i.test(acceptEncoding)) {
          res.writeHead(200, {
            ...baseHeaders,
            "Content-Encoding": "br",
            "X-Raw-Length": String(stat.size),
          });
          createReadStream(absPath)
            .pipe(
              createBrotliCompress({
                params: {
                  [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
                },
              }),
            )
            .pipe(res);
          return;
        }

        if (allowCompress && /\bgzip\b/i.test(acceptEncoding)) {
          res.writeHead(200, {
            ...baseHeaders,
            "Content-Encoding": "gzip",
            "X-Raw-Length": String(stat.size),
          });
          createReadStream(absPath).pipe(createGzip({ level: 6 })).pipe(res);
          return;
        }

        res.writeHead(200, {
          ...baseHeaders,
          "Content-Length": String(stat.size),
        });
        createReadStream(absPath).pipe(res);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end(String(err));
      }
    });

    server.on("error", reject);
    server.listen(listenPort, "127.0.0.1", () => resolve(server));
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  const srv = await startSpikeServer(port);
  console.log(`Spike static server listening on http://127.0.0.1:${port}`);
  process.on("SIGINT", () => srv.close(() => process.exit(0)));
  process.on("SIGTERM", () => srv.close(() => process.exit(0)));
}
