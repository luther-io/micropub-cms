# Generate Upfront WebP Display Variants From Private Originals and Expose EXIF on the Media List

Status: accepted

When a **Micropub Client** uploads an image, the server stores the original bytes in a dedicated private R2 bucket (`MEDIA_ORIGINALS`, never attached to any public domain), uses the Cloudflare Images Worker binding (`IMAGES`) to generate EXIF-stripped, auto-oriented WebP **Display Variants** up front in the public `MEDIA` R2 bucket at maximum widths of `480`, `960`, and `1600` px (without upscaling), and returns the `960` px WebP URL as the **Media Asset**'s default public URL. At upload time, the server also extracts post-orientation dimensions, camera EXIF, and capture-local time from the original bytes into D1, optionally resolves coarse city/region/country via [Maps.co](https://geocode.maps.co/) when enabled on the **Site**, and exposes variants and metadata on `GET /media?q=source` while leaving `GET /micropub?q=source` untouched.

## Considered Options

- **On-demand `/cdn-cgi/image/` URL transformations over public R2 originals:** Avoids upload-time encoding, but requires source URLs reachable by the transformer (exposing raw originals and embedded GPS tags unless mediated by signed origin Workers), depends on zone/Worker URL-transformation routing, and adds first-hit transformation latency.
- **Astro build-time image processing and EXIF parsing:** Requires zero CMS changes, but forces every site build without a warm cache to download multi-megabyte originals, leaves other **Site Consumers** (Hugo, Eleventy, RSS feeds) unoptimized, and still requires exposing raw originals over HTTP.
- **AVIF-only stored variants:** Slightly smaller photo files than WebP, but slower to encode during synchronous uploads and less reliable across RSS readers and social link-preview scrapers that consume the default `960` px URL.

## Consequences

- Public pages and direct embeds never expose the uploaded original file or its embedded GPS coordinates for new uploads; legacy pre-feature keys keep resolving so existing links do not break.
- Plain Markdown embeds in **Articles** and OutPost previews automatically receive a compact, oriented `960` px WebP URL without requiring custom URL rewriting on every consumer.
- Re-uploading the same file on a **Site** still deduplicates by the original file's SHA-256 without re-running image encoding or geocoding.
- Adding another variant format (such as AVIF for `<picture>`) or regenerating sizes later remains possible because the private original is retained in R2.
