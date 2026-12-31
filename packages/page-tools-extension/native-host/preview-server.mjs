import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { redactDiagnostic } from "./framing.mjs";

const LOG_CHARS = 4_000;
/** Node prints the reason of a crash above its stack. */
const FAILURE_LINES = 20;
const READY_POLL_MS = 400;
const STOP_WAIT_MS = 1_000;
const LOOPBACK_RE = /^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)$/;

function canListen(port, host) {
  const { promise, resolve } = Promise.withResolvers();
  const server = createServer();
  server.once("error", (err) => {
    resolve(["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(err.code) ? port : 0);
  });
  server.listen({ port, host }, () => {
    const { port: bound } = server.address();
    server.close(() => resolve(bound));
  });
  return promise;
}

/** The wanted port when nothing uses it, else any free one. */
export async function freePort(wanted) {
  let port = Number.isInteger(wanted) && wanted > 0 ? wanted : 0;
  for (;;) {
    if (!port) port = await canListen(0, "127.0.0.1");
    if (!port) throw new Error("Could not find a free port for the preview.");
    if ((await canListen(port, "127.0.0.1")) && (await canListen(port, "::1")) &&
        (await canListen(port, "0.0.0.0")) && (await canListen(port, "::"))) return port;
    port = 0;
  }
}

/** The address a preview answers on, which must be this computer. */
export function previewAddress(template, port) {
  let url;
  try {
    url = new URL(String(template || "http://localhost:{port}/").replaceAll("{port}", port));
  } catch {
    throw new Error("The preview address in Settings is not a valid address.");
  }
  if (url.protocol !== "http:" || !LOOPBACK_RE.test(url.hostname)) {
    throw new Error("The preview address in Settings must be on this computer.");
  }
  if (url.port !== String(port)) {
    throw new Error("The preview address in Settings must contain {port}.");
  }
  return url;
}

/** Runs each project's preview commands, one at a time, and ends everything they started. */
export class PreviewServers {
  /** By preview folder: the running command and what it last printed. */
  #running = new Map();

  constructor({ config = {}, readyTimeoutMs = 180_000 } = {}) {
    this.config = config;
    this.readyTimeoutMs = readyTimeoutMs;
  }

  #spawn(cwd, command, env = {}) {
    const child = spawn("/bin/sh", ["-c", command], {
      cwd,
      // Its own process group, so stopping also ends what the command started.
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        ...(this.config.envPath ? { PATH: this.config.envPath } : {}),
        BROWSER: "none",
        ...env,
      },
    });
    const { promise: exited, resolve } = Promise.withResolvers();
    const entry = { child, exited, log: "", stopping: false };
    const append = (chunk) => {
      entry.log = (entry.log + chunk.toString("utf8")).slice(-LOG_CHARS);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.on("error", (err) => {
      append(err.message);
      resolve(1);
    });
    // A detached grandchild can keep the pipes open after the command exits.
    child.once("exit", (code) => {
      const timer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        resolve(code ?? 1);
      }, 100);
      child.once("close", () => {
        clearTimeout(timer);
        resolve(code ?? 1);
      });
    });
    this.#running.set(cwd, entry);
    void exited.then(() => {
      if (this.#running.get(cwd) === entry) this.#running.delete(cwd);
    });
    return entry;
  }

  #failure(entry, summary) {
    if (entry.stopping) return new Error("The preview was stopped.");
    const lines = stripVTControlCharacters(entry.log).trim().split("\n").slice(-FAILURE_LINES).join("\n");
    return new Error(lines ? `${summary}\n${redactDiagnostic(lines)}` : summary);
  }

  /** Runs a command to its end. `beforeStart` throws when nobody wants it anymore. */
  async run(cwd, command, beforeStart = () => {}) {
    await this.stop(cwd);
    beforeStart();
    const entry = this.#spawn(cwd, command);
    const code = await entry.exited;
    if (code !== 0 || entry.stopping) {
      throw this.#failure(entry, `"${command}" failed (code ${code}).`);
    }
  }

  /** Starts the server and waits until it answers. */
  async launch({ cwd, start, address, readyText, port: wanted, onExit, beforeStart = () => {} }) {
    await this.stop(cwd);
    const port = await freePort(wanted);
    const url = previewAddress(address, port);
    beforeStart();
    const entry = this.#spawn(cwd, start.replaceAll("{port}", port), { PORT: String(port) });
    const gone = new AbortController();
    let ready = false;
    void entry.exited.then((code) => {
      gone.abort();
      if (ready && !entry.stopping) {
        onExit(this.#failure(entry, `The preview server ended (code ${code}).`).message);
      }
    });

    const deadline = Date.now() + this.readyTimeoutMs;
    let answer = "";
    while (Date.now() < deadline && !gone.signal.aborted) {
      try {
        const res = await fetch(url, {
          redirect: "manual",
          signal: AbortSignal.any([gone.signal, AbortSignal.timeout(deadline - Date.now())]),
        });
        const body = await res.text();
        const matches = !readyText || body.includes(readyText);
        if (res.status >= 200 && res.status < 400 && matches) {
          ready = true;
          return { origin: url.origin, port };
        }
        answer = matches
          ? ` It last answered with status ${res.status}.`
          : ` It answers without the text "${readyText}".`;
      } catch {
        // Not listening yet, or stopped.
      }
      await delay(READY_POLL_MS, undefined, { signal: gone.signal }).catch(() => {});
    }
    const failure = gone.signal.aborted
      ? this.#failure(entry, "The start command ended before the preview was ready.")
      : this.#failure(
          entry,
          `The preview did not become ready at ${url}.${answer || " The start command must listen on {port} or $PORT."}`,
        );
    await this.stop(cwd);
    throw failure;
  }

  async stop(cwd) {
    const entry = this.#running.get(cwd);
    if (!entry) return;
    entry.stopping = true;
    const signal = (name) => {
      try {
        process.kill(-entry.child.pid, name);
      } catch {
        // The whole group has ended.
      }
    };
    signal("SIGTERM");
    await Promise.race([entry.exited, delay(STOP_WAIT_MS, undefined, { ref: false })]);
    // Also reaches children that outlived the shell.
    signal("SIGKILL");
    await entry.exited;
  }

  async stopAll() {
    await Promise.all([...this.#running.keys()].map((cwd) => this.stop(cwd)));
  }
}
