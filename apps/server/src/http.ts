import type { FastifyRequest } from 'fastify'
import type { AgentManager } from './agents/manager.js'
import type { AutomationEngine } from './automations.js'
import type { BackupManager } from './backups.js'
import type { CallManager } from './calls.js'
import type { AppConfig } from './config.js'
import type { Db } from './db.js'
import { HttpError } from './errors.js'
import type { NotificationEngine } from './notifications.js'
import type { RealtimeHub } from './realtime.js'
import { getUserBySessionToken, SESSION_COOKIE } from './security.js'
import type { UserRow } from './store.js'

export interface AppDeps {
  db: Db
  config: AppConfig
  hub: RealtimeHub
  agents: AgentManager
  calls: CallManager
  automations: AutomationEngine
  notifications: NotificationEngine
  backups: BackupManager
  now: () => Date
}

interface SafeParser<T> {
  safeParse(
    input: unknown,
  ): { success: true; data: T } | { success: false; error: { issues: Array<{ message?: string }> } }
}

export function parseBody<T>(schema: SafeParser<T>, body: unknown): T {
  const result = schema.safeParse(body)
  if (!result.success) {
    throw new HttpError(
      400,
      result.error.issues[0]?.message ?? 'Revisa los datos enviados.',
      'VALIDATION',
    )
  }
  return result.data
}

export function requireUser(request: FastifyRequest, db: Db): UserRow {
  const token = request.cookies[SESSION_COOKIE]
  const user = getUserBySessionToken(db, token)
  if (!user) {
    throw new HttpError(401, 'Inicia sesión para continuar.', 'UNAUTHENTICATED')
  }
  return user
}

export function param(request: FastifyRequest, name: string): string {
  const params = request.params as Record<string, string | undefined>
  const value = params[name]
  if (!value) throw new HttpError(400, 'Falta un dato en la dirección.', 'VALIDATION')
  return value
}

export function numericQuery(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}
