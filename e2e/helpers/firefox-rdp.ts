import net from "node:net";

type RdpPacket = Record<string, any>;

export type FirefoxRdpAddon = {
  id: string;
  actor?: string | boolean;
  manifestURL?: string;
};

export type FirefoxRdpTab = {
  actor: string;
  url?: string;
  title?: string;
};

export type FirefoxRdpClient = {
  installTemporaryAddon: (addonPath: string) => Promise<FirefoxRdpAddon>;
  listAddons: () => Promise<FirefoxRdpAddon[]>;
  listTabs: () => Promise<FirefoxRdpTab[]>;
  evaluateInTab: <T = any>(tabActor: string, expression: string) => Promise<T>;
  close: () => void;
};

/** Allocates an ephemeral free loopback TCP port for Firefox -start-debugger-server. */
export async function allocateEphemeralPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to allocate ephemeral port.");
  }
  return addr.port;
}

function openRdpSocket(
  port: number,
): Promise<{
  sock: net.Socket;
  send: (payload: RdpPacket) => void;
  waitFor: (
    predicate: (pkt: RdpPacket) => boolean,
    label: string,
    timeoutMs?: number,
  ) => Promise<RdpPacket>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, "127.0.0.1");
    let buf = Buffer.alloc(0);
    const queue: RdpPacket[] = [];
    const waiters: Array<{
      predicate: (pkt: RdpPacket) => boolean;
      resolve: (pkt: RdpPacket) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    const dispatch = (pkt: RdpPacket) => {
      const idx = waiters.findIndex((w) => w.predicate(pkt));
      if (idx >= 0) {
        const [waiter] = waiters.splice(idx, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(pkt);
      } else {
        queue.push(pkt);
      }
    };

    const waitFor = (
      predicate: (pkt: RdpPacket) => boolean,
      label: string,
      timeoutMs = 10_000,
    ): Promise<RdpPacket> => {
      const queuedIdx = queue.findIndex(predicate);
      if (queuedIdx >= 0) {
        return Promise.resolve(queue.splice(queuedIdx, 1)[0]);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for Firefox RDP packet: ${label}`));
        }, timeoutMs);
        waiters.push({ predicate, resolve: res, reject: rej, timer });
      });
    };

    const failAll = (err: Error) => {
      while (waiters.length > 0) {
        const w = waiters.shift()!;
        clearTimeout(w.timer);
        w.reject(err);
      }
    };

    sock.on("data", (chunk: Buffer | string) => {
      const part = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      buf = Buffer.concat([buf, part]);
      while (true) {
        const sep = buf.indexOf(0x3a); // ':'
        if (sep < 0) break;
        const byteLen = Number.parseInt(
          buf.subarray(0, sep).toString("utf8"),
          10,
        );
        if (!Number.isFinite(byteLen) || byteLen < 0) {
          failAll(new Error("Malformed Firefox RDP packet header."));
          return;
        }
        if (buf.length < sep + 1 + byteLen) break;
        const jsonText = buf
          .subarray(sep + 1, sep + 1 + byteLen)
          .toString("utf8");
        buf = buf.subarray(sep + 1 + byteLen);
        try {
          dispatch(JSON.parse(jsonText));
        } catch (err) {
          failAll(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });

    const send = (payload: RdpPacket) => {
      const serialized = JSON.stringify(payload);
      sock.write(`${Buffer.byteLength(serialized, "utf8")}:${serialized}`);
    };

    const close = () => {
      failAll(new Error("Firefox RDP socket closed."));
      sock.end();
      sock.destroy();
    };

    sock.once("error", (err) => {
      failAll(err);
      reject(err);
    });

    sock.once("connect", async () => {
      try {
        await waitFor(
          (pkt) => pkt.from === "root" && "applicationType" in pkt,
          "root greeting",
          5_000,
        );
        resolve({ sock, send, waitFor, close });
      } catch (err) {
        sock.destroy();
        reject(err);
      }
    });
  });
}

/**
 * Connects to Firefox's Remote Debugging Protocol server (`-start-debugger-server`)
 * to install temporary WebExtensions and inspect privileged moz-extension:// tabs.
 */
export async function connectFirefoxRdp(
  port: number,
  timeoutMs = 15_000,
): Promise<FirefoxRdpClient> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  let conn: Awaited<ReturnType<typeof openRdpSocket>> | undefined;

  while (Date.now() < deadline) {
    try {
      conn = await openRdpSocket(port);
      break;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  if (!conn) {
    throw new Error(
      `Unable to connect to Firefox RDP on port ${port}: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }

  return {
    async installTemporaryAddon(addonPath: string) {
      conn.send({ to: "root", type: "getRoot" });
      const rootResp = await conn.waitFor(
        (p) => p.from === "root" && typeof p.addonsActor === "string",
        "getRoot.addonsActor",
      );
      conn.send({
        to: rootResp.addonsActor,
        type: "installTemporaryAddon",
        addonPath,
      });
      const installResp = await conn.waitFor(
        (p) =>
          p.from === rootResp.addonsActor &&
          ("addon" in p || "error" in p),
        "installTemporaryAddon",
      );
      if (installResp.error) {
        throw new Error(
          `installTemporaryAddon failed: ${JSON.stringify(installResp)}`,
        );
      }
      return installResp.addon as FirefoxRdpAddon;
    },

    async listAddons() {
      conn.send({ to: "root", type: "listAddons" });
      const resp = await conn.waitFor(
        (p) => p.from === "root" && Array.isArray(p.addons),
        "listAddons",
      );
      return resp.addons as FirefoxRdpAddon[];
    },

    async listTabs() {
      conn.send({ to: "root", type: "listTabs" });
      const resp = await conn.waitFor(
        (p) => p.from === "root" && Array.isArray(p.tabs),
        "listTabs",
      );
      return resp.tabs as FirefoxRdpTab[];
    },

    async evaluateInTab<T = any>(tabActor: string, expression: string) {
      conn.send({ to: tabActor, type: "getTarget" });
      const targetResp = await conn.waitFor(
        (p) =>
          p.from === tabActor && typeof p.frame?.consoleActor === "string",
        "getTarget.consoleActor",
      );
      const consoleActor = targetResp.frame.consoleActor as string;
      const resultId = `eval-${Date.now()}-${Math.random()}`;
      conn.send({
        to: consoleActor,
        type: "evaluateJSAsync",
        text: expression,
        eager: false,
      });
      const resultPkt = await conn.waitFor(
        (p) =>
          p.from === consoleActor &&
          p.type === "evaluationResult" &&
          p.resultID !== resultId,
        "evaluationResult",
      );
      if (resultPkt.hasException) {
        throw new Error(
          `Firefox RDP evaluation exception: ${JSON.stringify(resultPkt.exceptionMessage ?? resultPkt.exception)}`,
        );
      }
      if (typeof resultPkt.result === "string") {
        try {
          return JSON.parse(resultPkt.result) as T;
        } catch {
          return resultPkt.result as T;
        }
      }
      return resultPkt.result as T;
    },

    close: () => conn.close(),
  };
}
