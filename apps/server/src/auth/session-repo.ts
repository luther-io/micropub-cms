import { randomBase64Url, randomHex, sha256Hex } from "../crypto";

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreateSessionInput {
  userId: string;
  ttlSeconds: number;
}

export interface SessionRepository {
  createSession(input: CreateSessionInput): Promise<{ record: SessionRecord; token: string }>;
  findActiveByToken(token: string): Promise<SessionRecord | null>;
  revokeByToken(token: string): Promise<boolean>;
  revokeAllForUser(userId: string): Promise<number>;
}

interface SessionRow {
  id: string;
  user_id: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

function mapSessionRow(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

const SESSION_COLS = "id, user_id, expires_at, revoked_at, created_at";

export class D1SessionRepository implements SessionRepository {
  constructor(private readonly db: D1Database) {}

  async createSession(
    input: CreateSessionInput,
  ): Promise<{ record: SessionRecord; token: string }> {
    const id = randomHex(12);
    const token = randomBase64Url(32);
    const tokenHash = await sha256Hex(token);
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + input.ttlSeconds * 1000).toISOString();

    await this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(id, input.userId, tokenHash, expiresAt, createdAt)
      .run();

    return {
      token,
      record: {
        id,
        userId: input.userId,
        expiresAt,
        revokedAt: null,
        createdAt,
      },
    };
  }

  async findActiveByToken(token: string): Promise<SessionRecord | null> {
    if (!token) return null;
    const tokenHash = await sha256Hex(token);
    const now = new Date().toISOString();

    const row = await this.db
      .prepare(
        `SELECT ${SESSION_COLS}
         FROM sessions
         WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?
         LIMIT 1`,
      )
      .bind(tokenHash, now)
      .first<SessionRow>();

    return row ? mapSessionRow(row) : null;
  }

  async revokeByToken(token: string): Promise<boolean> {
    if (!token) return false;
    const tokenHash = await sha256Hex(token);
    const now = new Date().toISOString();

    const res = await this.db
      .prepare(
        `UPDATE sessions
         SET revoked_at = ?
         WHERE token_hash = ? AND revoked_at IS NULL`,
      )
      .bind(now, tokenHash)
      .run();

    return (res.meta.changes ?? 0) > 0;
  }

  async revokeAllForUser(userId: string): Promise<number> {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        `UPDATE sessions
         SET revoked_at = ?
         WHERE user_id = ? AND revoked_at IS NULL`,
      )
      .bind(now, userId)
      .run();

    return res.meta.changes ?? 0;
  }
}
