# Video posts — ISA

## Ideal State

I shoot a video on my phone and publish it with a caption from a Micropub app. The CMS gives my website a file that plays on any device, a poster and the place it was filmed. If something fails, I can see which step failed and retry it. My original is kept, so I can send it to YouTube and other platforms later.

## Constraints

- Works with standard Micropub clients through the `video` property and media endpoint.
- Accepts MP4 and MOV with H.264 or HEVC, including HDR, up to 90 MB per upload. Cloudflare Free and Pro zones reject request bodies over 100 MB.
- Keep every original, unchanged and private.
- Destinations receive a common video package: original, MP4, poster, size, duration, text and permalink. Adding a platform must not change uploading or conversion.
- One switch per destination covers videos. A failed destination never blocks another.
- Migrations are additive. Existing posts, photos and URLs don't change.
- Self-hosted sites without the converter keep working and don't advertise Video.

## Later

The video player, archive and place on luther.io, YouTube, TikTok, X and Mastodon adapters, Instagram Stories from videos, larger chunked uploads for our own client, captions, adaptive streaming, and custom post types.

## Decisions

- 2026-12-27 — Convert with ffmpeg in a Cloudflare Container. It keeps files in one account and controls the output format.
- 2026-12-27 — Keep originals because YouTube accepts them and conversion loses quality.
- 2026-12-27 — Location data may stay in the public file. Save the place when location lookup is on, for the website to show later.
- 2026-12-27 — Share a link when a video exceeds a platform's limits.
- 2026-12-27 — Update the website loader first, because an unknown post type fails the site build. It skips videos until the website supports them.
- 2026-12-27 — Keep the live-page check before sharing, so social posts never link to a missing page. Live video sharing therefore starts once the website has video pages.
- 2026-12-29 — Sharing moved out of the CMS. Drop ISC-13 to ISC-16. See [POSSE](./posse.md).
- 2026-12-29 — A published video post must keep a video, so an app can no longer release a held post by removing its only failed video. Replace the video, save the post as a draft, or delete the video in Media. See [Deleting](./deleting.md).

## Ideal State Criteria

### Publishing

- **video/ISC-1** — `q=config` lists Video only when conversion is configured. — eval: test: compare both configurations.
- **video/ISC-2** — A post with a video is a Video post at `/videos/<slug>/`, even with a photo or title. Bookmarks and replies keep their type. — eval: test: create each combination using JSON and form requests.
- **video/ISC-3** — Videos survive create, read, replace, add and delete. — eval: test: round-trip each action through `q=source`.
- **video/ISC-4** — A 90 MB MP4 or MOV uploads without exhausting Worker memory. — eval: probe: upload one in production.
- **video/ISC-5** — Oversized and non-video files get a clear error and leave nothing stored. — eval: test: inspect both buckets and D1.
- **video/ISC-6** — Uploading the same file twice returns the first URL without converting again. — eval: test: count assets and jobs.

### Conversion

- **video/ISC-7** — iPhone HEVC and HDR videos become upright H.264/AAC MP4s, at most 1920 px on the long side, that start playing before fully downloading. — eval: test: inspect converted fixtures with `ffprobe`; probe: use a real iPhone video.
- **video/ISC-8** — Every video has a poster image. — eval: test: inspect the stored image sizes.
- **video/ISC-9** — The original stays byte-for-byte unchanged and has no public URL. — eval: test: compare hashes and request its key.
- **video/ISC-10** — The site build and sharing don't start until conversion finishes. — eval: test: publish during conversion and deliver an unrelated deployment event.
- **video/ISC-11** — A failed conversion is visible in the admin and can be retried. — eval: test: fail once, retry, and confirm the post is released once.
- **video/ISC-12** — A geotagged video's city and country appear in Media and the media API when location lookup is on. — eval: test: convert a geotagged fixture with a mocked lookup.

### Sharing

- ~~**video/ISC-13** — Threads receives a playable video with the caption and permalink. — eval: test: inspect requests, slow processing and an uncertain publish; probe: one live post.~~
- ~~**video/ISC-14** — Bluesky receives a playable video with the right shape, alt text, caption and permalink. — eval: test: inspect the upload, processing and record; probe: one live post.~~
- ~~**video/ISC-15** — A video over a platform's limit is shared there as text and a link. — eval: test: exceed each limit.~~
- ~~**video/ISC-16** — A retry never creates a duplicate social post. — eval: test: lose the response after acceptance, then retry.~~

### Loader, playback and admin

- **video/ISC-17** — Video posts and other unknown types don't fail the luther.io build. They are skipped with a warning, and every other post still loads. — eval: test: build with both across several pages of posts.
- **video/ISC-21** — The public MP4 plays and seeks in desktop and iPhone Safari. — eval: test: check 206 and 416 responses; probe: open one on each.
- **video/ISC-18** — Media and Post Details show the player and conversion status. Image backfills skip videos. — eval: test: render each status and run a mixed backfill.
- **video/ISC-19** — A video added in Outpost for Mac is converted and published without manual steps. — eval: probe: publish one real post.
- **video/ISC-20** — The same works from an iPhone. — eval: probe: try Outpost for iPhone, then our own client if needed.

## Status

2026-12-27:

- Tests cover ISC-1 to ISC-3, ISC-5, ISC-6, ISC-8 to ISC-12, ISC-18 and the server half of ISC-21.
- ISC-4 and ISC-7 pass in a local run of the real container: an 80 MB upload, an iPhone HEVC screen recording, and generated HDR, rotated, silent and geotagged clips. A video from an iPhone camera and a production upload are still to do.
- ISC-17 is done in the website's loader.
- ISC-13 to ISC-16 were dropped on 2026-12-29.
- ISC-19 and ISC-20 are not done.
