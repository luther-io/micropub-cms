import { Buffer } from "node:buffer";
import { BodyTooLargeError } from "../body-limit";

export class MalformedMultipartError extends Error {}

export interface MultipartPart {
  name: string;
  /** Set for file parts only. */
  filename?: string;
  /** Read this to the end before asking for the next part. */
  body: AsyncGenerator<Uint8Array, void>;
}

const maxHeaderBytes = 16 * 1024;
const headerEnd = Buffer.from("\r\n\r\n");

function parameter(disposition: string, key: string): string | undefined {
  const match = new RegExp(`;\\s*${key}=(?:"((?:[^"\\\\]|\\\\.)*)"|([^;\\s]+))`, "i").exec(
    disposition,
  );
  if (!match) return undefined;
  return (match[1]?.replace(/\\"/g, '"') ?? match[2]!).replace(/%22/g, '"');
}

/** Read multipart parts one at a time, so a large file never has to fit in memory. */
export async function* readMultipart(
  req: Request,
  maxBytes: number,
): AsyncGenerator<MultipartPart, void> {
  const match = /;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(req.headers.get("Content-Type") ?? "");
  if (!match || !req.body) throw new MalformedMultipartError();
  const delimiter = Buffer.from(`\r\n--${match[1] ?? match[2]}`);
  const reader = (req.body as ReadableStream<Uint8Array>).getReader();
  // The first boundary has no line break before it.
  let buffer = Buffer.from("\r\n");
  let total = 0;

  async function readMore() {
    const { done, value } = await reader.read();
    if (done) throw new MalformedMultipartError();
    total += value.byteLength;
    if (total > maxBytes) throw new BodyTooLargeError(maxBytes);
    buffer = Buffer.concat([buffer, value]);
  }

  async function* untilBoundary(): AsyncGenerator<Uint8Array, void> {
    for (;;) {
      const end = buffer.indexOf(delimiter);
      // Without a match, the last few bytes may be the start of a boundary.
      const safe = end >= 0 ? end : buffer.length - delimiter.length + 1;
      if (safe > 0) {
        const chunk = buffer.subarray(0, safe);
        buffer = buffer.subarray(safe);
        yield chunk;
      }
      if (end >= 0) {
        buffer = buffer.subarray(delimiter.length);
        return;
      }
      await readMore();
    }
  }

  try {
    for await (const _ of untilBoundary());
    for (;;) {
      while (buffer.length < 2) await readMore();
      if (buffer.toString("latin1", 0, 2) === "--") return;
      let end: number;
      while ((end = buffer.indexOf(headerEnd)) < 0) {
        if (buffer.length > maxHeaderBytes) throw new MalformedMultipartError();
        await readMore();
      }
      const disposition = /^content-disposition:.*$/im.exec(buffer.toString("utf8", 0, end))?.[0];
      const name = disposition && parameter(disposition, "name");
      if (name === undefined || name === "") throw new MalformedMultipartError();
      buffer = buffer.subarray(end + headerEnd.length);
      yield { name, filename: parameter(disposition!, "filename"), body: untilBoundary() };
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
