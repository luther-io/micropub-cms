import type { Bindings } from "../env";
import type { PostRecord } from "../posts/types";
import { reachable } from "../publication/publication";
import { deliver } from "./delivery";

type State = "waiting" | "sending" | "published" | "failed" | "uncertain" | "preview" | "cancelled";
interface Row {
  post_id: string;
  dry_run: number;
  active: number;
  website: "waiting" | "ready" | "failed" | "skipped";
  network: string;
  status: State;
  error: string | null;
  url: string | null;
  updated_at: string;
  retry_id: string | null;
}
export interface Results {
  dryRun: boolean;
  website: Row["website"];
  networks: {
    network: string;
    status: State;
    error: string | null;
    url: string | null;
    retryId: string | null;
  }[];
}

export async function results(db: D1Database, ids: string[], allowRetry = true) {
  const posts = new Map<string, Results>();
  if (!ids.length) return posts;
  const rows = await db
    .prepare(`SELECT r.*, f.dry_run,w.status AS website,x.post_id IS NOT NULL AS active
    FROM ferryman_results r JOIN ferryman_publications f USING(post_id)
    JOIN publication_waits w USING(post_id) LEFT JOIN ferryman_active x USING(post_id)
    WHERE r.post_id IN (SELECT value FROM json_each(?)) ORDER BY r.network`)
    .bind(JSON.stringify(ids))
    .all<Row>();
  for (const row of rows.results) {
    let item = posts.get(row.post_id);
    if (!item) {
      item = {
        dryRun: row.dry_run !== 0,
        website: !row.active && row.website !== "ready" ? "skipped" : row.website,
        networks: [],
      };
      posts.set(row.post_id, item);
    }
    let status = row.status;
    if (status === "waiting" && !row.active) status = "cancelled";
    if (status === "sending" && Date.now() - Date.parse(row.updated_at) > 60000)
      status = "uncertain";
    item.networks.push({
      network: row.network,
      status,
      url: row.url,
      error:
        status === "uncertain" ? "Check the network. Delivery could not be confirmed." : row.error,
      retryId:
        allowRetry && row.active && status === "failed" && row.website === "ready"
          ? row.retry_id
          : null,
    });
  }
  return posts;
}

export function indicator(item: Results) {
  if (item.website === "waiting") return "Waiting for website";
  if (item.website === "failed") return "Website check failed";
  if (item.networks.every((n) => n.status === "cancelled")) return "Sharing cancelled";
  if (item.networks.some((n) => n.status === "uncertain")) return "Check delivery";
  const count = item.networks.filter(
    (n) => n.status === (item.dryRun ? "preview" : "published"),
  ).length;
  return `${count}/${item.networks.length} ${item.dryRun ? "previewed" : "shared"}`;
}

export async function retryFailure(env: Bindings, post: PostRecord, id: string) {
  if (
    !/^[a-f0-9]{32}$/.test(id) ||
    post.status !== "published" ||
    post.visibility !== "public" ||
    post.deletedAt
  )
    return false;
  const failure =
    await env.DB.prepare(`SELECT network,attempt FROM ferryman_results JOIN ferryman_active USING(post_id)
    WHERE post_id=? AND retry_id=? AND status='failed'`)
      .bind(post.id, id)
      .first<{ network: string; attempt: number }>();
  if (!failure || (await reachable(post.canonicalUrl, post).catch(() => false)) !== true)
    return false;
  return deliver(env, post, failure);
}
