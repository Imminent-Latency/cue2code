import "./background.mjs";
import { checkSender } from "./bridge.mjs";

chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  if (message?.protocol !== 1 || message.op !== "checkStoreUpdate") return false;
  try {
    checkSender(sender);
  } catch {
    reply({ ok: false, error: "Untrusted caller", errorCode: "UNTRUSTED_CALLER" });
    return false;
  }
  (async () => {
    const info = await chrome.management.getSelf();
    if (info.installType !== "normal" || !chrome.runtime.requestUpdateCheck) {
      return { status: "unavailable" };
    }
    // The update is applied by the browser once the extension becomes idle.
    return chrome.runtime.requestUpdateCheck();
  })().then(
    (data) => reply({ ok: true, data }),
    () => reply({ ok: false, error: "Could not check for an update", errorCode: "EXTENSION_ACTION_FAILED" }),
  );
  return true;
});
