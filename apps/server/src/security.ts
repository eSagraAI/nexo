import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { AppConfig } from './config.js'
import { type Db, get, run } from './db.js'
import type { UserRow } from './store.js'

export const SESSION_COOKIE = 'nexo_session'

const AVATAR_COLORS = [
  '#2f8f7a',
  '#d07a4a',
  '#5b7fc7',
  '#b05d8f',
  '#b58a2f',
  '#3f8ea6',
  '#7a6bc9',
  '#c05a5a',
]

export function pickAvatarColor(seed: string): string {
  let hash = 0
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] ?? AVATAR_COLORS[0] ?? '#2f8f7a'
}

export function hashPassword(plain: string): string {
  const salt = randomBytes(16)
  const derived = scryptSync(plain, salt, 64)
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const saltHex = parts[1]
  const hashHex = parts[2]
  if (!saltHex || !hashHex) return false
  try {
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(hashHex, 'hex')
    const actual = scryptSync(password, salt, expected.length)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

export function createSession(
  db: Db,
  userId: string,
  ttlDays: number,
): { token: string; maxAge: number } {
  const token = randomBytes(32).toString('base64url')
  const tokenHash = hashToken(token)
  const now = new Date()
  const expires = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000)
  run(
    db,
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    tokenHash,
    userId,
    expires.toISOString(),
    now.toISOString(),
  )
  return { token, maxAge: ttlDays * 24 * 60 * 60 }
}

export function destroySession(db: Db, token: string): void {
  run(db, 'DELETE FROM sessions WHERE token_hash = ?', hashToken(token))
}

export function getUserBySessionToken(db: Db, token: string | undefined): UserRow | null {
  if (!token) return null
  const now = new Date().toISOString()
  const row = get<UserRow>(
    db,
    `SELECT u.* FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    hashToken(token),
    now,
  )
  return row ?? null
}

export function clearExpiredSessions(db: Db): void {
  run(db, 'DELETE FROM sessions WHERE expires_at <= ?', new Date().toISOString())
}

export function sessionCookieOptions(
  config: AppConfig,
  maxAge: number,
  secure = config.cookieSecure === true,
) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    maxAge,
  }
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const chunk of header.split(';')) {
    const index = chunk.indexOf('=')
    if (index === -1) continue
    const key = chunk.slice(0, index).trim()
    const value = chunk.slice(index + 1).trim()
    if (key) cookies[key] = decodeURIComponent(value)
  }
  return cookies
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
