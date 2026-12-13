import type { Bindings } from "./env";
import { createApp } from "./app";
import { expireDeliveries } from "./syndication/dispatch";
export { BlueskyWorkflow } from "./syndication/workflow";

export default {
  async scheduled(_controller: ScheduledController, env: Bindings) {
    await expireDeliveries(env.DB);
  },
  fetch(request: Request, env: Bindings, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp().fetch(request, env, ctx);
  },
};
