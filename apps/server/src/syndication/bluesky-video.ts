import { DeliveryError } from "./content";
import type { SharedVideo } from "./video";

const service = "https://video.bsky.app/xrpc/app.bsky.video.";
// The limits in Bluesky's own app.
export const blueskyVideoLimits = { seconds: 10 * 60, bytes: 300_000_000 };
const pollMs = 5000;
const processingMs = 4 * 60_000;

export interface VideoSession {
  did: string;
  accessJwt: string;
  didDoc?: { service?: { id: string; serviceEndpoint: unknown }[] };
}

interface JobStatus {
  jobId?: string;
  state?: string;
  blob?: unknown;
  error?: string;
  failureCode?: string;
}

/** The server that stores this account's posts and issues its upload tokens. */
function accountServer({ didDoc }: VideoSession) {
  const endpoint = didDoc?.service?.find(({ id }) => id.endsWith("#atproto_pds"))?.serviceEndpoint;
  const url = typeof endpoint === "string" && URL.canParse(endpoint) ? new URL(endpoint) : null;
  // The session token goes to this server, so accept only Bluesky's own.
  if (url?.protocol !== "https:" || url.port || !url.hostname.endsWith(".host.bsky.network"))
    throw new DeliveryError("Bluesky did not return a server that accepts videos.");
  return url;
}

async function uploadToken(session: VideoSession) {
  const server = accountServer(session);
  const query = new URLSearchParams({
    aud: `did:web:${server.hostname}`,
    lxm: "com.atproto.repo.uploadBlob",
    exp: String(Math.floor(Date.now() / 1000) + 30 * 60),
  });
  const response = await fetch(`${server.origin}/xrpc/com.atproto.server.getServiceAuth?${query}`, {
    headers: { Authorization: `Bearer ${session.accessJwt}` },
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok)
    throw new DeliveryError(`Bluesky did not allow a video upload (HTTP ${response.status}).`);
  return (await response.json<{ token: string }>()).token;
}

// The service returns the job directly or inside `jobStatus`.
async function readJob(response: Response): Promise<JobStatus> {
  const body = await response
    .json<JobStatus & { jobStatus?: JobStatus }>()
    .catch((): JobStatus & { jobStatus?: JobStatus } => ({}));
  return body.jobStatus ?? body;
}

// Show and log only the service's short codes, never its messages.
function reason(...codes: (string | undefined)[]) {
  return codes.find((code) => code && /^\w{1,60}$/.test(code));
}

/** Upload a video to Bluesky, wait for it to be processed, and return its blob. */
export async function uploadVideo(
  session: VideoSession,
  video: SharedVideo,
  media: R2Bucket,
  keepSending: () => Promise<void>,
): Promise<unknown> {
  const token = await uploadToken(session);
  const object = await media.get(video.key);
  if (!object) throw new DeliveryError("Could not find the public video for Bluesky.");
  const query = new URLSearchParams({
    did: session.did,
    name: video.key.slice(video.key.lastIndexOf("/") + 1),
  });
  await keepSending();
  const uploaded = await fetch(`${service}uploadVideo?${query}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "video/mp4" },
    body: object.body.pipeThrough(new FixedLengthStream(object.size)),
    redirect: "manual",
    signal: AbortSignal.timeout(3 * 60_000),
  }).catch(() => {
    throw new DeliveryError("The video upload to Bluesky did not finish. Retry later.");
  });
  let job = await readJob(uploaded);
  // Bluesky answers a repeated upload with an error that includes the existing job or blob.
  if (!job.blob && !job.jobId) {
    const code = reason(job.error, job.failureCode);
    throw new DeliveryError(
      `Bluesky rejected the video (HTTP ${uploaded.status}${code ? `, ${code}` : ""}). Check that your Bluesky email is verified and that you haven't reached its daily video limit.`,
    );
  }
  const { jobId } = job;
  const deadline = Date.now() + processingMs;
  while (!job.blob) {
    if (job.state === "JOB_STATE_FAILED") {
      const code = reason(job.failureCode, job.error);
      throw new DeliveryError(`Bluesky could not process the video${code ? ` (${code})` : ""}.`);
    }
    if (Date.now() > deadline)
      throw new DeliveryError("Bluesky was still processing the video. Retry later.");
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    await keepSending();
    const response = await fetch(
      `${service}getJobStatus?${new URLSearchParams({ jobId: jobId! })}`,
      { redirect: "manual", signal: AbortSignal.timeout(10_000) },
    ).catch(() => null);
    // A failed lookup says nothing about the video, so check it again.
    if (response) job = await readJob(response);
  }
  return job.blob;
}
