import { Hono } from "hono";
import { requireBearerToken } from "./auth/bearer";
import { createGitHubOAuthClient, type GitHubOAuthClient } from "./auth/github";
import { createIndieAuthRoutes } from "./auth/indieauth";
import { createD1Repositories, type AppEnv, type AppRepositories } from "./context";
import { parseConfig, type Bindings } from "./env";
import { createAdminRoutes } from "./routes/admin";
import { healthRoute } from "./routes/health";
import { createMicropubRoutes } from "./routes/micropub";
import { openapiRoute } from "./routes/openapi";

export interface AppDeps {
  githubClient?: GitHubOAuthClient;
  createRepos?: (db: D1Database) => Partial<AppRepositories>;
}

export function createApp(deps: AppDeps = {}): Hono<{ Bindings: Bindings }> {
  const app = new Hono<AppEnv>();
  const githubClient = deps.githubClient ?? createGitHubOAuthClient();

  app.use("*", async (c, next) => {
    c.set("repos", createD1Repositories(c.env.DB, deps.createRepos?.(c.env.DB)));
    if (c.req.path !== "/health") {
      c.set("config", parseConfig(c.env));
    }
    await next();
  });

  app.route("/", healthRoute);
  app.route("/", openapiRoute);
  app.route("/", createIndieAuthRoutes());
  app.route("/", createAdminRoutes({ githubClient }));
  app.route("/", createMicropubRoutes());

  // Protected Media endpoints (full handlers added in Issue #9).
  app.get("/media", requireBearerToken(["media", "read", "create"], "any"), (c) =>
    c.json({ error: "not_implemented" }, 501),
  );
  app.post("/media", requireBearerToken(["media", "create"], "any"), (c) =>
    c.json({ error: "not_implemented" }, 501),
  );

  return app as unknown as Hono<{ Bindings: Bindings }>;
}
