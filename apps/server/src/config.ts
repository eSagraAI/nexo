import fs from 'node:fs'
import path from 'node:path'

export interface AppConfig {
  host: string
  port: number
  dataDir: string
  dbPath: string
  uploadsDir: string
  webDistDir: string
  cookieSecure: boolean
  sessionTtlDays: number
  logger: boolean
  logLevel: string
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

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const env = process.env
  const repoRoot = resolveRepoRoot()
  const dataDir =
    overrides.dataDir ??
    (env.NEXO_DATA_DIR ? path.resolve(env.NEXO_DATA_DIR) : path.join(repoRoot, 'data'))
  const parsedPort = Number(env.PORT ?? 4000)
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 4000
  const logLevel = overrides.logLevel ?? env.LOG_LEVEL ?? 'info'

  return {
    host: overrides.host ?? env.HOST ?? '127.0.0.1',
    port: overrides.port ?? port,
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, 'nexo.db'),
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    webDistDir: overrides.webDistDir ?? path.join(repoRoot, 'apps', 'web', 'dist'),
    cookieSecure: overrides.cookieSecure ?? env.COOKIE_SECURE === 'true',
    sessionTtlDays: overrides.sessionTtlDays ?? 30,
    logger: overrides.logger ?? env.NODE_ENV !== 'test',
    logLevel: LOG_LEVELS.has(logLevel) ? logLevel : 'info',
    turnUrl: overrides.turnUrl ?? env.NEXO_TURN_URL,
    turnUsername: overrides.turnUsername ?? env.NEXO_TURN_USERNAME,
    turnCredential: overrides.turnCredential ?? env.NEXO_TURN_CREDENTIAL,
  }
}
