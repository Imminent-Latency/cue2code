import { endianness } from "node:os";

// Chrome Native Messaging caps host -> extension messages at 1 MiB.
// Reserve 1 KiB headroom so framing + envelope overhead stays strictly under limit.
export const MAX_NATIVE_MESSAGE = 1024 * 1024 - 1024;
export const MAX_ACP_LINE = 16 * 1024 * 1024;

const isLittleEndian = endianness() === "LE";

export function encodeNative(message, maxBytes = MAX_NATIVE_MESSAGE) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (!body.length || body.length > maxBytes) {
    throw new Error("Native message exceeds transport limit");
  }
  const header = Buffer.alloc(4);
  if (isLittleEndian) header.writeUInt32LE(body.length, 0);
  else header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

export class NativeDecoder {
  buffer = Buffer.alloc(0);

  constructor(onMessage, maxBytes = MAX_NATIVE_MESSAGE) {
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
  buffer = Buffer.alloc(0);

  constructor(onMessage, maxBytes = MAX_ACP_LINE) {
    this.onMessage = onMessage;
    this.maxBytes = maxBytes;
  }

  push(chunk) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    this.buffer = Buffer.concat([this.buffer, bytes]);
    let end;
    while ((end = this.buffer.indexOf(10)) >= 0) {
      if (end > this.maxBytes) {
        throw new Error("JSON line exceeds transport limit");
      }
      const line = this.buffer.subarray(0, end).toString("utf8").trim();
      this.buffer = this.buffer.subarray(end + 1);
      if (line) this.onMessage(JSON.parse(line));
    }
    if (this.buffer.length > this.maxBytes) {
      throw new Error("JSON line exceeds transport limit");
    }
  }

  end() {
    if (this.buffer.toString("utf8").trim()) {
      throw new Error("Truncated JSON line");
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
