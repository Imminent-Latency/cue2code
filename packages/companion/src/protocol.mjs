import { createHash } from "node:crypto";

export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024;

export function computeWebSocketAccept(clientKey) {
  return createHash("sha1")
    .update(String(clientKey).trim() + WS_GUID, "utf8")
    .digest("base64");
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export function encodeWsTextFrame(text) {
  return encodeWsFrame(0x1, Buffer.from(String(text), "utf8"));
}

export function encodeWsPongFrame(payload = Buffer.alloc(0)) {
  return encodeWsFrame(0xa, Buffer.isBuffer(payload) ? payload : Buffer.from(payload));
}

export function encodeWsCloseFrame(code = 1000, reason = "") {
  const reasonBuf = Buffer.from(reason, "utf8");
  const buf = Buffer.allocUnsafe(2 + reasonBuf.length);
  buf.writeUInt16BE(code, 0);
  reasonBuf.copy(buf, 2);
  return encodeWsFrame(0x8, buf);
}

/**
 * Incrementally decodes RFC 6455 frames from a Buffer.
 * Returns `{ frames, rest }`.
 */
export function decodeWsFrames(buffer, maxPayloadBytes = MAX_WS_PAYLOAD_BYTES) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      const bigLen = buffer.readBigUInt64BE(cursor);
      if (bigLen > BigInt(maxPayloadBytes)) {
        throw new Error("WebSocket frame exceeds max payload limit");
      }
      payloadLen = Number(bigLen);
      cursor += 8;
    }

    if (payloadLen > maxPayloadBytes) {
      throw new Error("WebSocket frame exceeds max payload limit");
    }

    const maskBytes = masked ? 4 : 0;
    if (cursor + maskBytes + payloadLen > buffer.length) break;

    let maskKey = null;
    if (masked) {
      maskKey = buffer.subarray(cursor, cursor + 4);
      cursor += 4;
    }

    const payload = Buffer.from(buffer.subarray(cursor, cursor + payloadLen));
    if (maskKey) {
      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= maskKey[i & 3];
      }
    }

    frames.push({ fin, opcode, payload });
    offset = cursor + payloadLen;
  }

  return {
    frames,
    rest: buffer.subarray(offset),
  };
}
