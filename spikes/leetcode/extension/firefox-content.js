// Firefox cannot receive runtime messages directly from a web page. The
// background independently checks the browser-supplied sender URL and frame.
window.addEventListener("message", (event) => {
  if (
    event.source !== window ||
    event.origin !== location.origin ||
    event.data?.type !== "cue2code:bridge-request" ||
    event.ports.length !== 1
  ) return;

  const [port] = event.ports;
  port.postMessage({ received: true });
  browser.runtime.sendMessage({
    type: "cue2code:bridge-request",
    request: event.data.request,
  }).then(
    (response) => port.postMessage(response),
    () => port.postMessage({ ok: false, errorCode: "BRIDGE_NOT_DETECTED" }),
  ).finally(() => port.close());
});
