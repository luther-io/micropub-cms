import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { AppEnv } from "../context";
import { sha256Hex, timingSafeEqual } from "../crypto";
import { windowMs } from "../syndication/publication";

const success = z.object({
  alert_type: z.literal("pages_event_alert"),
  account_id: z.string().regex(/^[0-9a-f]{32}$/),
  data: z.object({
    alert_name: z.literal("pages_event_alert"),
    project_id: z.uuid(),
    deployment_id: z.uuid(),
    environment: z.literal("ENVIRONMENT_PRODUCTION"),
    event: z.literal("EVENT_DEPLOYMENT_SUCCESS"),
    timestamp: z.iso.datetime(),
  }),
});

function authorized(config: string | undefined, site: string, header: string | undefined) {
  if (!config || !header) return false;
  try {
    const secrets = z.record(z.string(), z.string().min(32)).parse(JSON.parse(config));
    const values = Object.values(secrets);
    return (
      Object.hasOwn(secrets, site) &&
      new Set(values).size === values.length &&
      timingSafeEqual(secrets[site]!, header)
    );
  } catch {
    return false;
  }
}

export const pagesRoute = new Hono<AppEnv>().post(
  "/hooks/pages/:site",
  async (c, next) => {
    if (
      !authorized(c.env.PAGES_WEBHOOK_SECRETS, c.req.param("site"), c.req.header("cf-webhook-auth"))
    )
      return c.body(null, 403);
    await next();
  },
  bodyLimit({ maxSize: 64 * 1024 }),
  async (c) => {
    // Destination validation and policy tests also expect a successful response.
    const parsed = success.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.body(null, 200);
    const { account_id, data } = parsed.data;
    const startedAt = Date.parse(data.timestamp);
    const now = Date.now();
    if (startedAt > now || startedAt < now - windowMs) return c.body(null, 200);
    const source = await c.env.DB.prepare(`SELECT s.source FROM publication_sources s
      WHERE s.site_id=? AND s.source=? AND EXISTS(SELECT 1 FROM publication_waits w
        WHERE w.source=s.source AND w.status='waiting' AND w.started_at<=?)`)
      .bind(
        c.req.param("site"),
        `pages:${account_id}:${data.project_id}`,
        new Date(startedAt).toISOString(),
      )
      .first<string>("source");
    if (!source) return c.body(null, 200);
    // Keep permalink checks and social writes out of the webhook request lifetime.
    const id = `pages-${await sha256Hex(`${source}:${data.deployment_id}`)}`;
    const result = await c.env.BLUESKY.createBatch({
      instances: [{ id, params: { deployment: { source, id: data.deployment_id, startedAt } } }],
    });
    // Workflow error 10405 means the same deployment was already accepted.
    if (result.errors.some((error) => error.code !== 10405)) return c.body(null, 503);
    return c.body(null, 200);
  },
);
