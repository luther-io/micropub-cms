import { z } from "zod";
import { normalizeHttpUrl, parseHttpUrl } from "./http-url";
import type { VideoJob } from "./media/video";
import type { VideoContainer } from "./media/video-converter";
import type { TitleJob } from "./posts/page-title";
import type { Deployment } from "./publication/publication";

export interface Bindings {
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  CMS_BUILD?: { repository: string; revision: string; environment?: "staging" | "production" };
  /** Publication checks, video conversion and bookmark titles. Renaming it would drop runs in progress. */
  BLUESKY: Workflow<
    | { postId: string; attempt: number; manual?: boolean }
    | { deployment: Deployment }
    | VideoJob
    | TitleJob
  >;
  BUILDS_QUEUE?: string;
  DEPLOYMENT_READ_TOKEN?: string;
  PAGES_WEBHOOK_SECRETS?: string;
  DB: D1Database;
  MEDIA: R2Bucket;
  MEDIA_ORIGINALS: R2Bucket;
  IMAGES: ImagesBinding;
  /** Bound only when VIDEO_ENABLED is set for the deployment. */
  VIDEO_CONVERTER?: DurableObjectNamespace<VideoContainer>;
  SERVER_BASE_URL: string;
  MEDIA_BASE_URL: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  ALLOWED_GITHUB_USERS: string;
  SESSION_SECRET: string;
  MAPS_CO_GEOCODE_KEY?: string;
}

export interface AppConfig {
  serverBaseUrl: string;
  mediaBaseUrl: string;
  githubClientId: string;
  githubClientSecret: string;
  allowedGitHubUsers: string[];
  sessionSecret: string;
  isHttps: boolean;
}

const urlSchema = z
  .string()
  .trim()
  .url("must be a valid URL")
  .refine((val) => Boolean(parseHttpUrl(val)), {
    message: "must use http:// or https://",
  })
  .transform((val) => normalizeHttpUrl(val, { stripTrailingSlash: true }));

const envSchema = z.object({
  SERVER_BASE_URL: urlSchema,
  MEDIA_BASE_URL: urlSchema,
  GITHUB_CLIENT_ID: z.string().trim().min(1, "GITHUB_CLIENT_ID is required"),
  GITHUB_CLIENT_SECRET: z.string().trim().min(1, "GITHUB_CLIENT_SECRET is required"),
  ALLOWED_GITHUB_USERS: z.string().refine(
    (val) =>
      val
        .split(",")
        .map((u) => u.trim())
        .filter(Boolean).length > 0,
    "ALLOWED_GITHUB_USERS must include at least one GitHub username",
  ),
  SESSION_SECRET: z.string().trim().min(16, "SESSION_SECRET must be at least 16 characters"),
});

/** Validate Worker environment bindings and normalize deployment configuration. */
export function parseConfig(env: Partial<Bindings>): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const allowedGitHubUsers = parsed.data.ALLOWED_GITHUB_USERS.split(",")
    .map((user) => user.trim().toLowerCase())
    .filter(Boolean);

  return {
    serverBaseUrl: parsed.data.SERVER_BASE_URL,
    mediaBaseUrl: parsed.data.MEDIA_BASE_URL,
    githubClientId: parsed.data.GITHUB_CLIENT_ID,
    githubClientSecret: parsed.data.GITHUB_CLIENT_SECRET,
    allowedGitHubUsers,
    sessionSecret: parsed.data.SESSION_SECRET,
    isHttps: parsed.data.SERVER_BASE_URL.startsWith("https://"),
  };
}
