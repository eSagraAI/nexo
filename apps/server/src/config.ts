import fs from 'node:fs'
import path from 'node:path'
import { isIceServerUrl } from '@nexo/shared'
import {
  type CookieSecureSetting,
  normalizeIp,
  normalizeOrigin,
  normalizePublicUrl,
} from './remote.js'

export interface AppConfig {
  host: string
  port: number
  dataDir: string
  dbPath: string
  uploadsDir: string
  backupDir: string
  /** Cada cuántas horas se hace una copia automática. 0 desactiva las copias automáticas. */
  backupIntervalHours: number
  /** Cuántas copias manuales y automáticas se conservan. */
  backupKeep: number
  webDistDir: string
  /** `auto` marca Secure solo cuando la petición llega por HTTPS real (o tras proxy confiable). */
  cookieSecure: CookieSecureSetting
  sessionTtlDays: number
  logger: boolean
  logLevel: string
  /** IPs o CIDR de proxies cuyas cabeceras reenviadas se aceptan. Vacío = ignorarlas siempre. */
  trustedProxies: string[]
  /** Origen público (https://nexo.example.com) para enlaces de invitación y permanentes. */
  publicUrl?: string
  /** Orígenes cruzados permitidos para la API (además del mismo origen y la URL pública). */
  corsOrigins: string[]
  /** IPs extra (por ejemplo 100.x de Tailscale) que los clientes anuncian como candidatos ICE. */
  iceExtraCandidates: string[]
  turnUrl?: string
  turnUsername?: string
  turnCredential?: string
}

const LOG_LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])

export function resolveRepoRoot(start = process.cwd()): string {
  let dir = path.resolve(start)
  for (let depth = 0; depth < 8; depth += 1) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return path.resolve(start)
}

function loadEnvFile(repoRoot: string): void {
  const envFile = path.join(repoRoot, '.env')
  if (!fs.existsSync(envFile)) return
  try {
    // No sobrescribe variables ya definidas en el entorno.
    process.loadEnvFile(envFile)
  } catch {
    // Un .env ilegible se ignora; remote:check explica cómo corregirlo.
  }
}

export function parseCookieSecure(raw: string | undefined): CookieSecureSetting {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === 'true' || value === '1' || value === 'always') return true
  if (value === 'false' || value === '0' || value === 'never') return false
  return 'auto'
}

function splitList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

function parseOrigins(raw: string | undefined): string[] {
  const origins: string[] = []
  for (const value of splitList(raw)) {
    const origin = normalizeOrigin(value)
    if (origin && !origins.includes(origin)) origins.push(origin)
  }
  return origins
}

function parseIceCandidates(raw: string | undefined): string[] {
  const candidates: string[] = []
  for (const value of splitList(raw)) {
    const candidate = normalizeIp(value) ?? (isIceServerUrl(value) ? value.trim() : null)
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate)
  }
  return candidates
}

function parseBackupIntervalHours(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 24
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) return 24
  return Math.min(value, 24 * 365)
}

function parseBackupKeep(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 7
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) return 7
  return Math.min(value, 365)
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const repoRoot = resolveRepoRoot()
  if (fs.existsSync(path.join(repoRoot, '.env'))) loadEnvFile(repoRoot)
  const env = process.env
  const dataDir =
    overrides.dataDir ??
    (env.NEXO_DATA_DIR ? path.resolve(env.NEXO_DATA_DIR) : path.join(repoRoot, 'data'))
  const parsedPort = Number(env.PORT ?? 4000)
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 4000
  const logLevel = overrides.logLevel ?? env.LOG_LEVEL ?? 'info'
  const publicUrl =
    overrides.publicUrl !== undefined
      ? (normalizePublicUrl(overrides.publicUrl) ?? undefined)
      : (normalizePublicUrl(env.NEXO_PUBLIC_URL) ?? undefined)
  const corsOrigins = overrides.corsOrigins
    ? parseOrigins(overrides.corsOrigins.join(','))
    : parseOrigins(env.NEXO_CORS_ORIGINS)
  const iceExtraCandidates = overrides.iceExtraCandidates
    ? parseIceCandidates(overrides.iceExtraCandidates.join(','))
    : parseIceCandidates(env.NEXO_ICE_EXTRA_CANDIDATES)

  return {
    host: overrides.host ?? env.HOST ?? '127.0.0.1',
    port: overrides.port ?? port,
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, 'nexo.db'),
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    backupDir:
      overrides.backupDir ??
      (env.NEXO_BACKUP_DIR ? path.resolve(env.NEXO_BACKUP_DIR) : path.join(dataDir, 'backups')),
    backupIntervalHours:
      overrides.backupIntervalHours ?? parseBackupIntervalHours(env.NEXO_BACKUP_INTERVAL_HOURS),
    backupKeep: overrides.backupKeep ?? parseBackupKeep(env.NEXO_BACKUP_KEEP),
    webDistDir:
      overrides.webDistDir ??
      (env.NEXO_WEB_DIST_DIR
        ? path.resolve(env.NEXO_WEB_DIST_DIR)
        : path.join(repoRoot, 'apps', 'web', 'dist')),
    cookieSecure: overrides.cookieSecure ?? parseCookieSecure(env.COOKIE_SECURE),
    sessionTtlDays: overrides.sessionTtlDays ?? 30,
    logger: overrides.logger ?? env.NODE_ENV !== 'test',
    logLevel: LOG_LEVELS.has(logLevel) ? logLevel : 'info',
    trustedProxies: overrides.trustedProxies ?? splitList(env.NEXO_TRUSTED_PROXIES),
    publicUrl,
    corsOrigins,
    iceExtraCandidates,
    turnUrl: overrides.turnUrl ?? env.NEXO_TURN_URL,
    turnUsername: overrides.turnUsername ?? env.NEXO_TURN_USERNAME,
    turnCredential: overrides.turnCredential ?? env.NEXO_TURN_CREDENTIAL,
  }
}
