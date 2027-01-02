import { assertSafeDeployWebhookUrl, parsePublicHttpUrl } from "../http-url";
import { decodeText } from "../posts/page-title";
import type { PostRecord } from "../posts/types";

function publicMedia(value: string, extension: string) {
  const url = assertSafeDeployWebhookUrl(value);
  const path = decodeURIComponent(url.pathname);
  if (
    !path.toLowerCase().endsWith(extension) ||
    /\/originals?\//i.test(path) ||
    url.search ||
    url.hash
  )
    throw new Error("Expected public media.");
  return url.href;
}

async function readPage(response: Response) {
  let text = "",
    heading = "",
    prose = "",
    articles = 0;
  const links = new Set<string>(),
    media = new Set<string>();
  const collect = (target: Set<string>, value: string | null) => {
    if (value) target.add(decodeText(value));
  };
  let size = 0;
  const bounded = response.body!.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > 2 * 1024 * 1024) throw new Error("Page too large.");
        controller.enqueue(chunk);
      },
    }),
  );
  const visible = new HTMLRewriter()
    .on("script,style,template,[hidden]", {
      element(el) {
        el.remove();
      },
    })
    .transform(new Response(bounded));
  await new HTMLRewriter()
    .on("article", {
      element() {
        articles++;
      },
    })
    .on(".prose", {
      text(chunk) {
        prose += chunk.text;
      },
    })
    .on("body", {
      text(chunk) {
        text += chunk.text;
      },
    })
    .on("h1", {
      text(chunk) {
        heading += chunk.text;
      },
    })
    .on("a", {
      element(el) {
        collect(links, el.getAttribute("href"));
      },
    })
    .on("img,video,source", {
      element(el) {
        collect(media, el.getAttribute("src"));
      },
    })
    .transform(visible)
    .arrayBuffer();
  return {
    text: decodeText(text),
    heading: decodeText(heading),
    media,
    links,
    articles,
    prose: decodeText(prose),
  };
}

async function commentary(post: PostRecord) {
  if (post.contentFormat === "html")
    return (await readPage(new Response(`<body>${post.content}</body>`))).text;
  return post.content.trim();
}

export async function compose(post: PostRecord) {
  const { canonicalUrl, type } = post;
  if (type === "article")
    return { text: [post.title, post.summary, canonicalUrl].filter(Boolean).join("\n\n") };
  const body = await commentary(post);
  if (type === "reply" || type === "bookmark") {
    const url = post.inReplyTo ?? post.bookmarkOf;
    if (!url || !parsePublicHttpUrl(url)) throw new Error("Expected public target.");
    return { text: [body, url].filter(Boolean).join("\n\n") };
  }
  const text = [body, canonicalUrl].filter(Boolean).join("\n\n");
  if (type === "photo" && post.photos.length)
    return { text, imageUrls: post.photos.slice(0, 4).map((p) => publicMedia(p.value, ".webp")) };
  if (type === "video" && post.videos[0])
    return { text, videoUrl: publicMedia(post.videos[0].value, ".mp4") };
  throw new Error("Unsupported post.");
}

const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\s*_`~#>]+/gu, "")
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"');

export async function matchesPost(response: Response, post: PostRecord) {
  if (
    !response.body ||
    !response.headers.get("content-type")?.toLowerCase().includes("text/html")
  ) {
    await response.body?.cancel();
    return false;
  }
  const page = await readPage(response);
  if (page.articles > 1) return false;
  const contains = (items: Set<string>, url: string) =>
    [...items].some((item) => {
      try {
        return new URL(item, post.canonicalUrl).href === new URL(url).href;
      } catch {
        return false;
      }
    });
  if (post.type === "article" && post.title && normalize(page.heading) !== normalize(post.title))
    return false;
  if (post.inReplyTo && !contains(page.links, post.inReplyTo)) return false;
  if (post.bookmarkOf && !contains(page.links, post.bookmarkOf)) return false;
  if (post.type === "photo" && !post.photos.every((p) => contains(page.media, p.value)))
    return false;
  if (post.type === "video" && !post.videos.every((v) => contains(page.media, v.value)))
    return false;
  const body = await commentary(post);
  const visible =
    post.contentFormat === "markdown" ? body.replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1") : body;
  const expected = normalize(visible || post.summary || "");
  if (!expected) return post.type !== "article";
  return page.prose
    ? normalize(page.prose) === expected
    : normalize(page.text.replace(page.heading, "")).includes(expected);
}
