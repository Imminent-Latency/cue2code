import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { BlobMetadata, BlobObject, BlobStore } from "./types";

function inferContentType(key: string): string {
  const ext = path.extname(key).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".json") return "application/json";
  return "application/octet-stream";
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function writePrivateFile(target: string, body: Buffer | string) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, body, { flag: "wx", mode: 0o600 });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * Local filesystem implementation of `BlobStore` backed by a root directory.
 */
export class NodeFsBlobStore implements BlobStore {
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(/* turbopackIgnore: true */ rootDir);
  }

  private resolveKey(key: string): string {
    const trimmed = key.trim();
    if (!trimmed || trimmed.includes("\0") || trimmed.includes("\\")) {
      throw new Error(`Invalid blob key: "${key}"`);
    }
    if (path.isAbsolute(trimmed)) {
      throw new Error(`Absolute blob key is not allowed: "${key}"`);
    }
    const segments = trimmed.split("/");
    if (segments.some((s) => !s || s === "." || s === "..")) {
      throw new Error(`Unsafe blob key traversal: "${key}"`);
    }
    const target = path.resolve(/* turbopackIgnore: true */ this.rootDir, trimmed);
    if (!target.startsWith(this.rootDir + path.sep)) {
      throw new Error(`Blob key escapes root directory: "${key}"`);
    }
    return target;
  }

  private metaPath(filePath: string): string {
    return `${filePath}.meta.json`;
  }

  async put(
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
  ): Promise<{ key: string; size: number; etag?: string }> {
    const target = this.resolveKey(key);
    const dir = path.dirname(target);
    mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true, mode: 0o700 });
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    const etag = sha256Hex(buf);
    writePrivateFile(target, buf);
    const meta = {
      contentType: contentType || inferContentType(key),
      size: buf.length,
      etag,
    };
    const metaDest = this.metaPath(target);
    writePrivateFile(metaDest, JSON.stringify(meta));
    return { key, size: buf.length, etag };
  }

  async get(key: string): Promise<BlobObject | null> {
    const target = this.resolveKey(key);
    if (!existsSync(/* turbopackIgnore: true */ target)) return null;
    const body = readFileSync(/* turbopackIgnore: true */ target);
    let contentType = inferContentType(key);
    let etag: string | undefined;
    const metaDest = this.metaPath(target);
    if (existsSync(/* turbopackIgnore: true */ metaDest)) {
      try {
        const parsed = JSON.parse(
          readFileSync(/* turbopackIgnore: true */ metaDest, "utf8"),
        ) as Partial<BlobMetadata>;
        if (parsed.contentType) contentType = parsed.contentType;
        if (parsed.etag) etag = parsed.etag;
      } catch {
        /* Fall back to inferred metadata. */
      }
    }
    return {
      body,
      contentType,
      size: body.length,
      etag: etag ?? sha256Hex(body),
    };
  }

  async head(key: string): Promise<BlobMetadata | null> {
    const target = this.resolveKey(key);
    if (!existsSync(/* turbopackIgnore: true */ target)) return null;
    const metaDest = this.metaPath(target);
    if (existsSync(/* turbopackIgnore: true */ metaDest)) {
      try {
        const parsed = JSON.parse(
          readFileSync(/* turbopackIgnore: true */ metaDest, "utf8"),
        ) as Partial<BlobMetadata>;
        if (
          typeof parsed.contentType === "string" &&
          typeof parsed.size === "number"
        ) {
          return {
            contentType: parsed.contentType,
            size: parsed.size,
            ...(parsed.etag ? { etag: parsed.etag } : {}),
          };
        }
      } catch {
        /* Fall back to stat. */
      }
    }
    const stat = statSync(/* turbopackIgnore: true */ target);
    return {
      contentType: inferContentType(key),
      size: stat.size,
    };
  }

  async exists(key: string): Promise<boolean> {
    const target = this.resolveKey(key);
    return existsSync(/* turbopackIgnore: true */ target);
  }

  async delete(key: string): Promise<boolean> {
    const target = this.resolveKey(key);
    const existed = existsSync(/* turbopackIgnore: true */ target);
    if (existed) {
      unlinkSync(/* turbopackIgnore: true */ target);
    }
    const metaDest = this.metaPath(target);
    if (existsSync(/* turbopackIgnore: true */ metaDest)) {
      unlinkSync(/* turbopackIgnore: true */ metaDest);
    }
    return existed;
  }
}
