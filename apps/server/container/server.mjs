// Converts one video per container. It has no internet access and no credentials: the Worker sends
// the original to POST /convert, polls GET /status, then reads GET /video and GET /poster.
import { execFile } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const LONG_SIDE = 1920;

class InvalidVideo extends Error {}

/** `+28.6139+077.2090+216.000/` (ISO 6709), as phones write it. */
function parseGps(tags) {
  const raw = tags["com.apple.quicktime.location.ISO6709"] ?? tags.location;
  const match = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(raw ?? "");
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

async function probe(file) {
  let info;
  try {
    const { stdout } = await run(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-f",
        "mov",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        file,
      ],
      { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
    );
    info = JSON.parse(stdout);
  } catch {
    throw new InvalidVideo("The file is not a readable MP4 or MOV video.");
  }
  const streams = info.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  if (!video) throw new InvalidVideo("The file has no video track.");
  if (video.codec_name !== "h264" && video.codec_name !== "hevc")
    throw new InvalidVideo("Only H.264 and HEVC videos are supported.");
  return {
    video,
    audio: streams.find(
      (s) => s.codec_type === "audio" && s.codec_name && s.codec_name !== "unknown",
    ),
    format: info.format,
  };
}

/** The input's color matrix, guessed from its size when the file doesn't say. */
function colorMatrix({ color_space: space, height }) {
  if (space === "bt709") return "bt709";
  if (space?.startsWith("bt2020")) return "bt2020";
  if (space === "smpte170m" || space === "bt470bg") return "bt601";
  return height > 576 ? "bt709" : "bt601";
}

async function convert(dir) {
  const input = path.join(dir, "input");
  const output = path.join(dir, "output.mp4");
  const poster = path.join(dir, "poster.jpg");
  const { video, audio, format } = await probe(input);

  // Some cameras record non-square pixels, so size by the displayed width.
  const fit = `min(1,${LONG_SIDE}/max(iw*sar,ih))`;
  const filters = [
    // Shrink the long side to the limit, never enlarge, and keep both sides even for H.264.
    // Scaling first keeps HDR conversion fast.
    `scale=w='trunc(iw*sar*${fit}/2)*2':h='trunc(ih*${fit}/2)*2'`,
  ];
  if (video.color_transfer === "smpte2084" || video.color_transfer === "arib-std-b67")
    filters.push(
      "zscale=t=linear:npl=100",
      "format=gbrpf32le",
      "zscale=p=bt709",
      "tonemap=hable:desat=0",
      "zscale=t=bt709:m=bt709:r=tv",
      "scale=out_range=tv",
    );
  else
    filters.push(`scale=in_color_matrix=${colorMatrix(video)}:out_color_matrix=bt709:out_range=tv`);
  // Threads accepts 23 to 60 fps.
  const [frames, seconds] = video.avg_frame_rate.split("/").map(Number);
  if (frames / seconds < 23) filters.push("fps=30");
  filters.push("setsar=1", "format=yuv420p");
  await run(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-protocol_whitelist",
      "file",
      "-f",
      "mov",
      "-i",
      input,
      "-map",
      `0:${video.index}`,
      ...(audio ? ["-map", `0:${audio.index}`] : []),
      "-map_metadata",
      "0",
      "-map_chapters",
      "-1",
      "-vf",
      filters.join(","),
      "-fpsmax",
      "60",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-maxrate",
      "6M",
      "-bufsize",
      "12M",
      "-profile:v",
      "high",
      "-flags",
      "+cgop",
      "-g",
      "120",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-colorspace",
      "bt709",
      ...(audio ? ["-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000"] : []),
      "-movflags",
      "+faststart",
      "-use_editlist",
      "0",
      "-avoid_negative_ts",
      "make_zero",
      output,
    ],
    { timeout: 14 * 60_000, maxBuffer: 1024 * 1024 },
  );
  const result = await probe(output);
  const duration = Number(result.format.duration);
  // The audio can outlast the video, so fall back to the first frame.
  for (const at of [Math.min(1, duration / 2), 0]) {
    await run(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-ss",
        String(at),
        "-i",
        output,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        poster,
      ],
      { timeout: 60_000 },
    );
    if (await stat(poster).catch(() => null)) break;
  }
  return {
    width: result.video.width,
    height: result.video.height,
    duration,
    size: (await stat(output)).size,
    gps: parseGps({ ...video.tags, ...format.tags }),
  };
}

let dir;
/** The running or finished conversion: { state } plus its result or error. */
let job;
const send = (res, status, body) =>
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));

async function sendFile(res, name, type) {
  const file = path.join(dir ?? "", name);
  const info = dir && (await stat(file).catch(() => null));
  if (!info) return send(res, 404, { error: "Nothing converted yet." });
  res.writeHead(200, { "Content-Type": type, "Content-Length": info.size });
  await pipeline(createReadStream(file), res);
}

createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true });
    if (req.method === "GET" && req.url === "/video")
      return await sendFile(res, "output.mp4", "video/mp4");
    if (req.method === "GET" && req.url === "/poster")
      return await sendFile(res, "poster.jpg", "image/jpeg");
    if (req.method === "GET" && req.url === "/status") {
      if (!job) return send(res, 404, { error: "Nothing converted yet." });
      return send(res, job.httpStatus ?? 200, job.body);
    }
    if (req.method !== "POST" || req.url !== "/convert")
      return send(res, 404, { error: "Not found." });
    if (dir) return send(res, 409, { error: "This converter is already in use." });
    dir = await mkdtemp(path.join(tmpdir(), "video-"));
    await pipeline(req, createWriteStream(path.join(dir, "input")));
    job = { body: { state: "running" } };
    convert(dir).then(
      (result) => (job = { body: { state: "done", ...result } }),
      (error) => {
        const invalid = error instanceof InvalidVideo;
        if (!invalid) console.error(error);
        job = {
          httpStatus: invalid ? 422 : 500,
          body: { error: invalid ? error.message : "The video could not be converted." },
        };
      },
    );
    send(res, 202, job.body);
  } catch (error) {
    console.error(error);
    if (res.headersSent) return res.destroy();
    send(res, 500, { error: "The request could not be completed." });
  }
}).listen(8080);
