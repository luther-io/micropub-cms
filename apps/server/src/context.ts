import type { Context } from "hono";
import { D1AuthCodeRepository, type AuthCodeRepository } from "./auth/auth-code-repo";
import { D1SessionRepository, type SessionRepository } from "./auth/session-repo";
import {
  D1TokenRepository,
  type PinnedAccessTokenRecord,
  type TokenRepository,
} from "./auth/token-repo";
import { D1UserRepository, type UserRecord, type UserRepository } from "./auth/user-repo";
import { parseConfig, type AppConfig, type Bindings } from "./env";
import { HttpDeployHookNotifier, type DeployHookNotifier } from "./deploy/deploy-hook";
import { D1MediaRepository, type MediaRepository } from "./media/media-repo";
import { CloudflareImageProcessor, type ImageProcessor } from "./media/image-processor";
import { R2MediaStore, type MediaStore } from "./media/media-store";
import { D1PostRepository, type PostRepository } from "./posts/post-repo";
import { D1SiteRepository, type SiteRecord, type SiteRepository } from "./sites/site-repo";
import {
  D1ReservedHandleRepository,
  type ReservedHandleRepository,
} from "./sites/reserved-handle-repo";

export interface SessionVariables {
  sessionUser: UserRecord;
}

export interface AuthTokenVariables {
  authToken: PinnedAccessTokenRecord;
}

export interface AppRepositories {
  users: UserRepository;
  sessions: SessionRepository;
  sites: SiteRepository;
  tokens: TokenRepository;
  authCodes: AuthCodeRepository;
  posts: PostRepository;
  media: MediaRepository;
  reservedHandles: ReservedHandleRepository;
}

export interface AppVariables extends SessionVariables, AuthTokenVariables {
  /** The Site named by the URL handle; set for `/admin/sites/:handle/*` routes only. */
  site: SiteRecord;
  config: AppConfig;
  repos: AppRepositories;
  mediaStore: MediaStore;
  originalsStore: MediaStore;
  imageProcessor: ImageProcessor;
  deployHook: DeployHookNotifier;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: AppVariables;
}

/** Instantiate the default D1 repositories for a request, allowing optional overrides. */
export function createD1Repositories(
  db: D1Database,
  overrides: Partial<AppRepositories> = {},
): AppRepositories {
  return {
    users: overrides.users ?? new D1UserRepository(db),
    sessions: overrides.sessions ?? new D1SessionRepository(db),
    sites: overrides.sites ?? new D1SiteRepository(db),
    tokens: overrides.tokens ?? new D1TokenRepository(db),
    authCodes: overrides.authCodes ?? new D1AuthCodeRepository(db),
    posts: overrides.posts ?? new D1PostRepository(db),
    media: overrides.media ?? new D1MediaRepository(db),
    reservedHandles: overrides.reservedHandles ?? new D1ReservedHandleRepository(db),
  };
}

/** Return request-scoped `AppConfig`, lazily parsing bindings if middleware was bypassed. */
export function getAppConfig<E extends { Bindings: Bindings }>(c: Context<E>): AppConfig {
  const existing = (c as unknown as Context<AppEnv>).get("config") as AppConfig | undefined;
  if (existing) return existing;
  const parsed = parseConfig(c.env);
  (c as unknown as Context<AppEnv>).set("config", parsed);
  return parsed;
}

/** Return request-scoped repositories, lazily creating D1 adapters if middleware was bypassed. */
export function getAppRepos<E extends { Bindings: Bindings }>(c: Context<E>): AppRepositories {
  const existing = (c as unknown as Context<AppEnv>).get("repos") as AppRepositories | undefined;
  if (existing) return existing;
  const created = createD1Repositories(c.env.DB);
  (c as unknown as Context<AppEnv>).set("repos", created);
  return created;
}

/** Return the request-scoped `MediaStore`, lazily wrapping the R2 binding if middleware was bypassed. */
export function getMediaStore<E extends { Bindings: Bindings }>(c: Context<E>): MediaStore {
  const existing = (c as unknown as Context<AppEnv>).get("mediaStore") as MediaStore | undefined;
  if (existing) return existing;
  const created = new R2MediaStore(c.env.MEDIA);
  (c as unknown as Context<AppEnv>).set("mediaStore", created);
  return created;
}

/** Return the request-scoped private originals store backed by the dedicated `MEDIA_ORIGINALS` bucket. */
export function getOriginalsStore<E extends { Bindings: Bindings }>(c: Context<E>): MediaStore {
  const existing = (c as unknown as Context<AppEnv>).get("originalsStore") as
    | MediaStore
    | undefined;
  if (existing) return existing;
  const created = new R2MediaStore(c.env.MEDIA_ORIGINALS);
  (c as unknown as Context<AppEnv>).set("originalsStore", created);
  return created;
}

/** Return the request-scoped `ImageProcessor`, lazily wrapping the `IMAGES` binding if needed. */
export function getImageProcessor<E extends { Bindings: Bindings }>(c: Context<E>): ImageProcessor {
  const existing = (c as unknown as Context<AppEnv>).get("imageProcessor") as
    | ImageProcessor
    | undefined;
  if (existing) return existing;
  const created = new CloudflareImageProcessor(c.env.IMAGES);
  (c as unknown as Context<AppEnv>).set("imageProcessor", created);
  return created;
}

/** Return the request-scoped `DeployHookNotifier`, lazily creating the HTTP notifier if needed. */
export function getDeployHookNotifier<E extends { Bindings: Bindings }>(
  c: Context<E>,
): DeployHookNotifier {
  const existing = (c as unknown as Context<AppEnv>).get("deployHook") as
    | DeployHookNotifier
    | undefined;
  if (existing) return existing;
  const created = new HttpDeployHookNotifier();
  (c as unknown as Context<AppEnv>).set("deployHook", created);
  return created;
}
