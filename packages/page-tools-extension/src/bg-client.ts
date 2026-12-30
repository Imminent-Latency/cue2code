import { getChromeApi } from "./chrome-types";
import type { BgRequest, BgResponse } from "./protocol";

export async function sendBg<T>(req: BgRequest): Promise<T> {
  const res = (await getChromeApi().runtime.sendMessage(req)) as BgResponse;
  if (!res || !res.ok) {
    throw new Error(res && !res.ok ? res.error : "Extension request failed.");
  }
  return res.data as T;
}
