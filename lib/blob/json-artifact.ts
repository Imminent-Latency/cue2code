import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { z } from "zod";
import type { BlobStore } from "./types";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
export const MAX_JSON_ARTIFACT_BYTES = 64 * 1024 * 1024;

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const length = z.number().int().positive().max(MAX_JSON_ARTIFACT_BYTES);
export const jsonArtifactReferenceSchema = z.object({
  version: z.literal(1),
  key: z.string().max(300),
  sha256: digest,
  length,
  mediaType: z.literal("application/json"),
  encoding: z.enum(["identity", "gzip"]),
  jsonSha256: digest,
  jsonLength: length,
});
export type JsonArtifactReference = z.infer<typeof jsonArtifactReferenceSchema>;

export class ArtifactUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("The saved artifact is missing or failed integrity verification.", { cause });
    this.name = "ArtifactUnavailableError";
  }
}

function sha256(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

/** JSON bytes must already be validated and redacted before publication. */
export class JsonArtifactStore {
  private readonly prefix: string;

  constructor(private readonly blobs: BlobStore, scope: string) {
    if (!scope) throw new Error("Artifact storage requires a scope.");
    this.prefix = `artifacts/v1/${sha256(scope)}`;
  }

  private key(ref: Pick<JsonArtifactReference, "sha256" | "encoding">) {
    return `${this.prefix}/${ref.sha256}.json${ref.encoding === "gzip" ? ".gz" : ""}`;
  }

  async publish(encoded: string): Promise<JsonArtifactReference> {
    const raw = Buffer.from(encoded, "utf8");
    if (!raw.length || raw.length > MAX_JSON_ARTIFACT_BYTES)
      throw new Error("JSON artifact exceeds its byte limit.");
    const compressed = await compress(raw);
    const encoding = compressed.length < raw.length ? "gzip" : "identity";
    const bytes = encoding === "gzip" ? compressed : raw;
    const ref: JsonArtifactReference = {
      version: 1,
      key: "",
      sha256: sha256(bytes),
      length: bytes.length,
      mediaType: "application/json",
      encoding,
      jsonSha256: sha256(raw),
      jsonLength: raw.length,
    };
    ref.key = this.key(ref);

    const existing = await this.blobs.get(ref.key);
    if (existing?.body.length === ref.length && sha256(existing.body) === ref.sha256)
      return ref;

    await this.blobs.put(
      ref.key,
      bytes,
      encoding === "gzip" ? "application/gzip" : ref.mediaType,
    );
    // Verify the stored body before a caller can publish the reference.
    await this.read(ref);
    return ref;
  }

  async read(input: unknown): Promise<string> {
    try {
      const ref = jsonArtifactReferenceSchema.parse(input);
      if (ref.key !== this.key(ref)) throw new ArtifactUnavailableError();
      const payload = await this.blobs.get(ref.key);
      if (!payload || payload.body.length !== ref.length || sha256(payload.body) !== ref.sha256)
        throw new ArtifactUnavailableError();

      const raw = ref.encoding === "gzip"
        ? await decompress(payload.body, { maxOutputLength: ref.jsonLength })
        : payload.body;
      if (raw.length !== ref.jsonLength || sha256(raw) !== ref.jsonSha256)
        throw new ArtifactUnavailableError();
      return raw.toString("utf8");
    } catch (error) {
      if (error instanceof ArtifactUnavailableError) throw error;
      throw new ArtifactUnavailableError(error);
    }
  }

  async delete(input: unknown): Promise<boolean> {
    const result = jsonArtifactReferenceSchema.safeParse(input);
    if (!result.success || result.data.key !== this.key(result.data)) return false;
    return this.blobs.delete(result.data.key);
  }
}

export function matchesInlineArtifact(encoded: string, ref: JsonArtifactReference): boolean {
  return Buffer.byteLength(encoded, "utf8") === ref.jsonLength &&
    sha256(encoded) === ref.jsonSha256;
}
