import type { Bindings } from "./env";
import { createApp } from "./app";
import { consumeBuilds } from "./deploy/build-events";
import { expireDeliveries } from "./syndication/dispatch";
export { BlueskyWorkflow } from "./syndication/workflow";

export default {
  queue: consumeBuilds,
  async scheduled(_controller: ScheduledController, env: Bindings) {
    await expireDeliveries(env.DB);
  },
  fetch(request: Request, env: Bindings, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp().fetch(request, env, ctx);
  },
};
