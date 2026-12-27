export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export interface StoredMediaObject {
  body: ReadableStream;
  contentType: string;
  size: number;
  etag: string;
}

export interface ByteRange {
  offset: number;
  length: number;
}

// R2 needs every part except the last to be the same size, and at least 5 MiB.
const PART_BYTES = 8 * 1024 * 1024;

/** Narrow object-storage interface so media bytes can move off R2 later (ADR-0001). */
export interface MediaStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Store a large file without holding it in memory. Stores nothing if reading `chunks` fails. */
  putStream(key: string, chunks: AsyncIterable<Uint8Array>, contentType: string): Promise<void>;
  get(key: string, range?: ByteRange): Promise<StoredMediaObject | null>;
  size(key: string): Promise<number | null>;
  delete(key: string): Promise<void>;
}

export class R2MediaStore implements MediaStore {
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.bucket.put(key, bytes, {
      httpMetadata: { contentType, cacheControl: IMMUTABLE_CACHE_CONTROL },
    });
  }

  async putStream(
    key: string,
    chunks: AsyncIterable<Uint8Array>,
    contentType: string,
  ): Promise<void> {
    const upload = await this.bucket.createMultipartUpload(key, {
      httpMetadata: { contentType, cacheControl: IMMUTABLE_CACHE_CONTROL },
    });
    try {
      const parts: R2UploadedPart[] = [];
      const part = new Uint8Array(PART_BYTES);
      let filled = 0;
      for await (let chunk of chunks) {
        while (chunk.length > 0) {
          const taken = chunk.subarray(0, PART_BYTES - filled);
          part.set(taken, filled);
          filled += taken.length;
          chunk = chunk.subarray(taken.length);
          if (filled === PART_BYTES) {
            parts.push(await upload.uploadPart(parts.length + 1, part));
            filled = 0;
          }
        }
      }
      if (filled > 0 || parts.length === 0)
        parts.push(await upload.uploadPart(parts.length + 1, part.subarray(0, filled)));
      await upload.complete(parts);
    } catch (error) {
      await upload.abort().catch(() => {});
      throw error;
    }
  }

  async size(key: string): Promise<number | null> {
    return (await this.bucket.head(key))?.size ?? null;
  }

  async get(key: string, range?: ByteRange): Promise<StoredMediaObject | null> {
    const object = await this.bucket.get(key, range ? { range } : {});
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
