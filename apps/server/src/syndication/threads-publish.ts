import type { Bindings } from "../env";
import type { PostRecord } from "../posts/types";
import { DeliveryError } from "./content";
import { threadsPhotos, threadsText } from "./threads-content";
import type { Delivery } from "./dispatch";
import { request, threadsSession, ThreadsRequestError } from "./threads";

interface Write {
  processing_id: string | null;
  container_id: string | null;
  post_version: string | null;
  media_id: string | null;
}

function requireId(id: unknown) {
  if (typeof id !== "string" || !/^[1-9]\d*$/.test(id))
    throw new DeliveryError("Threads did not confirm an ID. Check Threads before retrying.");
  return id;
}

const changed = "The post or Threads account changed. Review both before retrying.";
const reconnect =
  "Threads access could not be verified. Reconnect in Edit Site and check publishing permission.";

export async function sendThreads(env: Bindings, post: PostRecord, state: Delivery) {
  const session = await threadsSession(env, post.siteId).catch(() => null);
  if (!session) throw new DeliveryError(reconnect);
  const { id, token, revision } = session;
  const headers = { Authorization: `Bearer ${token}` };
  const saved = await env.DB.prepare(
    "SELECT container_id,processing_id,post_version,media_id FROM threads_writes WHERE post_id=? AND account_id=?",
  )
    .bind(post.id, id)
    .first<Write>();
  if (!saved) throw new DeliveryError(changed);

  // Persist the single-use container before publishing. Reusing it after a lost
  // response returns the existing media ID rather than creating a second post.
  async function guard(
    container: string | null,
    version: string | null = post.updatedAt,
    processing: string | null = null,
  ) {
    const result =
      await env.DB.prepare(`UPDATE threads_writes SET container_id=?, post_version=?, processing_id=?
      WHERE post_id=? AND account_id=? AND EXISTS (
        SELECT 1 FROM posts p JOIN threads_accounts a ON a.site_id=p.site_id
        JOIN destination_deliveries d ON d.post_id=p.id AND d.destination='threads'
        WHERE p.id=threads_writes.post_id AND p.status='published' AND p.deleted_at IS NULL
        AND p.updated_at=? AND a.enabled=1 AND a.account_id=? AND a.revision=? AND a.expires_at>?
        AND d.status='sending' AND d.attempt=?)`)
        .bind(
          container,
          version,
          processing,
          post.id,
          id,
          post.updatedAt,
          id,
          revision,
          Date.now(),
          state.attempt,
        )
        .run();
    if (!result.meta.changes) throw new DeliveryError(changed);
  }

  async function create(fields: Record<string, string>) {
    await guard(null);
    const response = await request<{ id: string }>("create", `/v1.0/${id}/threads`, {
      method: "POST",
      headers,
      body: new URLSearchParams(fields),
    });
    return requireId(response.id);
  }

  async function prepare() {
    const text = threadsText(post);
    if (post.type !== "photo") return create({ media_type: "TEXT", text });
    const photos = await threadsPhotos(env, post);
    if (!photos.length) throw new DeliveryError("No photos available for Threads.");
    if (photos.length === 1) return create({ ...photos[0]!, text });
    const children = [];
    for (const photo of photos) children.push(await create({ ...photo, is_carousel_item: "true" }));
    return create({ media_type: "CAROUSEL", children: children.join(","), text });
  }

  async function status(container: string) {
    const result = await request<{ status: string }>("status", `/v1.0/${container}?fields=status`, {
      headers,
    });
    return result.status;
  }

  try {
    let media = saved.media_id;
    if (!media) {
      let container = saved.container_id ?? saved.processing_id;
      let version = saved.post_version;
      let eligibility = container ? await status(container) : null;
      // FINISHED can race a timed-out publish. Only replace a stale parent
      // when we know we have never attempted to publish it.
      if (
        !container ||
        eligibility === "EXPIRED" ||
        eligibility === "ERROR" ||
        (eligibility === "FINISHED" && !saved.container_id && version !== post.updatedAt)
      ) {
        container = await prepare();
        version = post.updatedAt;
        // Save only the parent, before the first fallible status lookup.
        await guard(null, version, container);
        eligibility = await status(container);
      }
      if (eligibility === "IN_PROGRESS") {
        await new Promise((resolve) => setTimeout(resolve, 30000));
        eligibility = await status(container);
      }
      if (eligibility !== "FINISHED" && eligibility !== "PUBLISHED")
        throw new DeliveryError(
          "Threads could not finish processing the post. Check the media and retry later.",
        );
      // A previously processing container may have finished during the wait.
      // Only PUBLISHED can recover an older version without sending stale content.
      if (eligibility !== "PUBLISHED" && version !== post.updatedAt)
        throw new DeliveryError(
          "The previous Threads publish is unconfirmed. Check Threads and retry later.",
        );
      await guard(container, version);
      const published = await request<{ id: string }>("publish", `/v1.0/${id}/threads_publish`, {
        method: "POST",
        headers,
        body: new URLSearchParams({ creation_id: container }),
      });
      media = requireId(published.id);
      await env.DB.prepare(
        "UPDATE threads_writes SET media_id=? WHERE post_id=? AND container_id=?",
      )
        .bind(media, post.id, container)
        .run();
    }
    const result = await request<{ id: string; permalink: string; owner: { id: string } }>(
      "permalink",
      `/v1.0/${media}?fields=id,owner,permalink`,
      { headers },
    );
    if (
      result.id !== media ||
      result.owner?.id !== id ||
      !/^https:\/\/(?:www\.)?threads\.(?:com|net)\/@[\w.]+\/post\/[\w-]+\/?$/.test(result.permalink)
    )
      throw new DeliveryError("Threads did not confirm the post link. Retry to check it again.");
    return result.permalink;
  } catch (error) {
    if (!(error instanceof ThreadsRequestError)) throw error;
    const { stage, status: http, code } = error;
    if (http === 401 || code === 190) throw new DeliveryError(reconnect);
    const detail = http ? ` (HTTP ${http}${code ? `, Meta ${code}` : ""})` : "";
    throw new DeliveryError(`Threads ${stage} failed${detail}. Check Threads before retrying.`);
  }
}
