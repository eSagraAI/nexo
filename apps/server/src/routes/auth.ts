import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { all, get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import { type AppDeps, parseBody, requireUser } from '../http.js'
import {
  clearExpiredSessions,
  createSession,
  destroySession,
  hashPassword,
  pickAvatarColor,
  SESSION_COOKIE,
  sessionCookieOptions,
  verifyPassword,
} from '../security.js'
import {
  getUserById,
  getWorkspaceByInvite,
  listWorkspaceSummaries,
  toUser,
  toUserSummary,
  type UserRow,
} from '../store.js'
import { createWorkspaceRecords, joinWorkspaceRecords } from '../workspace-service.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const credentialsSchema = z.object({
  name: z.string().trim().min(1, 'Escribe tu nombre.').max(60, 'El nombre es demasiado largo.'),
  email: z.string().trim().min(3, 'Escribe tu correo.').max(254, 'El correo es demasiado largo.'),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres.')
    .max(200, 'La contraseña es demasiado larga.'),
  inviteCode: z.string().trim().max(32, 'La invitación no es válida.').optional(),
})

const loginSchema = z.object({
  email: z.string().trim().min(1, 'Escribe tu correo.').max(254),
  password: z
    .string()
    .min(1, 'Escribe tu contraseña.')
    .max(200, 'La contraseña es demasiado larga.'),
})

const profileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Escribe tu nombre.')
    .max(60, 'El nombre es demasiado largo.')
    .optional(),
  title: z.string().trim().max(80, 'El cargo es demasiado largo.').optional(),
  statusEmoji: z.string().trim().max(8, 'Elige un emoji más corto.').optional(),
  statusText: z.string().trim().max(60, 'El estado es demasiado largo.').optional(),
})

const authRateLimit = { rateLimit: { max: 40, timeWindow: '1 minute' as const } }

export function registerAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config, hub } = deps

  app.post('/api/auth/register', { config: authRateLimit }, async (request, reply) => {
    const input = parseBody(credentialsSchema, request.body)
    const email = input.email.toLowerCase()
    if (!EMAIL_PATTERN.test(email)) throw new HttpError(400, 'Escribe un correo válido.')
    const existing = get<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', email)
    if (existing) throw new HttpError(409, 'Ya existe una cuenta con ese correo.')

    const inviteCode = input.inviteCode?.trim().toUpperCase() ?? ''
    let invitedWorkspace = null
    if (inviteCode) {
      invitedWorkspace = getWorkspaceByInvite(db, inviteCode) ?? null
      if (!invitedWorkspace) throw new HttpError(400, 'La invitación no es válida o ha caducado.')
    }

    const now = new Date().toISOString()
    const userId = randomUUID()
    const firstName = (input.name.split(/\s+/)[0] ?? input.name).slice(0, 40)
    const passwordHash = hashPassword(input.password)

    tx(db, () => {
      run(
        db,
        `INSERT INTO users (id, email, name, title, status_emoji, status_text, avatar_color, password_hash, created_at)
         VALUES (?, ?, ?, '', '', '', ?, ?, ?)`,
        userId,
        email,
        input.name,
        pickAvatarColor(email),
        passwordHash,
        now,
      )
      if (invitedWorkspace) {
        joinWorkspaceRecords(db, invitedWorkspace.id, userId)
      } else {
        createWorkspaceRecords(
          db,
          { id: userId, name: input.name },
          `Espacio de ${firstName}`,
          'Un rincón tranquilo para conversar y avanzar.',
        )
      }
    })

    clearExpiredSessions(db)
    const session = createSession(db, userId, config.sessionTtlDays)
    reply.setCookie(SESSION_COOKIE, session.token, sessionCookieOptions(config, session.maxAge))
    const userRow = getUserById(db, userId)
    if (!userRow) throw new HttpError(500, 'No se pudo crear la cuenta.')
    if (invitedWorkspace) {
      hub.emitToWorkspace(invitedWorkspace.id, { type: 'workspace.refresh' })
    }
    reply.code(201)
    return {
      me: {
        user: toUser(userRow),
        workspaces: listWorkspaceSummaries(db, userId),
      },
    }
  })

  app.post('/api/auth/login', { config: authRateLimit }, async (request, reply) => {
    const input = parseBody(loginSchema, request.body)
    const email = input.email.toLowerCase()
    const userRow = get<UserRow>(db, 'SELECT * FROM users WHERE email = ?', email)
    if (
      !userRow ||
      userRow.is_agent === 1 ||
      !verifyPassword(input.password, userRow.password_hash)
    ) {
      throw new HttpError(401, 'Correo o contraseña incorrectos.')
    }
    clearExpiredSessions(db)
    const session = createSession(db, userRow.id, config.sessionTtlDays)
    reply.setCookie(SESSION_COOKIE, session.token, sessionCookieOptions(config, session.maxAge))
    return {
      me: {
        user: toUser(userRow),
        workspaces: listWorkspaceSummaries(db, userRow.id),
      },
    }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE]
    if (token) destroySession(db, token)
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return { ok: true }
  })

  app.get('/api/me', async (request) => {
    const user = requireUser(request, db)
    return {
      user: toUser(user),
      workspaces: listWorkspaceSummaries(db, user.id),
    }
  })

  app.patch('/api/me', async (request) => {
    const user = requireUser(request, db)
    const input = parseBody(profileSchema, request.body)
    const next = {
      name: input.name ?? user.name,
      title: input.title ?? user.title,
      statusEmoji: input.statusEmoji ?? user.status_emoji,
      statusText: input.statusText ?? user.status_text,
    }
    run(
      db,
      'UPDATE users SET name = ?, title = ?, status_emoji = ?, status_text = ? WHERE id = ?',
      next.name,
      next.title,
      next.statusEmoji,
      next.statusText,
      user.id,
    )
    const updated = getUserById(db, user.id)
    if (!updated) throw new HttpError(500, 'No se pudo actualizar el perfil.')
    const workspaceRows = all<{ workspace_id: string }>(
      db,
      'SELECT workspace_id FROM workspace_members WHERE user_id = ?',
      user.id,
    )
    const summary = toUserSummary(updated)
    for (const row of workspaceRows) {
      hub.emitToWorkspace(row.workspace_id, { type: 'member.updated', user: summary })
    }
    return {
      user: toUser(updated),
      workspaces: listWorkspaceSummaries(db, user.id),
    }
  })
}
