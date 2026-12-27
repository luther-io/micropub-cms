import type { Bindings } from "./env";
import { createApp } from "./app";
import { consumeBuilds } from "./deploy/build-events";
import { expireConversions } from "./media/video";
import { expireDeliveries } from "./syndication/dispatch";
import { renewThreadsTokens } from "./syndication/threads";
export { BlueskyWorkflow } from "./syndication/workflow";
export { VideoContainer } from "./media/video-converter";

export default {
  queue: consumeBuilds,
  async scheduled(controller: ScheduledController, env: Bindings) {
    // Renewal gets one tick a day, so a cleanup failure must not skip it.
    try {
      await Promise.all([expireDeliveries(env.DB), expireConversions(env.DB)]);
    } finally {
      await renewThreadsTokens(env, controller.scheduledTime);
    }
  },
  fetch(request: Request, env: Bindings, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp().fetch(request, env, ctx);
  },
};
