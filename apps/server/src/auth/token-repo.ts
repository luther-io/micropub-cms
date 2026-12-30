import { randomHex, sha256Hex } from "../crypto";

export interface AccessTokenRecord {
  id: string;
  userId: string;
  siteId: string | null;
  name: string;
  scopes: string[];
  clientId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export type PinnedAccessTokenRecord = AccessTokenRecord & { siteId: string };

export interface MintTokenInput {
  userId: string;
  siteId: string;
  siteAuthRevision?: number;
  name: string;
  scopes: string[];
  clientId?: string | null;
}

export class TokenSiteChangedError extends Error {
  constructor() {
    super("The Site changed before the token could be issued.");
  }
}

export interface TokenRepository {
  mintToken(input: MintTokenInput): Promise<{ record: AccessTokenRecord; plaintext: string }>;
  listByUser(userId: string): Promise<AccessTokenRecord[]>;
  findByIdForUser(id: string, userId: string): Promise<AccessTokenRecord | null>;
  findActiveByPlaintext(plaintext: string): Promise<AccessTokenRecord | null>;
  revoke(id: string, userId: string): Promise<boolean>;
  revokeByPlaintext(plaintext: string): Promise<boolean>;
  delete(id: string, userId: string): Promise<boolean>;
  touchLastUsed(id: string): Promise<void>;
}

interface AccessTokenRow {
  id: string;
  user_id: string;
  site_id: string | null;
  name: string;
  scopes: string;
  client_id: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface TokenScopeDefinition {
  readonly value: string;
  readonly description: string;
}

export const TOKEN_SCOPES: readonly TokenScopeDefinition[] = [
  { value: "create", description: "Create new posts" },
  { value: "update", description: "Edit existing posts" },
  { value: "delete", description: "Soft-delete and restore posts" },
  { value: "media", description: "Upload and list media assets" },
  { value: "read", description: "Read posts (q=source), config, and categories" },
  { value: "draft", description: "Read and save draft posts, and read private posts" },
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
  return {
    id: row.id,
    userId: row.user_id,
    siteId: row.site_id,
    name: row.name,
    scopes: normalizeScopes(row.scopes),
    clientId: row.client_id,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

const TOKEN_COLS = `id, user_id, site_id, name, scopes, client_id, created_at, last_used_at, revoked_at`;

export class D1TokenRepository implements TokenRepository {
  constructor(private readonly db: D1Database) {}

  async mintToken(
    input: MintTokenInput,
  ): Promise<{ record: AccessTokenRecord; plaintext: string }> {
    const name = input.name.trim();
    const siteId = input.siteId?.trim();
    if (!siteId) {
      throw new Error("Token site is required");
    }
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

    const siteAuthRevision = input.siteAuthRevision ?? null;
    const result = await this.db
      .prepare(
        `INSERT INTO access_tokens (id, user_id, site_id, name, token_hash, scopes, client_id, created_at)
         SELECT ?, user_id, id, ?, ?, ?, ?, ? FROM sites
         WHERE id = ? AND user_id = ? AND (? IS NULL OR auth_revision = ?)`,
      )
      .bind(
        id,
        name,
        tokenHash,
        scopes.join(" "),
        input.clientId ?? null,
        now,
        siteId,
        input.userId,
        siteAuthRevision,
        siteAuthRevision,
      )
      .run();
    if (result.meta.changes !== 1) throw new TokenSiteChangedError();

    return {
      plaintext,
      record: {
        id,
        userId: input.userId,
        siteId,
        name,
        scopes,
        clientId: input.clientId ?? null,
        createdAt: now,
        lastUsedAt: null,
        revokedAt: null,
      },
    };
  }

  async listByUser(userId: string): Promise<AccessTokenRecord[]> {
    const { results } = await this.db
      .prepare(`SELECT ${TOKEN_COLS} FROM access_tokens WHERE user_id = ? ORDER BY created_at DESC`)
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
