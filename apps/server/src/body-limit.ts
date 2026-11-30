/** Thrown when a request body is larger than the limit given to {@link readFormDataWithLimit}. */
export class BodyTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Request body exceeds ${maxBytes} bytes`);
  }
}

/**
 * Parse a multipart or urlencoded body while counting the bytes actually read, so a request
 * without `Content-Length` cannot be buffered past `maxBytes`. The body is streamed straight
 * into the parser; no extra copy of it is held.
 */
export async function readFormDataWithLimit(req: Request, maxBytes: number): Promise<FormData> {
  if (!req.body) return req.formData();

  let total = 0;
  let exceeded = false;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        exceeded = true;
        controller.error(new BodyTooLargeError(maxBytes));
        return;
      }
      controller.enqueue(chunk);
    },
  });

  try {
    return await new Response(req.body.pipeThrough(counter), {
      headers: { "Content-Type": req.headers.get("Content-Type") ?? "" },
    }).formData();
  } catch (error) {
    if (exceeded) throw new BodyTooLargeError(maxBytes);
    throw error;
  }
}
