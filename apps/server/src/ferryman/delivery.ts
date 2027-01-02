import type { Bindings } from "../env";
import { parsePublicHttpUrl } from "../http-url";
import type { PostRecord } from "../posts/types";
import { boundedJson, discover, savedKey } from "./account";
import { compose } from "./content";

type Outcome = {
  status: "failed" | "uncertain" | "published" | "preview";
  error?: string;
  url?: string;
};
const uncertain: Outcome = {
  status: "uncertain",
  error: "Check this network before posting again. Delivery could not be confirmed.",
};
const rejected: Record<number, string> = {
  400: "Ferryman rejected the content or media.",
  401: "Check the Ferryman API key.",
  403: "Check Ferryman account permissions.",
  429: "Ferryman rate limit reached. Try again later.",
};
type PublishResponse = {
  posted?: boolean;
  preview?: boolean;
  results?: { platform: string; success: boolean; status?: string; url?: string }[];
};

async function submit(
  key: string,
  networks: string[],
  dryRun: boolean,
  content: Awaited<ReturnType<typeof compose>>,
) {
  const response = await fetch("https://ferryman.io/api/v1/posts", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...content, platforms: networks, dryRun }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    const reason = rejected[response.status];
    return networks.map((): Outcome => (reason ? { status: "failed", error: reason } : uncertain));
  }
  const data = (await boundedJson(response)) as PublishResponse;
  return networks.map((network): Outcome => {
    if (dryRun)
      return response.status === 200 && data.preview === true && data.posted !== true
        ? { status: "preview" }
        : uncertain;
    if (
      response.status !== 201 ||
      data.posted !== true ||
      data.preview ||
      !Array.isArray(data.results)
    )
      return uncertain;
    const matches = data.results.filter((r) => r?.platform === network);
    const result = matches[0];
    if (matches.length !== 1 || !result) return uncertain;
    if (result.success === false && !result.url && !result.status)
      return {
        status: "failed",
        error: "Ferryman reported a failure for this network. Check its connection.",
      };
    if (result.success !== true || (result.status && result.status !== "published"))
      return uncertain;
    const url =
      typeof result.url === "string" && !result.url.includes(key)
        ? parsePublicHttpUrl(result.url)
        : null;
    return { status: "published", url: url?.protocol === "https:" ? url.href : undefined };
  });
}

export async function sharing(db: D1Database, id: string) {
  return db
    .prepare(`SELECT f.dry_run, f.account_revision, s.user_id, a.destinations,
    x.post_id IS NOT NULL AS active FROM ferryman_publications f
    JOIN posts p ON p.id=f.post_id JOIN sites s ON s.id=p.site_id
    LEFT JOIN ferryman_accounts a ON a.user_id=s.user_id
    LEFT JOIN ferryman_active x ON x.post_id=f.post_id WHERE f.post_id=?`)
    .bind(id)
    .first<{
      dry_run: number;
      account_revision: string;
      user_id: string;
      destinations: string | null;
      active: number;
    }>();
}

export async function deliver(
  env: Bindings,
  post: PostRecord,
  retry?: { network: string; attempt: number },
) {
  const db = env.DB;
  const config = await sharing(db, post.id);
  if (!config?.active) return false;
  const key = await savedKey(env, config.user_id, config.account_revision).catch(() => null);
  const found = key ? await discover(key).catch(() => null) : null;
  const content = await compose(post).catch(() => null);
  const changed =
    found &&
    (config.destinations === null ? !config.dry_run : found.destinations !== config.destinations);
  // Commit the claim before the request. A lost response must never cause a replay.
  const claim = await db
    .prepare(`UPDATE ferryman_results SET status='sending',attempt=attempt+1,
    updated_at=?,error=NULL WHERE post_id=? AND status=? AND attempt=? AND (? IS NULL OR network=?)
    AND EXISTS(SELECT 1 FROM ferryman_active x JOIN publication_waits w USING(post_id)
      JOIN posts p ON p.id=x.post_id WHERE x.post_id=? AND w.status='ready' AND p.updated_at=?)
    RETURNING network,attempt`)
    .bind(
      new Date().toISOString(),
      post.id,
      retry ? "failed" : "waiting",
      retry?.attempt ?? 0,
      retry?.network ?? null,
      retry?.network ?? null,
      post.id,
      post.updatedAt,
    )
    .all<{ network: string; attempt: number }>();
  if (!claim.results.length) return false;
  const networks = claim.results.map((r) => r.network);
  let outcomes: Outcome[];
  if (changed || !found || !key || !content || networks.some((n) => !found.networks.includes(n))) {
    const error = changed
      ? "Connections changed. Refresh networks before publishing new posts."
      : !content
        ? "Check the public media or target URL."
        : "Could not verify Ferryman connections.";
    outcomes = networks.map(() => ({ status: "failed", error }));
    if (changed)
      await db
        .prepare("UPDATE ferryman_publications SET cancelled=1 WHERE post_id=?")
        .bind(post.id)
        .run();
  } else {
    outcomes = await submit(key, networks, config.dry_run !== 0, content).catch(() =>
      networks.map(() => uncertain),
    );
  }
  await db.batch(
    claim.results.map(({ network, attempt }, index) => {
      const result = outcomes[index] ?? uncertain;
      return db
        .prepare(`UPDATE ferryman_results SET status=?,url=?,error=?,updated_at=?
      WHERE post_id=? AND network=? AND attempt=? AND status='sending'`)
        .bind(
          result.status,
          result.url ?? null,
          result.error ?? null,
          new Date().toISOString(),
          post.id,
          network,
          attempt,
        );
    }),
  );
  return true;
}
