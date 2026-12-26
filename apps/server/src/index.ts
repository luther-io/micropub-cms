import type { Bindings } from "./env";
import { createApp } from "./app";
import { consumeBuilds } from "./deploy/build-events";
import { expireDeliveries } from "./syndication/dispatch";
import { renewThreadsTokens } from "./syndication/threads";
export { BlueskyWorkflow } from "./syndication/workflow";

export default {
  queue: consumeBuilds,
  async scheduled(controller: ScheduledController, env: Bindings) {
    await expireDeliveries(env.DB);
    await renewThreadsTokens(env, controller.scheduledTime);
  },
  fetch(request: Request, env: Bindings, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp().fetch(request, env, ctx);
  },
};
