import { Hono } from "hono";
import type { Bindings } from "./env";
import { healthRoute } from "./routes/health";

export interface AppDeps {
  // Reserved for injecting test doubles (e.g. GitHubOAuthClient) in downstream slices.
}

export function createApp(_deps: AppDeps = {}): Hono<{ Bindings: Bindings }> {
  const app = new Hono<{ Bindings: Bindings }>();

  app.route("/", healthRoute);

  return app;
}
