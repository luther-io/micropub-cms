import { Container, getContainer } from "@cloudflare/containers";
import type { Bindings } from "../env";
import type { GpsCoordinates } from "./exif";

/** Runs `container/server.mjs`. It gets no internet access and no credentials. */
export class VideoContainer extends Container<Bindings> {
  override defaultPort = 8080;
  override sleepAfter = "2m";
  override enableInternet = false;
}

/** The file itself can't be converted, so trying again won't help. */
export class InvalidVideoError extends Error {}

export interface ConvertedVideo {
  width: number;
  height: number;
  duration: number;
  size: number;
  gps: GpsCoordinates | null;
}

export interface VideoConversion extends ConvertedVideo {
  mp4(): Promise<ReadableStream<Uint8Array>>;
  poster(): Promise<Uint8Array>;
  /** Free the converter. Call this when done, also after a failure. */
  close(): Promise<void>;
}

type Status = { state: "running" } | ({ state: "done" } & ConvertedVideo);

const pollMs = 3000;
const limitMs = 20 * 60_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Convert an original to an H.264 MP4 and a JPEG poster. */
export async function convertVideo(
  binding: DurableObjectNamespace<VideoContainer>,
  id: string,
  openOriginal: () => Promise<ReadableStream>,
): Promise<VideoConversion> {
  const container = getContainer(binding, id);
  const close = () => container.destroy().catch(() => {});

  async function call(path: string, init?: RequestInit) {
    const response = await container.fetch(new Request(`http://converter${path}`, init));
    if (response.ok) return response;
    if (response.status === 422)
      throw new InvalidVideoError((await response.json<{ error: string }>()).error);
    await response.body?.cancel();
    throw new Error(`Video converter answered ${path} with HTTP ${response.status}`);
  }

  try {
    // Other videos may be using every converter. Wait for one before opening the original.
    const startBy = Date.now() + limitMs;
    while (!(await call("/health").catch(() => null))) {
      if (Date.now() > startBy) throw new Error("No video converter was available");
      await sleep(10_000);
    }
    const accepted = await call("/convert", { method: "POST", body: await openOriginal() });
    await accepted.body?.cancel();
    const deadline = Date.now() + limitMs;
    for (;;) {
      const status = await (await call("/status")).json<Status>();
      if (status.state === "done")
        return {
          ...status,
          mp4: async () => (await call("/video")).body!,
          poster: async () => new Uint8Array(await (await call("/poster")).arrayBuffer()),
          close,
        };
      if (Date.now() > deadline) throw new Error("Video conversion took too long");
      await sleep(pollMs);
    }
  } catch (error) {
    await close();
    throw error;
  }
}
