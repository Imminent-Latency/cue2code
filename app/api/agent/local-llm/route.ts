import { failure, json, localRequest } from "@/lib/http";
import {
  completeLocalLlmJob,
  localLlmBridgeScopeKey,
  localLlmReplySchema,
  pendingLocalLlmJobs,
  recordLocalLlmBridgePoll,
} from "@/lib/local-llm-bridge";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const url = new URL(req.url);
    const ext = url.searchParams.get("ext") === "1";
    const perm = url.searchParams.get("perm") === "1";
    const version = url.searchParams.get("v") || undefined;
    const scopeKey = localLlmBridgeScopeKey();
    recordLocalLlmBridgePoll(scopeKey, {
      extReachable: ext,
      hasPermission: perm,
      version,
    });
    return json({ jobs: pendingLocalLlmJobs(scopeKey) });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = localLlmReplySchema.parse(await req.json());
    completeLocalLlmJob(localLlmBridgeScopeKey(), body);
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
