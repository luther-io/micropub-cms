import type { Bindings } from "../env";
import type { PostRecord } from "../posts/types";
import { DeliveryError } from "./content";
import { limitText, threadsPhotos, threadsText } from "./threads-content";
import type { Delivery } from "./dispatch";
import { request, threadsSession, ThreadsRequestError } from "./threads";
import { keepSending, sharedVideo } from "./video";

interface Write {
  story_eligible: number;
  story_status: Delivery["story_status"];
  processing_id: string | null;
  container_id: string | null;
  post_version: string | null;
  media_id: string | null;
}

function rejectedPublish({ stage, status, code, transient }: ThreadsRequestError) {
  if (stage !== "publish" || transient) return false;
  if (status === 401 || status === 403) return true;
  // Graph parameter, session and permission errors. Unknown failures may have committed.
  return (
    status === 400 &&
    code !== undefined &&
    ([3, 10, 100, 102, 190].includes(code) || (code >= 200 && code < 300))
  );
}

function requireId(id: unknown) {
  if (typeof id !== "string" || !/^[1-9]\d*$/.test(id))
    throw new DeliveryError("Threads did not confirm an ID. Check Threads before retrying.");
  return id;
}

const changed = "The post or Threads account changed. Review both before retrying.";
const reconnect = (detail = "") =>
  `Threads access could not be verified${detail}. Reconnect in Edit Site and check publishing permission.`;

// Only Meta's numeric codes are safe to store and log, never its message or body.
function errorDetail({ status, code, subcode, timeoutMs }: ThreadsRequestError) {
  if (!status)
    return timeoutMs ? ` (no response after ${timeoutMs / 1000} seconds)` : " (connection failed)";
  const meta = code === undefined ? "" : `, Meta ${code}${subcode ? `/${subcode}` : ""}`;
  return ` (HTTP ${status}${meta})`;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const invalidChildren = 4279004;
// Meta creates the Instagram Story before it answers, which takes longer than 10 seconds.
const publishTimeoutMs = 60_000;
const videoLimits = { seconds: 5 * 60, bytes: 1_000_000_000 };

function storyOutcome(result: unknown, seconds: number, repeated: boolean) {
  const took = `after ${seconds} seconds`;
  if (result === "SUCCESS")
    return { status: "shared", detail: `Meta confirmed the Story ${took}.` };
  if (result === "FAILED")
    return { status: "failed", detail: `Meta reported that the Story failed ${took}.` };
  if (typeof result === "string" && /^[A-Z_]{1,30}$/.test(result))
    return { status: "unconfirmed", detail: `Meta returned Story status ${result} ${took}.` };
  return {
    status: "unconfirmed",
    detail: repeated
      ? "Meta returned no Story result when an earlier publish was checked again. Check Instagram."
      : `Meta published to Threads ${took} but returned no Story result. Check Instagram.`,
  };
}

export async function sendThreads(env: Bindings, post: PostRecord, state: Delivery) {
  const session = await threadsSession(env, post.siteId).catch((error) => {
    if (!(error instanceof ThreadsRequestError)) return null;
    const detail = errorDetail(error);
    if (error.status === 401 || error.status === 403 || error.code === 190)
      throw new DeliveryError(reconnect(detail));
    throw new DeliveryError(`Threads ${error.stage} failed${detail}. Retry later.`);
  });
  if (!session) throw new DeliveryError(reconnect());
  const { id, token, revision } = session;
  const headers = { Authorization: `Bearer ${token}` };
  const saved = await env.DB.prepare(
    "SELECT container_id,processing_id,post_version,media_id,story_status,story_eligible FROM threads_writes WHERE post_id=? AND account_id=?",
  )
    .bind(post.id, id)
    .first<Write>();
  if (!saved) throw new DeliveryError(changed);
  const requestedStory = saved.story_status !== null;
  const shareStory = post.type === "photo" && session.stories && saved.story_eligible === 1;

  // Persist the single-use container before publishing. Reusing it after a lost
  // response returns the existing media ID rather than creating a second post.
  async function guard(
    container: string | null,
    version: string | null = post.updatedAt,
    processing: string | null = null,
    story: Write["story_status"] = shareStory ? "pending" : null,
  ) {
    const result =
      await env.DB.prepare(`UPDATE threads_writes SET container_id=?, post_version=?, processing_id=?, story_status=?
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
          story,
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

  async function create(
    fields: Record<string, string>,
    stage: "create" | "photo" | "carousel" = "create",
  ) {
    await guard(null);
    const response = await request<{ id: string }>(stage, `/v1.0/${id}/threads`, {
      method: "POST",
      headers,
      body: new URLSearchParams(fields),
    });
    return requireId(response.id);
  }

  async function prepare() {
    const text = threadsText(post);
    const video = await sharedVideo(env, post, videoLimits);
    if (video) {
      const alt = limitText(video.alt, 1000, false);
      return create({
        media_type: "VIDEO",
        video_url: video.url,
        text,
        ...(alt ? { alt_text: alt } : {}),
      });
    }
    if (post.type !== "photo") return create({ media_type: "TEXT", text });
    const photos = await threadsPhotos(env, post);
    if (!photos.length) throw new DeliveryError("No photos available for Threads.");
    const story: Record<string, string> = shareStory ? { crossreshare_to_ig: "true" } : {};
    if (photos.length === 1) return create({ ...photos[0]!, text, ...story });
    const children: string[] = [];
    for (const photo of photos)
      children.push(await create({ ...photo, is_carousel_item: "true" }, "photo"));
    await photosReady(children);
    const carousel = { media_type: "CAROUSEL", children: children.join(","), text, ...story };
    return create(carousel, "carousel").catch(async (error) => {
      // Meta can lag behind FINISHED. An unpublished container is safe to recreate.
      if (!(error instanceof ThreadsRequestError) || error.subcode !== invalidChildren) throw error;
      await wait(10000);
      return create(carousel, "carousel");
    });
  }

  // Meta rejects a carousel whose photos are still processing.
  async function photosReady(children: string[]) {
    let pending = children;
    for (let check = 1; ; check++) {
      const states = await Promise.all(
        pending.map((child) => status(child).catch(stillProcessing)),
      );
      const rejected = states.findIndex((result) => result === "ERROR" || result === "EXPIRED");
      if (rejected >= 0)
        throw new DeliveryError(
          `Threads could not process photo ${children.indexOf(pending[rejected]!) + 1} (${states[rejected]}). Check the photo before retrying.`,
        );
      pending = pending.filter((_, index) => states[index] !== "FINISHED");
      if (!pending.length) return;
      if (check === 10)
        throw new DeliveryError(
          `Threads was still processing ${pending.length} of ${children.length} photos. Retry later.`,
        );
      await wait(5000);
    }
  }

  // A failed lookup says nothing about the media, so check it again.
  function stillProcessing(error: unknown) {
    if (
      error instanceof ThreadsRequestError &&
      (!error.status || error.status >= 500 || error.status === 429 || error.transient)
    )
      return "IN_PROGRESS";
    throw error;
  }

  async function status(container: string) {
    const result = await request<{ status: string }>("status", `/v1.0/${container}?fields=status`, {
      headers,
    });
    return result.status;
  }

  let firstSubmission: string | undefined;
  try {
    let media = saved.media_id;
    if (!media) {
      let container = saved.container_id ?? saved.processing_id;
      let version = saved.post_version;
      let containerStory = requestedStory;
      let eligibility = container ? await status(container) : null;
      // FINISHED can race a timed-out publish. Only replace a stale parent
      // when it was never submitted or Meta definitively rejected it.
      if (
        !container ||
        eligibility === "EXPIRED" ||
        eligibility === "ERROR" ||
        ((eligibility === "FINISHED" || eligibility === "IN_PROGRESS") &&
          !saved.container_id &&
          (version !== post.updatedAt || containerStory !== shareStory))
      ) {
        container = await prepare();
        version = post.updatedAt;
        containerStory = shareStory;
        // Save only the parent, before the first fallible status lookup.
        await guard(null, version, container);
        eligibility = await status(container);
      }
      if (eligibility === "IN_PROGRESS") {
        await wait(30000);
        eligibility = await status(container);
        // Videos can take minutes.
        for (let check = 0; post.type === "video" && check < 21; check++) {
          if (eligibility !== "IN_PROGRESS") break;
          await keepSending(env.DB, post.id, "threads", state.attempt);
          await wait(10000);
          eligibility = await status(container).catch(stillProcessing);
        }
      }
      if (eligibility !== "FINISHED" && eligibility !== "PUBLISHED")
        throw new DeliveryError(
          `Threads could not finish processing the post${/^[A-Z_]{1,30}$/.test(eligibility ?? "") ? ` (${eligibility})` : ""}. Check the media and retry later.`,
        );
      // A previously processing container may have finished during the wait.
      // Only PUBLISHED can recover an older version without sending stale content.
      if (
        eligibility !== "PUBLISHED" &&
        (version !== post.updatedAt || containerStory !== shareStory)
      )
        throw new DeliveryError(
          "The previous Threads publish is unconfirmed. Check Threads and retry later.",
        );
      // Preparing media can use most of the five minutes.
      await keepSending(env.DB, post.id, "threads", state.attempt);
      await guard(container, version, null, containerStory ? "unconfirmed" : null);
      if (eligibility === "FINISHED" && container !== saved.container_id)
        firstSubmission = container;
      const started = Date.now();
      const seconds = () => Math.round((Date.now() - started) / 1000);
      const log = { postId: post.id, attempt: state.attempt, container, story: containerStory };
      const published = await request<{ id: string; crossreshare_to_ig_status?: string }>(
        "publish",
        `/v1.0/${id}/threads_publish`,
        {
          method: "POST",
          headers,
          body: new URLSearchParams({ creation_id: container }),
        },
        publishTimeoutMs,
      ).catch(async (error) => {
        if (error instanceof ThreadsRequestError && containerStory) {
          const detail = `Threads publish failed${errorDetail(error)}, so the Story result is unknown.`;
          console.error("Threads publish failed", { ...log, seconds: seconds(), detail });
          await env.DB.prepare(
            "UPDATE threads_writes SET story_detail=? WHERE post_id=? AND container_id=?",
          )
            .bind(detail, post.id, container)
            .run()
            // Meta's error decides whether a retry is safe, so it must not be replaced.
            .catch(() => console.error("Could not save the Story result", { postId: post.id }));
        }
        throw error;
      });
      media = requireId(published.id);
      const repeated = container === saved.container_id;
      const outcome = containerStory
        ? storyOutcome(published.crossreshare_to_ig_status, seconds(), repeated)
        : null;
      console.log("Threads published", {
        ...log,
        media,
        repeated,
        seconds: seconds(),
        detail: outcome?.detail,
      });
      await env.DB.prepare(
        "UPDATE threads_writes SET media_id=?,story_status=?,story_detail=? WHERE post_id=? AND container_id=?",
      )
        .bind(media, outcome?.status ?? null, outcome?.detail ?? null, post.id, container)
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
    // A rejected retry cannot rule out success of an earlier timed-out request.
    if (firstSubmission && rejectedPublish(error)) {
      await env.DB.prepare(`UPDATE threads_writes SET processing_id=container_id,container_id=NULL,
        story_status=CASE WHEN story_status IS NOT NULL THEN 'pending' END
        WHERE post_id=? AND account_id=? AND container_id=? AND media_id IS NULL
        AND EXISTS (SELECT 1 FROM destination_deliveries WHERE post_id=threads_writes.post_id
          AND destination='threads' AND status='sending' AND attempt=?)`)
        .bind(post.id, id, firstSubmission, state.attempt)
        .run();
    }
    const { stage, status: http, code } = error;
    const detail = errorDetail(error);
    if (http === 401 || code === 190) throw new DeliveryError(reconnect(detail));
    if (shareStory && (stage === "create" || stage === "carousel"))
      throw new DeliveryError(
        `Threads container creation failed${detail}. Check the photo and linked Instagram account, or disable Stories before retrying.`,
      );
    throw new DeliveryError(`Threads ${stage} failed${detail}. Check Threads before retrying.`);
  }
}
