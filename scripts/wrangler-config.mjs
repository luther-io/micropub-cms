import { createHash } from "node:crypto";

const WORKER_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

function workflowName(workerName) {
  const name = `${workerName}-bluesky`;
  if (name.length <= 64) return name;
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 16);
  return `${workerName.slice(0, 39)}-bluesky-${hash}`;
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const R2_BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/**
 * Strip single-line (`//`), block (`/* ... *\/`), and trailing commas from JSONC
 * while preserving characters inside double-quoted strings (such as `https://`).
 */
export function stripJsoncCommentsAndTrailingCommas(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < text.length && text[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Remove trailing commas before `}` or `]` outside strings.
  let cleaned = "";
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ",") {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) {
        k += 1;
      }
      if (out[k] === "}" || out[k] === "]") {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

export function parseJsonc(text) {
  return JSON.parse(stripJsoncCommentsAndTrailingCommas(text));
}

function readTrimmed(env, key) {
  const raw = env?.[key];
  return typeof raw === "string" ? raw.trim() : "";
}

function normalizeHttpUrl(raw, key, errors) {
  if (!raw) {
    errors.push(`${key} is required`);
    return "";
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    errors.push(`${key} must be a valid http:// or https:// URL`);
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    errors.push(`${key} must use http:// or https://`);
    return "";
  }
  return parsed.toString().replace(/\/+$/, "");
}

function isValidRoute(route) {
  const optionalString = (value) =>
    value === undefined || (typeof value === "string" && value.trim() !== "");
  return (
    typeof route.pattern === "string" &&
    route.pattern.trim() !== "" &&
    optionalString(route.zone_name) &&
    optionalString(route.zone_id) &&
    (route.custom_domain === undefined || typeof route.custom_domain === "boolean")
  );
}

export function buildWranglerConfig(env, baseConfig = {}) {
  const errors = [];

  const repository = readTrimmed(env, "CMS_REPOSITORY");
  const revision = readTrimmed(env, "CMS_REVISION");
  const environment = readTrimmed(env, "CMS_ENVIRONMENT");
  if (repository || revision || environment) {
    if (!/^[\w-]+\/[\w.-]+$/.test(repository)) errors.push("Invalid CMS_REPOSITORY");
    if (!/^(?:v[^/]*|[0-9a-f]{40})$/.test(revision)) errors.push("Invalid CMS_REVISION");
    if (environment && environment !== "production" && environment !== "staging") {
      errors.push("Invalid CMS_ENVIRONMENT");
    }
    if (environment === "staging" && revision.startsWith("v")) {
      errors.push("Staging requires a full commit SHA for CMS_REVISION");
    }
  }

  const workerName = readTrimmed(env, "WORKER_NAME");
  if (!workerName) {
    errors.push("WORKER_NAME is required");
  } else if (!WORKER_NAME_RE.test(workerName)) {
    errors.push("WORKER_NAME must be 1-63 lowercase alphanumeric characters or hyphens");
  }

  // Renaming a Worker leaves its existing Cloudflare Workflow under the original name.
  const workflow = readTrimmed(env, "CMS_WORKFLOW_NAME") || workflowName(workerName);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(workflow)) {
    errors.push("CMS_WORKFLOW_NAME must be 1-64 lowercase alphanumeric characters or hyphens");
  }

  const d1DatabaseName = readTrimmed(env, "D1_DATABASE_NAME");
  if (!d1DatabaseName) {
    errors.push("D1_DATABASE_NAME is required");
  }

  const d1DatabaseId = readTrimmed(env, "D1_DATABASE_ID");
  if (!d1DatabaseId) {
    errors.push("D1_DATABASE_ID is required");
  } else if (!UUID_RE.test(d1DatabaseId)) {
    errors.push("D1_DATABASE_ID must be a valid UUID");
  }

  const r2BucketName = readTrimmed(env, "R2_BUCKET_NAME");
  if (!r2BucketName) {
    errors.push("R2_BUCKET_NAME is required");
  } else if (!R2_BUCKET_RE.test(r2BucketName)) {
    errors.push("R2_BUCKET_NAME must be 3-63 lowercase alphanumeric characters or hyphens");
  }

  const r2OriginalsBucketName = readTrimmed(env, "R2_ORIGINALS_BUCKET_NAME");
  if (!r2OriginalsBucketName) {
    errors.push("R2_ORIGINALS_BUCKET_NAME is required");
  } else if (!R2_BUCKET_RE.test(r2OriginalsBucketName)) {
    errors.push(
      "R2_ORIGINALS_BUCKET_NAME must be 3-63 lowercase alphanumeric characters or hyphens",
    );
  } else if (r2BucketName && r2OriginalsBucketName === r2BucketName) {
    errors.push("R2_ORIGINALS_BUCKET_NAME must be a separate private bucket from R2_BUCKET_NAME");
  }

  const serverBaseUrl = normalizeHttpUrl(
    readTrimmed(env, "SERVER_BASE_URL"),
    "SERVER_BASE_URL",
    errors,
  );
  const mediaBaseUrl = normalizeHttpUrl(
    readTrimmed(env, "MEDIA_BASE_URL"),
    "MEDIA_BASE_URL",
    errors,
  );

  const githubClientId = readTrimmed(env, "GITHUB_CLIENT_ID");
  if (!githubClientId) {
    errors.push("GITHUB_CLIENT_ID is required");
  }

  const allowedUsersRaw = readTrimmed(env, "ALLOWED_GITHUB_USERS");
  const allowedUsers = allowedUsersRaw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (allowedUsers.length === 0) {
    errors.push("ALLOWED_GITHUB_USERS must contain at least one GitHub username");
  }

  const customDomain = readTrimmed(env, "CUSTOM_DOMAIN");
  const queue = readTrimmed(env, "BUILDS_QUEUE");
  if (queue && !/^[a-zA-Z0-9_-]{1,63}$/.test(queue)) {
    errors.push("Invalid BUILDS_QUEUE name");
  }
  const videoEnabledRaw = readTrimmed(env, "VIDEO_ENABLED");
  if (!["", "true", "false"].includes(videoEnabledRaw)) {
    errors.push("VIDEO_ENABLED must be true or false");
  }
  const videoEnabled = videoEnabledRaw === "true";
  const routesJsonRaw = readTrimmed(env, "ROUTES_JSON");
  let routes;

  if (customDomain && routesJsonRaw) {
    errors.push("Set either CUSTOM_DOMAIN or ROUTES_JSON, not both");
  } else if (customDomain) {
    if (!HOSTNAME_RE.test(customDomain)) {
      errors.push("CUSTOM_DOMAIN must be a valid hostname without scheme or path");
    } else {
      routes = [{ pattern: customDomain, custom_domain: true }];
    }
  } else if (routesJsonRaw) {
    try {
      const parsed = JSON.parse(routesJsonRaw);
      if (
        !Array.isArray(parsed) ||
        parsed.length === 0 ||
        parsed.some((item) => !item || typeof item !== "object" || Array.isArray(item))
      ) {
        errors.push("ROUTES_JSON must be a non-empty JSON array of route objects");
      } else if (!parsed.every(isValidRoute)) {
        errors.push(
          "ROUTES_JSON routes need a non-empty string pattern, optional string zone_name / zone_id, and optional boolean custom_domain",
        );
      } else {
        routes = parsed;
      }
    } catch {
      errors.push("ROUTES_JSON must be valid JSON");
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid Wrangler deployment configuration:\n- ${errors.join("\n- ")}`);
  }

  const migrationsDir = baseConfig?.d1_databases?.[0]?.migrations_dir ?? "migrations";
  const config = {
    $schema: "node_modules/wrangler/config-schema.json",
    name: workerName,
    main: baseConfig?.main ?? "src/index.ts",
    ...(revision ? { version_metadata: { binding: "CF_VERSION_METADATA" } } : {}),
    triggers: { crons: ["*/5 * * * *"] },
    // Invocation logs record request URLs, which can contain OAuth codes.
    observability: { logs: { enabled: true, invocation_logs: false } },
    ...(queue
      ? {
          queues: {
            consumers: [{ queue, max_batch_size: 5, max_batch_timeout: 1, max_retries: 3 }],
          },
        }
      : {}),
    workflows: [{ name: workflow, binding: "BLUESKY", class_name: "BlueskyWorkflow" }],
    ...(videoEnabled
      ? {
          containers: [
            {
              class_name: "VideoContainer",
              image: baseConfig?.containers?.[0]?.image ?? "./container/Dockerfile",
              instance_type: "standard-4",
              max_instances: 2,
            },
          ],
          durable_objects: {
            bindings: [{ name: "VIDEO_CONVERTER", class_name: "VideoContainer" }],
          },
          migrations: [{ tag: "video-v1", new_sqlite_classes: ["VideoContainer"] }],
        }
      : {}),
    compatibility_date: baseConfig?.compatibility_date ?? "2026-09-01",
    compatibility_flags: Array.isArray(baseConfig?.compatibility_flags)
      ? baseConfig.compatibility_flags
      : ["nodejs_compat"],
    ...(routes ? { routes } : {}),
    d1_databases: [
      {
        binding: "DB",
        database_name: d1DatabaseName,
        database_id: d1DatabaseId,
        migrations_dir: migrationsDir,
      },
    ],
    r2_buckets: [
      {
        binding: "MEDIA",
        bucket_name: r2BucketName,
      },
      {
        binding: "MEDIA_ORIGINALS",
        bucket_name: r2OriginalsBucketName,
      },
    ],
    images: {
      binding: baseConfig?.images?.binding ?? "IMAGES",
    },
    vars: {
      ...(revision
        ? { CMS_BUILD: { repository, revision, ...(environment && { environment }) } }
        : {}),
      ...(queue ? { BUILDS_QUEUE: queue } : {}),
      SERVER_BASE_URL: serverBaseUrl,
      MEDIA_BASE_URL: mediaBaseUrl,
      GITHUB_CLIENT_ID: githubClientId,
      ALLOWED_GITHUB_USERS: allowedUsers.join(","),
    },
  };

  return config;
}

export function renderWranglerConfigJsonc(env, baseConfig = {}) {
  return `${JSON.stringify(buildWranglerConfig(env, baseConfig), null, 2)}\n`;
}
