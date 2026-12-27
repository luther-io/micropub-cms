import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { Bindings } from "../env";
import { runVideoJob, type VideoJob } from "../media/video";
import {
  type Deployment,
  type Job,
  deploymentSucceeded,
  failWait,
  probe,
  publication,
  windowMs,
  timeoutMessage,
} from "./publication";
import { sendOne, sendReady } from "./dispatch";

type Payload = Job & { manual?: boolean; destination?: string };
const once = { retries: { limit: 0, delay: 0 } };

export async function checkPost(env: Bindings, job: Payload, last: boolean) {
  if (job.destination) {
    await sendOne(env, { ...job, destination: job.destination });
    return true;
  }
  return probe(env, job, last, sendReady);
}

type WorkflowPayload = Payload | { deployment: Deployment } | VideoJob;

export class BlueskyWorkflow extends WorkflowEntrypoint<Bindings, WorkflowPayload> {
  async run(event: WorkflowEvent<WorkflowPayload>, step: WorkflowStep) {
    const payload = event.payload;
    if ("videoId" in payload) return runVideoJob(this.env, payload, step);
    if ("deployment" in payload) {
      // A retry can acquire a failed D1 claim, but cannot replay a committed event.
      await step.do(
        "check deployed pages",
        { retries: { limit: 3, delay: "2 seconds", backoff: "exponential" } },
        () => deploymentSucceeded(this.env, payload.deployment, sendReady),
      );
      return;
    }
    const interval = 30_000;
    const count = 30;
    if (payload.destination) {
      await step.do("retry destination", once, () => checkPost(this.env, payload, false));
      return;
    }
    try {
      const wait = await step.do("publication", async () =>
        publication(this.env.DB, payload.postId),
      );
      if (!wait || wait.status !== "waiting" || wait.attempt !== payload.attempt) return;
      const start = Date.parse(wait.started_at);
      if (wait.source) {
        if (
          payload.manual &&
          (await step.do("manual check", once, () =>
            probe(this.env, payload, false, sendReady, wait.source, true),
          ))
        )
          return;
        await step.sleepUntil("notification deadline", start + windowMs);
        await step.do("expire wait", () => failWait(this.env.DB, payload, timeoutMessage));
        return;
      }
      for (let i = 1; i <= count; i++) {
        // Leave one second of scheduler headroom for the final probe.
        await step.sleepUntil(`wait-${i}`, start + i * interval - (i === count ? 1000 : 0));
        const done = await step.do(`check-${i}`, once, async () => {
          return checkPost(this.env, payload, i === count);
        });
        if (done) break;
      }
    } catch {
      await step.do("record failure", () =>
        failWait(this.env.DB, payload, "Publication check interrupted."),
      );
    }
  }
}
