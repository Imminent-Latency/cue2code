export interface BlobObject {
  body: Buffer;
  contentType: string;
  size: number;
  etag?: string;
}

export interface BlobMetadata {
  contentType: string;
  size: number;
  etag?: string;
}

/**
 * Pluggable binary object storage interface for screenshots and binary assets.
 */
export interface BlobStore {
  put(
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
  ): Promise<{ key: string; size: number; etag?: string }>;
  get(key: string): Promise<BlobObject | null>;
  delete(key: string): Promise<boolean>;
  head(key: string): Promise<BlobMetadata | null>;
  exists(key: string): Promise<boolean>;
}
