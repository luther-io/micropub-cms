import { randomHex, sha256Hex } from "../crypto";
import {
  CURRENT_SITES,
  grantRevisions,
  parseSiteGrant,
  pinnedSite,
  type SiteGrant,
} from "./site-grant";

export interface AccessTokenRecord {
  id: string;
  userId: string;
  siteId: string | null;
  grant?: SiteGrant;
  name: string;
  scopes: string[];
  clientId: string | null;
  approvedAt?: string;
  connectionName?: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export type MintTokenInput = {
  userId: string;
  name: string;
  scopes: string[];
} & (
  | { siteId: string; siteAuthRevision?: number; clientId?: string | null; grant?: never }
  | { grant: SiteGrant; clientId: string; approvedAt?: string; connectionName?: string | null }
);

export class TokenSiteChangedError extends Error {
  constructor() {
    super("The Site changed before the token could be issued.");
  }
}

export interface TokenRepository {
  mintToken(input: MintTokenInput): Promise<{ record: AccessTokenRecord; plaintext: string }>;
  listByUser(userId: string, kind: "manual" | "connected"): Promise<AccessTokenRecord[]>;
  findByIdForUser(id: string, userId: string): Promise<AccessTokenRecord | null>;
  findActiveByPlaintext(plaintext: string): Promise<AccessTokenRecord | null>;
  renameConnection(id: string, userId: string, name: string | null): Promise<boolean>;
  revoke(id: string, userId: string): Promise<boolean>;
  revokeByPlaintext(plaintext: string): Promise<boolean>;
  delete(id: string, userId: string): Promise<boolean>;
  touchLastUsed(id: string): Promise<void>;
}

interface AccessTokenRow {
  id: string;
  user_id: string;
  site_id: string | null;
  site_grant: string | null;
  name: string;
  scopes: string;
  client_id: string | null;
  approved_at: string | null;
  connection_name: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface TokenScopeDefinition {
  readonly value: string;
  readonly description: string;
}

export const TOKEN_SCOPES: readonly TokenScopeDefinition[] = [
  {
    value: "create",
    description:
      "Create new posts, upload media and list media with metadata (including location when available)",
  },
  { value: "update", description: "Edit existing posts" },
  { value: "delete", description: "Soft-delete and restore posts" },
  {
    value: "media",
    description: "Upload and list media with metadata (including location when available)",
  },
  {
    value: "read",
    description:
      "Read posts, config and categories, and list media with metadata (including location when available)",
  },
  {
    value: "draft",
    description: "Include drafts and private posts when reading (requires read, create or update)",
  },
] as const;

export const TOKEN_SCOPE_VALUES: readonly string[] = TOKEN_SCOPES.map((scope) => scope.value);

export const DEFAULT_INDIEAUTH_SCOPE = "read";

export const SUPPORTED_TOKEN_SCOPES: ReadonlySet<string> = new Set(TOKEN_SCOPE_VALUES);

export function normalizeScopes(raw: string | string[]): string[] {
  const tokens = Array.isArray(raw) ? raw : raw.split(/[\s,]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    const cleaned = t.trim().toLowerCase();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function mapTokenRow(row: AccessTokenRow): AccessTokenRecord {
  const grant = row.site_grant && parseSiteGrant(row.site_grant);
  return {
    id: row.id,
    userId: row.user_id,
    siteId: row.site_id,
    ...(grant && { grant }),
    name: row.name,
    scopes: normalizeScopes(row.scopes),
    clientId: row.client_id,
    approvedAt: row.approved_at ?? undefined,
    connectionName: row.connection_name ?? undefined,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

const TOKEN_COLS = `id, user_id, site_id, site_grant, name, scopes, client_id, approved_at, connection_name, created_at, last_used_at, revoked_at`;

export class D1TokenRepository implements TokenRepository {
  constructor(private readonly db: D1Database) {}

  async mintToken(
    input: MintTokenInput,
  ): Promise<{ record: AccessTokenRecord; plaintext: string }> {
    const name = input.name.trim();
    const siteId = input.grant ? (pinnedSite(input.grant)?.id ?? null) : input.siteId.trim();
    if (!input.grant && !siteId) {
      throw new Error("Token site is required");
    }
    if (input.grant && !input.grant.sites.length) throw new TokenSiteChangedError();
    if (!name) {
      throw new Error("Token name is required");
    }
    const scopes = normalizeScopes(input.scopes);
    if (scopes.length === 0) {
      throw new Error("At least one scope is required");
    }

    const id = randomHex(12);
    const plaintext = `mp_${randomHex(24)}`;
    const tokenHash = await sha256Hex(plaintext);
    const now = new Date().toISOString();

    const grant =
      !siteId && input.grant ? { mode: input.grant.mode, sites: input.grant.sites } : null;
    const revision = input.grant ? null : (input.siteAuthRevision ?? null);
    const approvedAt = input.grant ? input.approvedAt : undefined;
    const connectionName = input.grant ? input.connectionName : undefined;
    const guard = input.grant
      ? CURRENT_SITES
      : "EXISTS (SELECT 1 FROM sites WHERE id = ? AND user_id = ? AND (? IS NULL OR auth_revision = ?))";
    const result = await this.db
      .prepare(
        `INSERT INTO access_tokens (id, user_id, site_id, site_grant, name, token_hash, scopes, client_id, created_at, approved_at, connection_name)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
      )
      .bind(
        id,
        input.userId,
        siteId,
        grant ? JSON.stringify(grant) : null,
        name,
        tokenHash,
        scopes.join(" "),
        input.clientId ?? null,
        now,
        approvedAt ?? null,
        connectionName ?? null,
        ...(input.grant
          ? [grantRevisions(input.grant), input.userId]
          : [siteId, input.userId, revision, revision]),
      )
      .run();
    if (result.meta.changes !== 1) throw new TokenSiteChangedError();

    return {
      plaintext,
      record: {
        id,
        userId: input.userId,
        siteId,
        ...(grant && { grant }),
        name,
        scopes,
        clientId: input.clientId ?? null,
        approvedAt,
        connectionName,
        createdAt: now,
        lastUsedAt: null,
        revokedAt: null,
      },
    };
  }

  async listByUser(userId: string, kind: "manual" | "connected"): Promise<AccessTokenRecord[]> {
    const filter =
      kind === "manual" ? "client_id IS NULL" : "client_id IS NOT NULL AND revoked_at IS NULL";
    const { results } = await this.db
      .prepare(
        `SELECT ${TOKEN_COLS} FROM access_tokens WHERE user_id = ? AND ${filter} ORDER BY created_at DESC, id`,
      )
      .bind(userId)
      .all<AccessTokenRow>();
    return results.map(mapTokenRow);
  }

  async findByIdForUser(id: string, userId: string): Promise<AccessTokenRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${TOKEN_COLS} FROM access_tokens WHERE id = ? AND user_id = ?`)
      .bind(id, userId)
      .first<AccessTokenRow>();
    return row ? mapTokenRow(row) : null;
  }

  async findActiveByPlaintext(plaintext: string): Promise<AccessTokenRecord | null> {
    const tokenHash = await sha256Hex(plaintext);
    const row = await this.db
      .prepare(
        `SELECT ${TOKEN_COLS} FROM access_tokens WHERE token_hash = ? AND revoked_at IS NULL`,
      )
      .bind(tokenHash)
      .first<AccessTokenRow>();
    return row ? mapTokenRow(row) : null;
  }

  async renameConnection(id: string, userId: string, name: string | null): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE access_tokens SET connection_name = ?
         WHERE id = ? AND user_id = ? AND client_id IS NOT NULL AND revoked_at IS NULL`,
      )
      .bind(name, id, userId)
      .run();
    return result.meta.changes === 1;
  }

  async revoke(id: string, userId: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        "UPDATE access_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
      )
      .bind(now, id, userId)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async revokeByPlaintext(plaintext: string): Promise<boolean> {
    const tokenHash = await sha256Hex(plaintext);
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        "UPDATE access_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
      )
      .bind(now, tokenHash)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async delete(id: string, userId: string): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM access_tokens WHERE id = ? AND user_id = ?")
      .bind(id, userId)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async touchLastUsed(id: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare("UPDATE access_tokens SET last_used_at = ? WHERE id = ?")
      .bind(now, id)
      .run();
  }
}
