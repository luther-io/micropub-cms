import type { Bindings } from "./env";
import { createApp } from "./app";
import { consumeBuilds } from "./deploy/build-events";
import { expireConversions } from "./media/video";
import { expireWaits } from "./publication/publication";
export { BlueskyWorkflow } from "./publication/workflow";
export { VideoContainer } from "./media/video-converter";

export default {
  queue: consumeBuilds,
  async scheduled(_controller: ScheduledController, env: Bindings) {
    await Promise.all([expireWaits(env.DB, Date.now()), expireConversions(env.DB)]);
  },
  fetch(request: Request, env: Bindings, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp().fetch(request, env, ctx);
  },
};
