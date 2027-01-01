import { randomBase64Url, sha256Hex } from "../crypto";
import {
  CURRENT_SITES,
  grantRevisions,
  parseSiteGrant,
  pinnedSite,
  type SiteGrant,
} from "./site-grant";

export interface AuthCodeRecord {
  codeHash: string;
  userId: string;
  grant: SiteGrant;
  connectionName: string | null;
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
  grant: SiteGrant;
  consentId: string;
  connectionName?: string | null;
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
  site_grant: string | null;
  client_id: string;
  connection_name: string | null;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  code_challenge_method: string;
  me: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

function mapAuthCodeRow(row: AuthCodeRow): AuthCodeRecord | null {
  const grant: SiteGrant | null =
    row.site_grant !== null
      ? parseSiteGrant(row.site_grant)
      : row.site_id && row.site_auth_revision !== null
        ? { mode: "selected", sites: [{ id: row.site_id, authRevision: row.site_auth_revision }] }
        : null;
  if (!grant) return null;
  return {
    codeHash: row.code_hash,
    userId: row.user_id,
    grant,
    clientId: row.client_id,
    connectionName: row.connection_name,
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
    const pinned = pinnedSite(input.grant);
    if (!input.grant.sites.length) return null;

    const result = await this.db
      .prepare(
        `INSERT INTO auth_codes (
          code_hash, user_id, site_id, site_auth_revision, client_id, redirect_uri, scope,
          code_challenge, code_challenge_method, me, expires_at, created_at, site_grant, consent_id, connection_name
        )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${CURRENT_SITES} ON CONFLICT(consent_id) DO NOTHING`,
      )
      .bind(
        codeHash,
        input.userId,
        pinned?.id ?? null,
        pinned?.authRevision ?? null,
        input.clientId,
        input.redirectUri,
        input.scope,
        input.codeChallenge,
        input.codeChallengeMethod,
        input.me,
        expiresAt,
        now.toISOString(),
        JSON.stringify(input.grant),
        input.consentId,
        input.connectionName ?? null,
        grantRevisions(input.grant),
        input.userId,
      )
      .run();

    return result.meta.changes === 1 ? { code, expiresAt } : null;
  }

  async consumeCode(code: string): Promise<AuthCodeRecord | null> {
    const codeHash = await sha256Hex(code);
    const nowIso = new Date().toISOString();

    const row = await this.db
      .prepare(
        `UPDATE auth_codes SET used_at = ?
         WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?
         RETURNING code_hash, user_id, site_id, site_auth_revision, site_grant, client_id, connection_name,
                   redirect_uri, scope, code_challenge, code_challenge_method, me, expires_at, used_at, created_at`,
      )
      .bind(nowIso, codeHash, nowIso)
      .first<AuthCodeRow>();

    return row ? mapAuthCodeRow(row) : null;
  }
}
