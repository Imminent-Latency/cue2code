import { endianness } from "node:os";

// Chrome Native Messaging caps host -> extension messages at 1 MiB.
// Reserve 1 KiB headroom so framing + envelope overhead stays strictly under limit.
export const MAX_NATIVE_OUTBOUND_BYTES = 1024 * 1024 - 1024;
// Extension -> host supports larger payloads (e.g. JPEG screenshots up to 12 MiB).
export const MAX_NATIVE_INBOUND_BYTES = 16 * 1024 * 1024;
export const MAX_ACP_LINE_BYTES = 16 * 1024 * 1024;

const isLittleEndian = endianness() === "LE";

export function encodeNative(message, maxBytes = MAX_NATIVE_OUTBOUND_BYTES) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (!body.length || body.length > maxBytes) {
    throw new Error(
      `Native message size (${body.length} bytes) exceeds limit (${maxBytes} bytes).`,
    );
  }
  const header = Buffer.alloc(4);
  if (isLittleEndian) header.writeUInt32LE(body.length, 0);
  else header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

export class NativeDecoder {
  buffer = Buffer.alloc(0);

  constructor(onMessage, maxBytes = MAX_NATIVE_INBOUND_BYTES) {
    this.onMessage = onMessage;
    this.maxBytes = maxBytes;
  }

  push(chunk) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    this.buffer = Buffer.concat([this.buffer, bytes]);
    while (this.buffer.length >= 4) {
      const size = isLittleEndian
        ? this.buffer.readUInt32LE(0)
        : this.buffer.readUInt32BE(0);
      if (!size || size > this.maxBytes) {
        throw new Error("Invalid native frame length");
      }
      if (this.buffer.length < size + 4) return;
      const body = this.buffer.subarray(4, size + 4);
      this.buffer = this.buffer.subarray(size + 4);
      this.onMessage(JSON.parse(body.toString("utf8")));
    }
  }

  end() {
    if (this.buffer.length) {
      throw new Error("Truncated native frame");
    }
  }
}

export class JsonLineDecoder {
  parts = [];
  length = 0;

  constructor(onMessage, maxBytes = MAX_ACP_LINE_BYTES) {
    this.onMessage = onMessage;
    this.maxBytes = maxBytes;
  }

  push(chunk) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    let start = 0;
    while (start < bytes.length) {
      const end = bytes.indexOf(10, start);
      const part = bytes.subarray(start, end < 0 ? bytes.length : end);
      this.length += part.length;
      if (this.length > this.maxBytes) {
        throw new Error("ACP JSON line exceeds transport limit");
      }
      this.parts.push(part);
      if (end < 0) return;
      const line = (this.parts.length === 1 ? part : Buffer.concat(this.parts, this.length))
        .toString("utf8").trim();
      this.parts.length = this.length = 0;
      start = end + 1;
      // Some CLIs print startup notices to stdout. Broken RPC objects are fatal.
      if (line.startsWith("{")) {
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          throw new Error("Malformed ACP JSON line.");
        }
        this.onMessage(message);
      }
    }
  }

  end() {
    if (this.length && Buffer.concat(this.parts, this.length).toString("utf8").trim()) {
      throw new Error("Truncated ACP JSON line");
    }
  }
}

export function isJsonRpc(message) {
  return (
    !!message &&
    typeof message === "object" &&
    !Array.isArray(message) &&
    message.jsonrpc === "2.0" &&
    (typeof message.method === "string" ||
      ("id" in message && ("result" in message || "error" in message)))
  );
}

export function redactDiagnostic(text) {
  return String(text ?? "")
    .replace(
      /((?:api[_-]?key|token|secret|password|authorization)["']?\s*[=:]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:Basic\s+|Bearer\s+)?[^\s"',}]+)/gi,
      (_, key, value) => {
        const quote = /^["']/.test(value) ? value[0] : "";
        return `${key}${quote}[REDACTED]${quote}`;
      },
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9._-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]");
}

export function formatJsonRpcError(error, stderrTail) {
  const baseMsg =
    typeof error?.message === "string" && error.message.trim()
      ? error.message.trim()
      : "ACP error";
  const parts = [
    error?.code !== undefined
      ? `${baseMsg} [code ${String(error.code)}]`
      : baseMsg,
  ];
  if (error?.data !== undefined) {
    let serialized = "";
    try {
      serialized =
        typeof error.data === "string" ? error.data : JSON.stringify(error.data);
    } catch {
      serialized = String(error.data);
    }
    const cleanData = redactDiagnostic(serialized).slice(0, 500);
    if (cleanData) parts.push(`data=${cleanData}`);
  }
  const cleanStderr = stderrTail
    ? redactDiagnostic(stderrTail).trim().slice(-500)
    : "";
  if (cleanStderr) parts.push(`stderr=${cleanStderr}`);
  return Object.assign(new Error(parts.join(" | ")), {
    code: error?.code,
    data: error?.data,
  });
}

// Count the bytes JSON.stringify will write, including escapes and lone surrogates.
function jsonCharBytes(code) {
  if (code === 34 || code === 92) return 2;
  if (code < 32) {
    return code === 8 || code === 9 || code === 10 || code === 12 || code === 13 ? 2 : 6;
  }
  if (code < 128) return 1;
  if (code < 2048) return 2;
  if (code >= 0xd800 && code <= 0xdfff) return 6;
  return code <= 0xffff ? 3 : 4;
}

// Leave room for the host's request id and event envelope.
export function chunkStreamEvent(event, maxBytes = MAX_NATIVE_OUTBOUND_BYTES - 1024) {
  if (event?.type === "done") {
    // All ACP answer text has already been sent as deltas.
    const { text, ...done } = event;
    return [done];
  }
  if (
    (event?.type !== "text" && event?.type !== "thought") ||
    typeof event.delta !== "string"
  ) return [event];

  const { delta } = event;
  const first = { ...event, delta: "" };
  let remaining = maxBytes - Buffer.byteLength(JSON.stringify(first));
  if (delta.length * 6 <= remaining) return [event];

  const rest = event.type === "text" ? { ...first, replace: false } : first;
  const restBudget = maxBytes - Buffer.byteLength(JSON.stringify(rest));
  const out = [];
  let start = 0;
  for (let i = 0; i < delta.length;) {
    const code = delta.codePointAt(i);
    const size = jsonCharBytes(code);
    if (size > remaining) {
      if (i === start) throw new Error("Native event limit is too small.");
      out.push({ ...(start ? rest : first), delta: delta.slice(start, i) });
      start = i;
      remaining = restBudget;
      if (size > remaining) throw new Error("Native event limit is too small.");
    }
    remaining -= size;
    i += code > 0xffff ? 2 : 1;
  }
  if (!start) return [event];
  out.push({ ...rest, delta: delta.slice(start) });
  return out;
}
