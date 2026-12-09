/* Long-lived javacs worker, adapted from the verified browser-JVM spike. */
importScripts("/java/lsp-client.js", "/java/jar-transport.js");
const defaultUri = "file:///files/project/Solution.java";
let client,
  jarBridge,
  version = 0,
  queue = Promise.resolve(),
  currentText = "";
const workspaceFiles = new Map();
const openDocs = new Map();
const diagnosticsByUri = new Map();
const diagRevByUri = new Map();
let lastStage = "runtime";
let fatalEmitted = false;
const recentStderr = [];

function recordStderr(text) {
  if (typeof text !== "string" || !text.trim()) return;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    recentStderr.push(trimmed);
    while (recentStderr.length > 8) recentStderr.shift();
  }
  while (recentStderr.length > 1 && recentStderr.join(" | ").length > 500) {
    recentStderr.shift();
  }
}

function formatWorkerError(error) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const cleaned = raw.replace(/^(?:Error:\s*)+/i, "").trim() || "Unknown Java error";
  const stderrTail = recentStderr.length > 0 ? `; stderr: ${recentStderr.join(" | ")}` : "";
  const formatted = `${cleaned} (stage: ${lastStage})${stderrTail}`;
  return formatted.length > 320 ? `${formatted.slice(0, 317)}…` : formatted;
}

function fileUriForPath(filePath) {
  if (!filePath || typeof filePath !== "string") return defaultUri;
  const rel = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  return rel ? `file:///files/project/${rel}` : defaultUri;
}

const emit = (type, detail = {}) => postMessage({ type, ...detail });
const emitFatal = (error) => {
  if (fatalEmitted) return;
  fatalEmitted = true;
  emit("error", { message: formatWorkerError(error) });
};
const ready = (async () => {
  lastStage = "runtime";
  emit("status", { message: "Loading Java runtime…" });
  importScripts("https://cjrtnc.leaningtech.com/5.0/loader.js");
  const jar = createJarTransport((type) => {
    if (type === "java-ready") {
      lastStage = "javacs";
      emit("status", { message: "Starting Java language server…" });
    }
  });
  jarBridge = jar.bridge;
  await cheerpjInit({ version: 25, status: "none", natives: jar.natives });
  lastStage = "jvm";
  emit("status", { message: "Starting Java VM…" });
  cheerpjRunJar("/app/java/browser-javacs.jar")
    .then((code) => jar.exited(code))
    .catch((error) => emitFatal(error));
  client = new BrowserLanguageClient(jar.bridge, (type, data) => {
    if (
      type === "notification" &&
      data.method === "textDocument/publishDiagnostics"
    ) {
      const targetUri = data.params?.uri;
      if (targetUri) {
        diagnosticsByUri.set(targetUri, data.params.diagnostics ?? []);
        diagRevByUri.set(targetUri, (diagRevByUri.get(targetUri) ?? 0) + 1);
      }
    }
    if (type === "stderr" || type === "engine-log") {
      recordStderr(data?.message);
    }
    if (type === "transport-error") emitFatal(data.message);
  });
  await client.request(
    "initialize",
    {
      processId: null,
      rootUri: "file:///files/project",
      workspaceFolders: [{ uri: "file:///files/project", name: "assessment" }],
      capabilities: {
        textDocument: {
          completion: {
            completionItem: {
              snippetSupport: true,
              resolveSupport: {
                properties: ["documentation", "detail", "additionalTextEdits"],
              },
            },
          },
        },
      },
    },
    90000,
  );
  await client.notify("initialized", {});
  lastStage = "warmup";
  emit("status", { message: "Warming Java index…" });
  // Pay the initial index cost before the assessment clock starts.
  const warmupText =
    "import java.util.*; class Solution { void warm(){ new ArrayList<String>().size(); } }";
  currentText = warmupText;
  openDocs.set(defaultUri, { version: ++version, text: warmupText });
  await client.notify("textDocument/didOpen", {
    textDocument: {
      uri: defaultUri,
      languageId: "java",
      version,
      text: warmupText,
    },
  });
  await client.request(
    "textDocument/completion",
    {
      textDocument: { uri: defaultUri },
      position: { line: 0, character: 70 },
      context: { triggerKind: 1 },
    },
    60000,
  );
  lastStage = "ready";
  emit("ready");
})();
ready.catch((error) => emitFatal(error));

async function syncWorkspace(nextFilesObj, activeUri) {
  if (!nextFilesObj || typeof nextFilesObj !== "object") return;
  const nextEntries = Object.entries(nextFilesObj).filter(
    ([p, content]) =>
      typeof p === "string" &&
      p.toLowerCase().endsWith(".java") &&
      typeof content === "string",
  );
  const nextMap = new Map(nextEntries);
  const changes = [];
  const canWriteFs = Boolean(jarBridge && typeof jarBridge.send === "function");

  if (!nextMap.has("Solution.java") && openDocs.has(defaultUri)) {
    openDocs.delete(defaultUri);
    diagnosticsByUri.delete(defaultUri);
    diagRevByUri.delete(defaultUri);
    if (canWriteFs) {
      await jarBridge.send("\u0000FS:DELETE:Solution.java");
    }
    changes.push({ uri: defaultUri, type: 3 });
    await client.notify("textDocument/didClose", {
      textDocument: { uri: defaultUri },
    });
  }

  for (const [oldPath] of workspaceFiles) {
    if (!nextMap.has(oldPath)) {
      workspaceFiles.delete(oldPath);
      const docUri = fileUriForPath(oldPath);
      if (canWriteFs) {
        await jarBridge.send(`\u0000FS:DELETE:${oldPath}`);
      }
      changes.push({ uri: docUri, type: 3 });
      if (openDocs.has(docUri)) {
        openDocs.delete(docUri);
        diagnosticsByUri.delete(docUri);
        await client.notify("textDocument/didClose", {
          textDocument: { uri: docUri },
        });
      }
    }
  }

  for (const [relPath, content] of nextMap) {
    const existed = workspaceFiles.has(relPath);
    const prevContent = workspaceFiles.get(relPath);
    if (!existed || prevContent !== content) {
      workspaceFiles.set(relPath, content);
      const docUri = fileUriForPath(relPath);
      if (canWriteFs) {
        await jarBridge.send(`\u0000FS:WRITE:${relPath}\n${content}`);
      }
      changes.push({ uri: docUri, type: existed ? 2 : 1 });
      if (docUri !== activeUri && openDocs.has(docUri)) {
        const nextVer = ++version;
        openDocs.set(docUri, { version: nextVer, text: content });
        await client.notify("textDocument/didChange", {
          textDocument: { uri: docUri, version: nextVer },
          contentChanges: [{ text: content }],
        });
      }
    }
  }

  if (changes.length > 0) {
    await client.notify("workspace/didChangeWatchedFiles", { changes });
  }
}

async function resetWorkspaceToDefault(text) {
  const canWriteFs = Boolean(jarBridge && typeof jarBridge.send === "function");
  const changes = [];

  for (const [oldPath] of workspaceFiles) {
    workspaceFiles.delete(oldPath);
    const docUri = fileUriForPath(oldPath);
    if (canWriteFs) {
      await jarBridge.send(`\u0000FS:DELETE:${oldPath}`);
    }
    changes.push({ uri: docUri, type: 3 });
    if (openDocs.has(docUri)) {
      openDocs.delete(docUri);
      diagnosticsByUri.delete(docUri);
      diagRevByUri.delete(docUri);
      await client.notify("textDocument/didClose", {
        textDocument: { uri: docUri },
      });
    }
  }

  if (!openDocs.has(defaultUri)) {
    if (canWriteFs) {
      await jarBridge.send(
        `\u0000FS:WRITE:Solution.java\n${typeof text === "string" ? text : "class Solution {}"}`,
      );
    }
    changes.push({ uri: defaultUri, type: 1 });
  }

  if (changes.length > 0) {
    await client.notify("workspace/didChangeWatchedFiles", { changes });
  }
}

async function ensureDocSynced(targetUri, text) {
  const existing = openDocs.get(targetUri);
  if (!existing) {
    const nextVer = ++version;
    openDocs.set(targetUri, { version: nextVer, text });
    await client.notify("textDocument/didOpen", {
      textDocument: {
        uri: targetUri,
        languageId: "java",
        version: nextVer,
        text,
      },
    });
    return;
  }
  const nextVer = ++version;
  openDocs.set(targetUri, { version: nextVer, text });
  await client.notify("textDocument/didChange", {
    textDocument: { uri: targetUri, version: nextVer },
    contentChanges: [{ text }],
  });
}

onmessage = ({ data }) => {
  queue = queue
    .catch(() => {})
    .then(async () => {
      await ready;
      try {
        if (data.method === "ping") {
          if (jarBridge && typeof jarBridge.status === "function") {
            const status = await jarBridge.status();
            if (
              typeof status === "string" &&
              (status.startsWith("failed:") || status.includes("returned"))
            ) {
              throw new Error(status);
            }
          }
          const pingUri = openDocs.keys().next().value ?? defaultUri;
          try {
            await client.request(
              "textDocument/documentSymbol",
              { textDocument: { uri: pingUri } },
              5000,
            );
          } catch (error) {
            if (!String(error).includes('"code":-32603')) {
              throw error;
            }
          }
          postMessage({ id: data.id, result: { ok: true } });
          return;
        }
        const targetUri = fileUriForPath(data.filePath);
        const isDocMethod =
          data.method === "diagnostics" ||
          data.method === "change" ||
          data.method === "completion" ||
          data.method === "codeActions" ||
          data.method === "inspect" ||
          data.method === "hover" ||
          data.method === "signatureHelp" ||
          data.method === "definition" ||
          data.method === "references" ||
          data.method === "documentSymbols" ||
          data.method === "format";
        if (data.workspaceFiles) {
          await syncWorkspace(data.workspaceFiles, targetUri);
        } else if (
          isDocMethod &&
          targetUri === defaultUri &&
          (workspaceFiles.size > 0 || !openDocs.has(defaultUri))
        ) {
          await resetWorkspaceToDefault(data.text);
        }
        if (data.method === "syncWorkspace") {
          postMessage({ id: data.id, result: true });
          return;
        }
        if (data.method === "diagnostics") {
          currentText = data.text;
          const before = diagRevByUri.get(targetUri) ?? 0;
          await ensureDocSynced(targetUri, data.text);
          // javacs publishes unversioned diagnostics. A synchronous save and a
          // request barrier associate them with this exact queued snapshot.
          await client.notify("textDocument/didSave", {
            textDocument: { uri: targetUri },
          });
          try {
            await client.request(
              "textDocument/documentSymbol",
              { textDocument: { uri: targetUri } },
              15000,
            );
          } catch (error) {
            // The outline is only a queue barrier, not the source of errors.
            // A server response error still proves the save was processed.
            // Never use stale markers after a timeout or transport failure.
            if (
              (diagRevByUri.get(targetUri) ?? 0) === before ||
              !String(error).includes('"code":-32603')
            ) {
              throw error;
            }
          }
          if ((diagRevByUri.get(targetUri) ?? 0) === before) {
            throw new Error("Java did not publish diagnostics for this source");
          }
          postMessage({
            id: data.id,
            result: diagnosticsByUri.get(targetUri) ?? [],
          });
        } else if (data.method === "change") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          postMessage({ id: data.id, result: { version } });
        } else if (data.method === "completion") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          const result = await client.request(
            "textDocument/completion",
            {
              textDocument: { uri: targetUri },
              position: data.position,
              context: { triggerKind: 1 },
            },
            15000,
          );
          postMessage({ id: data.id, result });
        } else if (data.method === "codeActions") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          const result = await client.request(
            "textDocument/codeAction",
            {
              textDocument: { uri: targetUri },
              range: data.range,
              context: { diagnostics: data.diagnostics, only: ["quickfix"] },
            },
            15000,
          );
          postMessage({ id: data.id, result });
        } else if (data.method === "hover") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          const result = await client.request(
            "textDocument/hover",
            { textDocument: { uri: targetUri }, position: data.position },
            15000,
          );
          postMessage({ id: data.id, result: result ?? null });
        } else if (data.method === "signatureHelp") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          const result = await client.request(
            "textDocument/signatureHelp",
            { textDocument: { uri: targetUri }, position: data.position },
            15000,
          );
          postMessage({ id: data.id, result: result ?? null });
        } else if (data.method === "definition") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          const result = await client.request(
            "textDocument/definition",
            { textDocument: { uri: targetUri }, position: data.position },
            15000,
          );
          postMessage({ id: data.id, result: result ?? null });
        } else if (data.method === "references") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          try {
            const result = await client.request(
              "textDocument/references",
              {
                textDocument: { uri: targetUri },
                position: data.position,
                context: { includeDeclaration: Boolean(data.includeDeclaration) },
              },
              15000,
            );
            postMessage({ id: data.id, result: Array.isArray(result) ? result : [] });
          } catch {
            postMessage({ id: data.id, result: [] });
          }
        } else if (data.method === "documentSymbols") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          try {
            const result = await client.request(
              "textDocument/documentSymbol",
              { textDocument: { uri: targetUri } },
              15000,
            );
            postMessage({ id: data.id, result: Array.isArray(result) ? result : [] });
          } catch {
            postMessage({ id: data.id, result: [] });
          }
        } else if (data.method === "format") {
          currentText = data.text;
          await ensureDocSynced(targetUri, data.text);
          try {
            const result = await client.request(
              "textDocument/formatting",
              {
                textDocument: { uri: targetUri },
                options: {
                  tabSize: Number(data.options?.tabSize ?? 4),
                  insertSpaces: data.options?.insertSpaces !== false,
                },
              },
              15000,
            );
            postMessage({ id: data.id, result: Array.isArray(result) ? result : [] });
          } catch {
            postMessage({ id: data.id, result: [] });
          }
        } else if (data.method === "inspect") {
          const previousDoc = openDocs.get(targetUri)?.text ?? currentText;
          try {
            await ensureDocSynced(targetUri, data.text);
            const params = { textDocument: { uri: targetUri }, position: data.position };
            const hover = await client.request(
              "textDocument/hover",
              params,
              15000,
            );
            const signatures = await client.request(
              "textDocument/signatureHelp",
              params,
              15000,
            );
            const definition = await client.request(
              "textDocument/definition",
              params,
              15000,
            );
            postMessage({
              id: data.id,
              result: {
                hover: hover ?? null,
                signatures: signatures ?? null,
                definition: definition ?? null,
              },
            });
          } finally {
            await ensureDocSynced(targetUri, previousDoc);
          }
        } else if (data.method === "resolve") {
          const result = await client.request(
            "completionItem/resolve",
            data.item,
            15000,
          );
          postMessage({ id: data.id, result });
        }
      } catch (error) {
        postMessage({ id: data.id, error: String(error) });
      }
    });
};
