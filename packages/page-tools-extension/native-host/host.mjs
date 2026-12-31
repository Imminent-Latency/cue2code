import { readFileSync } from "node:fs";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  AcpSessionManager,
  listAcpProviders,
  validateWorkspaceDir,
} from "./acp-manager.mjs";
import {
  NativeDecoder,
  chunkStreamEvent,
  encodeNative,
  redactDiagnostic,
} from "./framing.mjs";
import { PreviewServers } from "./preview-server.mjs";
import { checkDeadline, ProjectCopies } from "./project-copies.mjs";
import { findProject, findWebFolders, serverCommands, suggestPreview } from "./web-folders.mjs";

/** What the extension can ask for a project's separate copies and preview. */
function projectOperations({ config, copies, servers, send }) {
  const running = new Map();
  /** Counts each project's stops, so a command still on its way does not start after one. */
  const stops = new Map();
  const open = async (folder, commands, deadline) => {
    const before = stops.get(folder);
    const assertWanted = () => {
      if (stops.get(folder) !== before) throw new Error("The preview was stopped.");
    };
    const preview = await copies.openPreview(folder, deadline);
    const commandCwd = await copies.commandFolder(preview, commands.folder);
    const last = running.get(folder);
    // The server still runs in the web folder that was used before.
    if (last && last !== commandCwd) await servers.stop(last);
    assertWanted();
    running.set(folder, commandCwd);
    return { ...preview, commandCwd, assertWanted };
  };
  return {
    create: (input) => copies.create(input),
    check: (input) => copies.check(input),
    save: (input) => copies.save(input),
    goTo: (input) => copies.goTo(input),
    files: (input) => copies.files(input),
    apply: (input) => copies.apply(input),
    remove: (input) => copies.remove(input),
    show: (input) => copies.showInPreview(input),
    findProject: (input) => findProject(input, config),
    suggestPreview: (input) => suggestPreview(input, config),
    serverCommands: (input) => serverCommands(input, config),
    webFolders: async (input) => {
      // The tools ask this when they open, so a broken-off Apply is undone before any click.
      // Whatever stops that is said by the next operation that needs the files.
      await copies.repair(input.folder).catch(() => {});
      return findWebFolders(input, config);
    },
    prepare: async ({ folder, commands, deadline }) => {
      const preview = await open(folder, commands, deadline);
      await servers.run(preview.commandCwd, commands.prepare, preview.assertWanted);
      await copies.markPrepared(preview, commands);
      return {};
    },
    launch: async ({ folder, commands, port, deadline }) => {
      const preview = await open(folder, commands, deadline);
      if (commands.dataFolder) await copies.keepSeed(preview, commands.dataFolder);
      return servers.launch({
        cwd: preview.commandCwd,
        start: commands.start,
        address: commands.address,
        readyText: commands.readyText,
        port,
        beforeStart: preview.assertWanted,
        onExit: (message) => send({ type: "preview_exit", folder, message }),
      });
    },
    stop: async ({ folder }) => {
      const cwd = running.get(folder);
      stops.set(folder, (stops.get(folder) ?? 0) + 1);
      running.delete(folder);
      if (cwd) await servers.stop(cwd);
      return {};
    },
    /** Puts the preview's data back to how it was before its first start. */
    reset: async ({ folder, commands, deadline }) => {
      const preview = await open(folder, commands, deadline);
      await servers.stop(preview.commandCwd);
      if (commands.dataFolder) await copies.restoreSeed(preview, commands.dataFolder);
      if (commands.reset) {
        await servers.run(preview.commandCwd, commands.reset, preview.assertWanted);
      }
      return {};
    },
  };
}

export function createNativeHostRuntime({
  config = {},
  manager = new AcpSessionManager({ config }),
  copies = new ProjectCopies({ config }),
  servers = new PreviewServers({ config }),
  send,
}) {
  const safeSend = (msg) => {
    try {
      send(msg);
    } catch {
      /* Ignore writes after stdout closes. */
    }
  };

  const operations = projectOperations({ config, copies, servers, send: safeSend });

  const handleMessage = async (msg) => {
    if (!msg || typeof msg !== "object" || typeof msg.reqId !== "string") {
      return;
    }
    const { reqId, action } = msg;

    try {
      if (action === "discover") {
        const providers = listAcpProviders(config);
        safeSend({
          reqId,
          type: "discover_result",
          result: {
            available: true,
            providers,
          },
        });
        return;
      }

      if (action === "validate_cwd") {
        const result = validateWorkspaceDir(msg.cwd, config);
        safeSend({
          reqId,
          type: "validate_cwd_result",
          result,
        });
        return;
      }

      if (action === "cancel") {
        const targetReqId =
          typeof msg.targetReqId === "string" && msg.targetReqId
            ? msg.targetReqId
            : undefined;
        const sessionId =
          typeof msg.sessionId === "string" && msg.sessionId
            ? msg.sessionId
            : undefined;
        const ok =
          targetReqId || sessionId
            ? manager.cancelTurn(targetReqId, sessionId)
            : false;
        safeSend({ reqId, type: "ack", ok });
        return;
      }

      if (action === "project") {
        if (!Object.hasOwn(operations, msg.op)) {
          throw new Error(`Unsupported project operation "${String(msg.op)}".`);
        }
        const input = msg.input ?? {};
        checkDeadline(input.deadline);
        const data = await operations[msg.op](input);
        safeSend({ reqId, type: "project_result", data });
        return;
      }

      if (action === "close_session") {
        const ok =
          typeof msg.sessionId === "string" && msg.sessionId
            ? manager.closeSession(msg.sessionId)
            : false;
        safeSend({ reqId, type: "ack", ok });
        return;
      }

      if (action === "prompt") {
        if (typeof msg.providerId !== "string" || !msg.providerId) {
          safeSend({ reqId, type: "error", message: "providerId is required." });
          return;
        }
        if (typeof msg.prompt !== "string" || !msg.prompt.trim()) {
          safeSend({ reqId, type: "error", message: "prompt is required." });
          return;
        }
        await manager.runPromptTurn({
          requestId: reqId,
          providerId: msg.providerId,
          cwd: msg.cwd,
          model: msg.model,
          permissionMode:
            msg.permissionMode === "read-only" ? "read-only" : "workspace-write",
          sessionId: msg.sessionId,
          prompt: msg.prompt,
          attachments: Array.isArray(msg.attachments) ? msg.attachments : undefined,
          onEvent: (event) => {
            for (const piece of chunkStreamEvent(event)) {
              safeSend({ reqId, type: "event", event: piece });
            }
          },
        });
        return;
      }

      safeSend({
        reqId,
        type: "error",
        message: `Unsupported action "${String(action)}".`,
      });
    } catch (err) {
      safeSend({
        reqId,
        type: "error",
        message: redactDiagnostic(
          err instanceof Error ? err.message : "Native ACP host error.",
        ),
      });
    }
  };

  return {
    manager,
    handleMessage,
    dispose: () => Promise.all([manager.dispose(), servers.stopAll(), copies.close()]),
  };
}

function runStdioHost() {
  const configPath = process.argv[2];
  const callerOrigin = process.argv[3];
  let config = {};
  if (configPath) {
    config = JSON.parse(readFileSync(configPath, "utf8"));
  }

  if (
    callerOrigin &&
    callerOrigin.startsWith("chrome-extension://") &&
    Array.isArray(config.allowedOrigins) &&
    config.allowedOrigins.length > 0 &&
    !config.allowedOrigins.includes(callerOrigin)
  ) {
    process.exit(1);
  }

  const runtime = createNativeHostRuntime({
    config,
    send: (msg) => {
      process.stdout.write(encodeNative(msg));
    },
  });

  const decoder = new NativeDecoder((msg) => {
    void runtime.handleMessage(msg);
  });

  let ending = false;
  const shutdown = async () => {
    if (ending) return;
    ending = true;
    await runtime.dispose();
    process.exit(0);
  };

  process.stdin.on("data", (chunk) => {
    try {
      decoder.push(chunk);
    } catch {
      void shutdown();
    }
  });
  process.stdin.on("end", shutdown);
  process.stdin.on("error", shutdown);
  // The browser closes both pipes. An unhandled error here would end a running Apply.
  process.stdout.on("error", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  runStdioHost();
}
