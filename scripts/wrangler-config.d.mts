export interface WranglerBaseConfig {
  main?: string;
  compatibility_date?: string;
  compatibility_flags?: string[];
  d1_databases?: Array<{
    binding?: string;
    database_name?: string;
    database_id?: string;
    migrations_dir?: string;
  }>;
  images?: {
    binding?: string;
  };
  containers?: Array<{ image?: string }>;
}

export interface RenderedWranglerConfig {
  $schema: string;
  name: string;
  main: string;
  version_metadata?: { binding: "CF_VERSION_METADATA" };
  triggers: { crons: string[] };
  queues?: {
    consumers: Array<{
      queue: string;
      max_batch_size: number;
      max_batch_timeout: number;
      max_retries: number;
    }>;
  };
  containers?: Array<{
    class_name: "VideoContainer";
    image: string;
    instance_type: string;
    max_instances: number;
  }>;
  durable_objects?: { bindings: Array<{ name: "VIDEO_CONVERTER"; class_name: "VideoContainer" }> };
  migrations?: Array<{ tag: string; new_sqlite_classes: string[] }>;
  workflows: Array<{ name: string; binding: "BLUESKY"; class_name: "BlueskyWorkflow" }>;
  compatibility_date: string;
  compatibility_flags: string[];
  routes?: Array<Record<string, unknown>>;
  d1_databases: Array<{
    binding: "DB";
    database_name: string;
    database_id: string;
    migrations_dir: string;
  }>;
  r2_buckets: Array<{
    binding: "MEDIA" | "MEDIA_ORIGINALS";
    bucket_name: string;
  }>;
  images: {
    binding: string;
  };
  vars: {
    CMS_BUILD?: { repository: string; revision: string; environment?: "staging" | "production" };
    BUILDS_QUEUE?: string;
    SERVER_BASE_URL: string;
    MEDIA_BASE_URL: string;
    GITHUB_CLIENT_ID: string;
    ALLOWED_GITHUB_USERS: string;
  };
}

export function stripJsoncCommentsAndTrailingCommas(text: string): string;
export function parseJsonc(text: string): unknown;
export function buildWranglerConfig(
  env: Record<string, string | undefined>,
  baseConfig?: WranglerBaseConfig,
): RenderedWranglerConfig;
export function renderWranglerConfigJsonc(
  env: Record<string, string | undefined>,
  baseConfig?: WranglerBaseConfig,
): string;
