import type { Context } from "hono";
import { D1AuthCodeRepository, type AuthCodeRepository } from "./auth/auth-code-repo";
import { D1SessionRepository, type SessionRepository } from "./auth/session-repo";
import { D1TokenRepository, type AccessTokenRecord, type TokenRepository } from "./auth/token-repo";
import { D1UserRepository, type UserRecord, type UserRepository } from "./auth/user-repo";
import { parseConfig, type AppConfig, type Bindings } from "./env";
import { D1PostRepository, type PostRepository } from "./posts/post-repo";
import { D1SiteRepository, type SiteRepository } from "./sites/site-repo";

export interface SessionVariables {
  sessionUser: UserRecord;
}

export interface AuthTokenVariables {
  authToken: AccessTokenRecord;
}

export interface AppRepositories {
  users: UserRepository;
  sessions: SessionRepository;
  sites: SiteRepository;
  tokens: TokenRepository;
  authCodes: AuthCodeRepository;
  posts: PostRepository;
}

export interface AppVariables extends SessionVariables, AuthTokenVariables {
  config: AppConfig;
  repos: AppRepositories;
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
