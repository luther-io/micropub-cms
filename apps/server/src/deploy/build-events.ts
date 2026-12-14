import { z } from "zod";
import type { Bindings } from "../env";
import { sendReady } from "../syndication/dispatch";
import { deploymentSucceeded, windowMs } from "../syndication/publication";

const tag = z.string().regex(/^[a-f0-9]{32}$/);
const success = z.object({
  type: z.literal("cf.workersBuilds.worker.build.succeeded"),
  source: z.object({
    type: z.literal("workersBuilds.worker"),
    workerName: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  }),
  metadata: z.object({
    accountId: tag,
    eventSubscriptionId: tag,
    eventSchemaVersion: z.literal(1),
    eventTimestamp: z.iso.datetime(),
  }),
  payload: z.object({
    buildUuid: z.uuid(),
    status: z.literal("stopped"),
    buildOutcome: z.literal("success"),
    createdAt: z.iso.datetime(),
    stoppedAt: z.iso.datetime(),
    buildTriggerMetadata: z.object({ branch: z.string().min(1).max(255) }),
  }),
});

const deployments = z.object({
  deployments: z.array(
    z.object({
      versions: z.array(z.object({ version_id: z.uuid(), percentage: z.number() })),
    }),
  ),
});
const versions = z.object({
  builds: z.record(
    z.string(),
    z.object({
      build_uuid: z.uuid(),
      status: z.literal("stopped"),
      build_outcome: z.literal("success"),
      created_on: z.iso.datetime(),
      stopped_on: z.iso.datetime(),
      build_trigger_metadata: z.object({ branch: z.string() }),
    }),
  ),
});

async function readCloudflare(token: string, path: string) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Deployment lookup failed");
  }
  const body = await response.json<{ success?: boolean; result?: unknown }>();
  return body?.success === true ? body.result : null;
}

async function checkBuild(env: Bindings, token: string, event: z.infer<typeof success>) {
  const { metadata, payload } = event;
  const startedAt = Date.parse(payload.createdAt);
  const stoppedAt = Date.parse(payload.stoppedAt);
  const emitted = Date.parse(metadata.eventTimestamp);
  const now = Date.now();
  if (startedAt < now - windowMs || startedAt > stoppedAt || stoppedAt > emitted || emitted > now)
    return;

  const source = [
    "workers",
    metadata.accountId,
    event.source.workerName,
    metadata.eventSubscriptionId,
    payload.buildTriggerMetadata.branch,
  ].join(":");
  const id = payload.buildUuid;
  const mapped = await env.DB.prepare(`SELECT source FROM publication_sources WHERE source=?
    AND EXISTS(SELECT 1 FROM publication_waits WHERE source=? AND status='waiting' AND started_at<=?)
    AND NOT EXISTS(SELECT 1 FROM publication_events WHERE source=? AND event_id=?)`)
    .bind(source, source, new Date(startedAt).toISOString(), source, id)
    .first<string>("source");
  if (!mapped) return;

  // Build success also fires for previews and builds with no deployment.
  const [, account, worker] = mapped.split(":");
  const active = deployments.safeParse(
    await readCloudflare(token, `${account}/workers/scripts/${worker}/deployments?per_page=1`),
  );
  const traffic = active.data?.deployments[0]?.versions;
  if (traffic?.length !== 1 || traffic[0]?.percentage !== 100) return;
  const version = traffic[0].version_id;
  const lookup = versions.safeParse(
    await readCloudflare(token, `${account}/builds/builds?version_ids=${version}`),
  );
  const build = lookup.data?.builds[version];
  if (
    !build ||
    build.build_uuid !== id ||
    Date.parse(build.created_on) !== startedAt ||
    Date.parse(build.stopped_on) !== stoppedAt ||
    build.build_trigger_metadata.branch !== payload.buildTriggerMetadata.branch
  )
    return;
  await deploymentSucceeded(env, { source: mapped, id, startedAt }, sendReady);
}

export async function consumeBuilds(
  batch: Pick<MessageBatch, "queue" | "messages">,
  env: Bindings,
) {
  const token = env.DEPLOYMENT_READ_TOKEN;
  if (!token || !env.BUILDS_QUEUE || batch.queue !== env.BUILDS_QUEUE) return;
  // Share identical lookups within this batch without blocking unrelated Sites.
  const checks = new Map<string, Promise<void>>();
  await Promise.all(
    batch.messages.map(async (message) => {
      const parsed = success.safeParse(message.body);
      if (!parsed.success) return;
      const key = JSON.stringify(parsed.data);
      const check = checks.get(key) ?? checkBuild(env, token, parsed.data);
      checks.set(key, check);
      try {
        await check;
      } catch {
        // Only transport/verification failures are retried. D1 owns the send claim.
        message.retry({ delaySeconds: 15 });
      }
    }),
  );
}
