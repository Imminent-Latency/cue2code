import { existsSync } from "node:fs";
import { c2cEnv } from "./env.mjs";
import { dataGeneration, operationJournal } from "./data-environment";
import { getPlatformContext } from "./platform/context";
import { normalizeSafeError } from "./secret-redaction";
export function localRequest(req: Request): Promise<void> | void {
  const ctx = getPlatformContext();
  if (ctx?.requestAuthorized) {
    return ctx.requestAuthorized(req);
  }
  const host = req.headers.get("host");
  const port = c2cEnv("PORT") || "4318";
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
    throw new Error("This app accepts local requests only.");
  const origin = req.headers.get("origin");
  if (origin && origin !== `http://${host}`)
    throw new Error("Cross-origin requests are not allowed.");
  if (
    req.method !== "GET" &&
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    throw new Error("JSON request required.");
  if (existsSync(operationJournal()))
    throw new Error(
      "A data operation needs recovery. Restart the app to restore its previous state.",
    );
  const generation =
    req.headers.get("x-c2c-data-generation") ??
    req.headers.get("x-duo-data-generation");
  if (req.method !== "GET" && generation && generation !== dataGeneration())
    throw new Error(
      "Your library changed in another tab. Reload this page before making changes.",
    );
}
export function json(data: unknown, status = 200) {
  const runtime = getPlatformContext();
  const generation = runtime?.capabilities?.localSnapshots === false
    ? runtime.practiceProfileId ?? "initial"
    : dataGeneration();
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-C2C-Data-Generation": generation,
    },
  });
}
export function httpError(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}
export function failure(error: unknown) {
  const rawStatus =
    error && typeof error === "object" && "status" in error
      ? (error as { status?: unknown }).status
      : undefined;
  const status =
    typeof rawStatus === "number" && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : 400;
  const safeMessage =
    error instanceof Error
      ? normalizeSafeError(error, { httpStatus: status, fallback: "Request failed", maxLength: 500 }).message
      : "Request failed";
  return json({ error: safeMessage }, status);
}
