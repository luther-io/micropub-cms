import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { Bindings } from "../env";
import { type Job, failWait, probe, publication, windowMs, timeoutMessage } from "./publication";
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

export class BlueskyWorkflow extends WorkflowEntrypoint<Bindings, Payload> {
  async run(event: WorkflowEvent<Payload>, step: WorkflowStep) {
    const interval = 30_000;
    const count = 30;
    if (event.payload.destination) {
      await step.do("retry destination", once, () => checkPost(this.env, event.payload, false));
      return;
    }
    try {
      const wait = await step.do("publication", async () =>
        publication(this.env.DB, event.payload.postId),
      );
      if (!wait || wait.status !== "waiting" || wait.attempt !== event.payload.attempt) return;
      const start = Date.parse(wait.started_at);
      if (wait.source) {
        if (
          event.payload.manual &&
          (await step.do("manual check", once, () =>
            probe(this.env, event.payload, false, sendReady, wait.source, true),
          ))
        )
          return;
        await step.sleepUntil("notification deadline", start + windowMs);
        await step.do("expire wait", () => failWait(this.env.DB, event.payload, timeoutMessage));
        return;
      }
      for (let i = 1; i <= count; i++) {
        // Leave one second of scheduler headroom for the final probe.
        await step.sleepUntil(`wait-${i}`, start + i * interval - (i === count ? 1000 : 0));
        const done = await step.do(`check-${i}`, once, async () => {
          return checkPost(this.env, event.payload, i === count);
        });
        if (done) break;
      }
    } catch {
      await step.do("record failure", () =>
        failWait(this.env.DB, event.payload, "Publication check interrupted."),
      );
    }
  }
}
