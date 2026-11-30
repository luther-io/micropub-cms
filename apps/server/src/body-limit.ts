/** Thrown when a request body is larger than the limit given to {@link readFormDataWithLimit}. */
export class BodyTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Request body exceeds ${maxBytes} bytes`);
  }
}

/**
 * Parse a multipart or urlencoded body while counting the bytes actually read, so a request
 * without `Content-Length` cannot be buffered past `maxBytes`.
 */
export async function readFormDataWithLimit(req: Request, maxBytes: number): Promise<FormData> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new BodyTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(bytes, {
    headers: { "Content-Type": req.headers.get("Content-Type") ?? "" },
  }).formData();
}
