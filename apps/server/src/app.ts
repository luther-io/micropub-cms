import { Hono } from "hono";
import { createGitHubOAuthClient, type GitHubOAuthClient } from "./auth/github";
import { createIndieAuthRoutes } from "./auth/indieauth";
import { createD1Repositories, type AppEnv, type AppRepositories } from "./context";
import type { DeployHookNotifier } from "./deploy/deploy-hook";
import { parseConfig, type Bindings } from "./env";
import { createAdminRoutes } from "./routes/admin";
import type { ImageProcessor } from "./media/image-processor";
import type { MediaStore } from "./media/media-store";
import { faviconRoute } from "./routes/favicon";
import { healthRoute } from "./routes/health";
import { createMediaRoutes } from "./routes/media";
import { createMicropubRoutes } from "./routes/micropub";
import { openapiRoute } from "./routes/openapi";
import { pagesRoute } from "./routes/pages";
import { syndicationRoute } from "./routes/syndication";

export interface AppDeps {
  githubClient?: GitHubOAuthClient;
  createRepos?: (db: D1Database) => Partial<AppRepositories>;
  createMediaStore?: (bucket: R2Bucket) => MediaStore;
  createOriginalsStore?: (bucket: R2Bucket) => MediaStore;
  createImageProcessor?: (images: ImagesBinding) => ImageProcessor;
  deployHook?: DeployHookNotifier;
}

export function createApp(deps: AppDeps = {}): Hono<{ Bindings: Bindings }> {
  const app = new Hono<AppEnv>();
  const githubClient = deps.githubClient ?? createGitHubOAuthClient();

  app.use("*", async (c, next) => {
    c.set("repos", createD1Repositories(c.env.DB, deps.createRepos?.(c.env.DB)));
    if (deps.createMediaStore) {
      c.set("mediaStore", deps.createMediaStore(c.env.MEDIA));
    }
    if (deps.createOriginalsStore) {
      c.set("originalsStore", deps.createOriginalsStore(c.env.MEDIA_ORIGINALS));
    }
    if (deps.createImageProcessor) {
      c.set("imageProcessor", deps.createImageProcessor(c.env.IMAGES));
    }
    if (deps.deployHook) {
      c.set("deployHook", deps.deployHook);
    }
    if (c.req.path !== "/health") {
      c.set("config", parseConfig(c.env));
    }
    await next();
  });

  app.route("/", healthRoute);
  app.route("/", faviconRoute);
  app.route("/", openapiRoute);
  app.route("/", pagesRoute);
  app.route("/", createIndieAuthRoutes());
  app.route("/", createAdminRoutes({ githubClient }));
  app.route("/", createMicropubRoutes());
  app.route("/", syndicationRoute);
  app.route("/", createMediaRoutes());

  return app as unknown as Hono<{ Bindings: Bindings }>;
}
