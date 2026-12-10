/**
 * Parses artifacts.lock and RIWB1 sysroot bundles, and extracts target files from TAR archives.
 */

export type ArtifactLockEntry = {
  name: string;
  sha256: string;
};

export type ArtifactsLock = {
  repo: string;
  tag: string;
  assets: ArtifactLockEntry[];
};

const decoder = new TextDecoder();

/** Parse key=value / `<name> sha256=<hex>` entries from artifacts.lock. */
export function parseArtifactsLock(content: string): ArtifactsLock {
  let repo = "";
  let tag = "";
  const assets: ArtifactLockEntry[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("repo=")) {
      repo = line.slice("repo=".length).trim();
      continue;
    }
    if (line.startsWith("tag=")) {
      tag = line.slice("tag=".length).trim();
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length >= 2 && parts[1]?.startsWith("sha256=")) {
      assets.push({
        name: parts[0]!,
        sha256: parts[1].slice("sha256=".length).trim().toLowerCase(),
      });
    }
  }

  if (!repo || !tag || assets.length === 0) {
    throw new Error("Invalid artifacts.lock: expected repo, tag, and at least one sha256 asset.");
  }
  return { repo, tag, assets };
}

/**
 * Parse an RIWB1 sysroot bundle:
 * `"RIWB1\n"` (6 bytes) + uint32 LE index byte length (4 bytes) + JSON index `{ files: [{ p, o, l }] }` + concatenated blobs.
 */
export function parseRiwb1Bundle(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.byteLength < 10) {
    throw new Error("Bad RIWB1 bundle: buffer too short");
  }
  const magic = decoder.decode(bytes.subarray(0, 6));
  if (magic !== "RIWB1\n") {
    throw new Error(`Bad RIWB1 sysroot bundle magic: ${JSON.stringify(magic)}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const indexLen = view.getUint32(6, true);
  const base = 10 + indexLen;
  if (base > bytes.byteLength) {
    throw new Error("Bad RIWB1 bundle: index length exceeds buffer size");
  }
  const indexJson = decoder.decode(bytes.subarray(10, base));
  const index = JSON.parse(indexJson) as {
    files?: Array<{ p?: string; o?: number; l?: number }>;
  };
  if (!Array.isArray(index.files)) {
    throw new Error("Bad RIWB1 bundle: missing files index");
  }

  const out = new Map<string, Uint8Array>();
  for (const entry of index.files) {
    if (!entry?.p || entry.p === "manifest.json") continue;
    const offset = Number(entry.o ?? 0);
    const length = Number(entry.l ?? 0);
    if (offset < 0 || length < 0 || base + offset + length > bytes.byteLength) {
      throw new Error(`Bad RIWB1 bundle slice for "${entry.p}"`);
    }
    out.set(entry.p, bytes.subarray(base + offset, base + offset + length));
  }
  return out;
}

function readTarString(buf: Uint8Array, start: number, len: number): string {
  let end = start;
  const max = Math.min(buf.length, start + len);
  while (end < max && buf[end] !== 0) end++;
  return decoder.decode(buf.subarray(start, end));
}

function parseTarOctal(buf: Uint8Array, start: number, len: number): number {
  if (buf[start] !== undefined && (buf[start]! & 0x80) !== 0) {
    // Base-256 big-endian length encoding (GNU/star extension)
    let val = 0;
    for (let i = start; i < start + len; i++) {
      val = val * 256 + (i === start ? buf[i]! & 0x7f : buf[i]!);
    }
    return val;
  }
  const raw = readTarString(buf, start, len).trim();
  if (!raw) return 0;
  return parseInt(raw, 8) || 0;
}

function parsePaxRecords(buf: Uint8Array): Record<string, string> {
  const text = decoder.decode(buf);
  const out: Record<string, string> = {};
  let idx = 0;
  while (idx < text.length) {
    const sp = text.indexOf(" ", idx);
    if (sp < 0) break;
    const len = parseInt(text.slice(idx, sp), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(sp + 1, idx + len);
    const eq = record.indexOf("=");
    if (eq > 0) {
      out[record.slice(0, eq)] = record.slice(eq + 1).replace(/\n$/, "");
    }
    idx += len;
  }
  return out;
}

/**
 * Extract files matching `wantedBasenames` from an uncompressed TAR archive.
 * Supports standard USTAR (`prefix + name`), PAX (`typeflag === 'x'`), and GNU longname (`'L'`).
 */
export function extractSingleFilesFromTar(
  tarBytes: Uint8Array,
  wantedBasenames: Set<string>,
): Map<string, Uint8Array> {
  const result = new Map<string, Uint8Array>();
  let offset = 0;
  let nextPaxPath: string | null = null;
  let nextGnuLongName: string | null = null;

  while (offset + 512 <= tarBytes.byteLength) {
    const header = tarBytes.subarray(offset, offset + 512);
    offset += 512;

    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const size = parseTarOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 0);
    const rawName = readTarString(header, 0, 100);
    const rawPrefix = readTarString(header, 345, 155);
    let fullPath = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;

    const paddedSize = Math.ceil(size / 512) * 512;
    const data = tarBytes.subarray(offset, Math.min(tarBytes.byteLength, offset + size));
    offset += paddedSize;

    if (typeFlag === "x") {
      const pax = parsePaxRecords(data);
      if (pax.path) nextPaxPath = pax.path;
      continue;
    }
    if (typeFlag === "g") {
      continue;
    }
    if (typeFlag === "L") {
      nextGnuLongName = decoder.decode(data).replace(/\0+$/, "");
      continue;
    }

    if (nextPaxPath !== null) {
      fullPath = nextPaxPath;
      nextPaxPath = null;
    } else if (nextGnuLongName !== null) {
      fullPath = nextGnuLongName;
      nextGnuLongName = null;
    }

    const isRegularFile = typeFlag === "0" || typeFlag === "\0" || typeFlag === "";
    if (!isRegularFile) continue;

    const norm = fullPath.replace(/\\/g, "/");
    const basename = norm.slice(norm.lastIndexOf("/") + 1);
    if (wantedBasenames.has(basename)) {
      result.set(basename, new Uint8Array(data));
      if (result.size === wantedBasenames.size) break;
    }
  }

  return result;
}
