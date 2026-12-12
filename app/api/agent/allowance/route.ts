import { normalizeAiAllowance } from "@/lib/ai-allowance";
import { failure, json, localRequest } from "@/lib/http";
import { getPlatformContext } from "@/lib/platform/context";
export const runtime = "nodejs";
// What the host reports for this account's AI allowance. A local install has none.
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const report = await getPlatformContext()?.readAiAllowance?.();
    return json({ allowance: normalizeAiAllowance(report) });
  } catch (e) {
    return failure(e);
  }
}
