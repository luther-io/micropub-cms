export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export interface StoredMediaObject {
  body: ReadableStream;
  contentType: string;
  size: number;
  etag: string;
}

/** Narrow object-storage interface so media bytes can move off R2 later (ADR-0001). */
export interface MediaStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredMediaObject | null>;
  delete(key: string): Promise<void>;
}

export class R2MediaStore implements MediaStore {
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.bucket.put(key, bytes, {
      httpMetadata: { contentType, cacheControl: IMMUTABLE_CACHE_CONTROL },
    });
  }

  async get(key: string): Promise<StoredMediaObject | null> {
    const object = await this.bucket.get(key);
    if (!object) return null;
    return {
      body: object.body,
      contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
      size: object.size,
      etag: object.httpEtag,
    };
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }
}
