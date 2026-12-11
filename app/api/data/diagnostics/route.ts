import { z } from "zod";
import { traceFile, traces } from "@/lib/agent-traces";
import { getStorageProvider } from "@/lib/db";
import {
  exportDiagnosticBundles,
  importDiagnosticBundles,
  MAX_DIAGNOSTIC_ARCHIVE_BYTES,
  type CaptureScope,
} from "@/lib/diagnostic-bundle-archive";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { assertCapability } from "@/lib/platform/capabilities";
import { activeProfileId, sandboxMode } from "@/lib/practice-storage.mjs";

export const runtime = "nodejs";

const paramsSchema = z.object({
  scope: z.enum(["practice", "test"]),
  token: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

async function context(req: Request) {
  await localRequest(req);
  assertCapability("localSnapshots", "Local snapshot management is disabled in this runtime.");
  if (sandboxMode()) throw new Error("Open the practice app to manage diagnostic archives.");
  const params = paramsSchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const provider = getStorageProvider();
  if (!provider && traceFile(false) === traceFile(true))
    throw new Error("Diagnostic archives require separate practice and test diagnostics database paths.");
  if (provider && !provider.scopeId)
    throw new Error("Diagnostic archives require a scoped storage provider.");
  return { ...params, profile: activeProfileId(), providerScope: provider?.scopeId };
}

async function readArchive(req: Request): Promise<unknown> {
  if (!req.body) throw new Error("Choose a diagnostic archive file.");
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const text: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_DIAGNOSTIC_ARCHIVE_BYTES)
        throw httpError("Diagnostic archives are limited to 256 MiB.", 413);
      text.push(decoder.decode(value, { stream: true }));
    }
    text.push(decoder.decode());
    return JSON.parse(text.join(""));
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

const filename = (scope: CaptureScope) => `cue2code-${scope}-diagnostics.json`;

export async function GET(req: Request) {
  try {
    const { scope } = await context(req);
    const data = await exportDiagnosticBundles(await traces(scope), scope);
    const body = JSON.stringify(data);
    if (Buffer.byteLength(body) > MAX_DIAGNOSTIC_ARCHIVE_BYTES)
      throw httpError("Diagnostic archives are limited to 256 MiB.", 413);
    return new Response(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${filename(scope)}"`,
      },
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  try {
    const { scope, token, profile, providerScope } = await context(req);
    const archive = await readArchive(req);
    await localRequest(req);
    if (activeProfileId() !== profile)
      throw httpError("The active profile changed. Reopen Settings and preview the file again.", 409);
    const log = await traces(scope);
    if (activeProfileId() !== profile)
      throw httpError("The active profile changed. Reopen Settings and preview the file again.", 409);
    return json(await importDiagnosticBundles(
      log, scope, archive, JSON.stringify([providerScope, profile]), token,
    ));
  } catch (error) {
    return failure(error);
  }
}
