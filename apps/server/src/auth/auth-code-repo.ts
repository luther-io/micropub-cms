import { randomBase64Url, sha256Hex } from "../crypto";

export interface AuthCodeRecord {
  codeHash: string;
  userId: string;
  siteId: string | null;
  siteAuthRevision: number | null;
  clientId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  me: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface CreateAuthCodeInput {
  userId: string;
  siteId: string;
  siteAuthRevision: number;
  clientId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  me: string;
  ttlSeconds?: number;
}

export interface AuthCodeRepository {
  createCode(input: CreateAuthCodeInput): Promise<{ code: string; expiresAt: string } | null>;
  consumeCode(code: string): Promise<AuthCodeRecord | null>;
}

interface AuthCodeRow {
  code_hash: string;
  user_id: string;
  site_id: string | null;
  site_auth_revision: number | null;
  client_id: string;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  code_challenge_method: string;
  me: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

function mapAuthCodeRow(row: AuthCodeRow): AuthCodeRecord {
  return {
    codeHash: row.code_hash,
    userId: row.user_id,
    siteId: row.site_id,
    siteAuthRevision: row.site_auth_revision,
    clientId: row.client_id,
    redirectUri: row.redirect_uri,
    scope: row.scope,
    codeChallenge: row.code_challenge,
    codeChallengeMethod: row.code_challenge_method,
    me: row.me,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    createdAt: row.created_at,
  };
}

export class D1AuthCodeRepository implements AuthCodeRepository {
  constructor(private readonly db: D1Database) {}

  async createCode(
    input: CreateAuthCodeInput,
  ): Promise<{ code: string; expiresAt: string } | null> {
    const code = randomBase64Url(24);
    const codeHash = await sha256Hex(code);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (input.ttlSeconds ?? 600) * 1000).toISOString();

    const result = await this.db
      .prepare(
        `INSERT INTO auth_codes (
          code_hash, user_id, site_id, site_auth_revision, client_id, redirect_uri, scope,
          code_challenge, code_challenge_method, me, expires_at, created_at
        )
        SELECT ?, user_id, id, auth_revision, ?, ?, ?, ?, ?, ?, ?, ?
          FROM sites WHERE id = ? AND user_id = ? AND auth_revision = ?`,
      )
      .bind(
        codeHash,
        input.clientId,
        input.redirectUri,
        input.scope,
        input.codeChallenge,
        input.codeChallengeMethod,
        input.me,
        expiresAt,
        now.toISOString(),
        input.siteId,
        input.userId,
        input.siteAuthRevision,
      )
      .run();

    return result.meta.changes === 1 ? { code, expiresAt } : null;
  }

  async consumeCode(code: string): Promise<AuthCodeRecord | null> {
    const codeHash = await sha256Hex(code);
    const nowIso = new Date().toISOString();

    const row = await this.db
      .prepare(
        `SELECT code_hash, user_id, site_id, site_auth_revision, client_id, redirect_uri, scope,
                code_challenge, code_challenge_method, me, expires_at, used_at, created_at
         FROM auth_codes
         WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
      )
      .bind(codeHash, nowIso)
      .first<AuthCodeRow>();

    if (!row) return null;

    const updateRes = await this.db
      .prepare(
        `UPDATE auth_codes
         SET used_at = ?
         WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
      )
      .bind(nowIso, codeHash, nowIso)
      .run();

    if ((updateRes.meta.changes ?? 0) !== 1) {
      return null;
    }

    return mapAuthCodeRow({ ...row, used_at: nowIso });
  }
}
