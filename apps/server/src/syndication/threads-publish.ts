import type { Bindings } from "../env";
import { assertSafeDeployWebhookUrl } from "../http-url";
import type { PostRecord } from "../posts/types";
import { DeliveryError, shorten, socialContent } from "./content";
import type { Delivery } from "./dispatch";
import { request, threadsSession, ThreadsRequestError } from "./threads";

interface Write {
  container_id: string | null;
  post_version: string | null;
  media_id: string | null;
}

function threadsText(post: PostRecord) {
  const { body, links } = socialContent(post);
  const suffix = links.join("\n");
  if (suffix.length > 500) throw new DeliveryError("The links exceed the Threads character limit.");
  if (!body || suffix.length >= 499) return suffix;
  const prefix = shorten(body, 498 - suffix.length);
  return `${prefix}\n${suffix}`;
}

function requireId(id: unknown) {
  if (typeof id !== "string" || !/^[1-9]\d*$/.test(id))
    throw new DeliveryError("Threads did not confirm an ID. Check Threads before retrying.");
  return id;
}

function photoFields(photo: PostRecord["photos"][number]) {
  try {
    return {
      image_url: assertSafeDeployWebhookUrl(photo.value).href,
      alt_text: photo.alt ?? "",
      media_type: "IMAGE",
    };
  } catch {
    throw new DeliveryError("Threads requires public HTTPS photo URLs.");
  }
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
    "SELECT container_id,post_version,media_id FROM threads_writes WHERE post_id=? AND account_id=?",
  )
    .bind(post.id, id)
    .first<Write>();
  if (!saved) throw new DeliveryError(changed);

  // Persist the single-use container before publishing. Reusing it after a lost
  // response returns the existing media ID rather than creating a second post.
  async function guard(container: string | null) {
    const result = await env.DB.prepare(`UPDATE threads_writes SET container_id=?, post_version=?
      WHERE post_id=? AND account_id=? AND EXISTS (
        SELECT 1 FROM posts p JOIN threads_accounts a ON a.site_id=p.site_id
        JOIN destination_deliveries d ON d.post_id=p.id AND d.destination='threads'
        WHERE p.id=threads_writes.post_id AND p.status='published' AND p.deleted_at IS NULL
        AND p.updated_at=? AND a.enabled=1 AND a.account_id=? AND a.revision=? AND a.expires_at>?
        AND d.status='sending' AND d.attempt=?)`)
      .bind(
        container,
        post.updatedAt,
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
    const photos = post.photos.slice(0, 4).map(photoFields);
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
      let container = saved.container_id;
      let eligibility = container ? await status(container) : null;
      if (!container || eligibility === "EXPIRED" || eligibility === "ERROR") {
        container = await prepare();
        eligibility = await status(container);
      } else if (saved.post_version !== post.updatedAt) {
        throw new DeliveryError(changed);
      }
      if (eligibility === "IN_PROGRESS") {
        await new Promise((resolve) => setTimeout(resolve, 30000));
        eligibility = await status(container);
      }
      if (eligibility !== "FINISHED" && eligibility !== "PUBLISHED")
        throw new DeliveryError(
          "Threads could not finish processing the post. Check the media and retry later.",
        );
      await guard(container);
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
