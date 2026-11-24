import type { Bindings } from "./env";
import { createApp } from "./app";

export default {
  fetch(request: Request, env: Bindings, ctx: ExecutionContext): Response | Promise<Response> {
    return createApp().fetch(request, env, ctx);
  },
};
