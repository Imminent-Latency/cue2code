export const ACP_HOST_NAME = 'com.cue2code.acp';
export const ACP_PORT_NAME = 'cue2code-acp-v1';
export const MAX_PAGE_ENVELOPE_BYTES = 512 * 1024;
const ALLOWED_PAGE_ENVELOPE_TYPES = new Set([
  'select_provider',
  'acp',
  'browser_tool_result',
]);
const encoder = new TextEncoder();

export function createAcpRelay({
  checkSender,
  connectNative,
  hostName = ACP_HOST_NAME,
  portName = ACP_PORT_NAME,
  getLastError = () => null,
}) {
  let active = false;

  const onConnectExternal = (port) => {
    if (!port || port.name !== portName) {
      try {
        port?.disconnect?.();
      } catch {}
      return;
    }
    try {
      checkSender(port.sender);
    } catch {
      try {
        port.disconnect();
      } catch {}
      return;
    }
    if (active) {
      try {
        port.postMessage({
          type: 'bridge_error',
          message:
            'Another Cue2Code tab is already connected to the local ACP companion. Disconnect it first.',
        });
      } catch {}
      try {
        port.disconnect();
      } catch {}
      return;
    }

    active = true;
    let native;
    try {
      native = connectNative(hostName);
    } catch (err) {
      active = false;
      try {
        port.postMessage({
          type: 'bridge_error',
          message:
            err instanceof Error
              ? err.message
              : 'Could not start Cue2Code ACP native host.',
        });
      } catch {}
      try {
        port.disconnect();
      } catch {}
      return;
    }

    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      active = false;
      try {
        native?.disconnect?.();
      } catch {}
      try {
        port?.disconnect?.();
      } catch {}
    };

    native.onMessage.addListener((message) => {
      if (closed) return;
      try {
        port.postMessage(message);
      } catch {
        finish();
      }
    });

    native.onDisconnect.addListener(() => {
      if (closed) return;
      const reason = getLastError() || 'Companion disconnected';
      try {
        port.postMessage({ type: 'bridge_error', message: reason });
      } catch {}
      finish();
    });

    port.onMessage.addListener((message) => {
      if (closed) return;
      if (
        !message ||
        typeof message !== 'object' ||
        Array.isArray(message) ||
        !ALLOWED_PAGE_ENVELOPE_TYPES.has(message.type)
      ) {
        finish();
        return;
      }
      let bytes;
      try {
        bytes = encoder.encode(JSON.stringify(message)).length;
      } catch {
        finish();
        return;
      }
      if (!bytes || bytes > MAX_PAGE_ENVELOPE_BYTES) {
        finish();
        return;
      }
      try {
        native.postMessage(message);
      } catch {
        finish();
      }
    });

    port.onDisconnect.addListener(finish);
  };

  return {
    onConnectExternal,
    isActive: () => active,
  };
}
