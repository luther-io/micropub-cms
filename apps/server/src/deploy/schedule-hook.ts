import type { Context } from "hono";
import { getDeployHookNotifier, type AppEnv } from "../context";
import type { SiteRecord } from "../sites/site-repo";
import type { DeployHookEvent } from "./deploy-hook";

/** Calls the Site's Deploy Hook, if it has one, without delaying the response. */
export function scheduleDeployHook(
  c: Context<AppEnv>,
  site: SiteRecord,
  event: DeployHookEvent,
  postUrl?: string,
): void {
  const deployWebhookUrl = site.deployWebhookUrl;
  if (!deployWebhookUrl) return;

  const notifier = getDeployHookNotifier(c);
  const task = Promise.resolve()
    .then(() =>
      notifier.notify({
        siteId: site.id,
        siteUrl: site.siteUrl,
        deployWebhookUrl,
        event,
        postUrl,
      }),
    )
    .catch((error: unknown) => {
      console.warn("Deploy hook notifier rejected", {
        siteId: site.id,
        event,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    });

  try {
    c.executionCtx.waitUntil(task);
  } catch {
    void task;
  }
}
