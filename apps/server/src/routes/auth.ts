import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AVATAR_MAX_BYTES, STATUS_TEXT_MAX_LENGTH, USER_BIO_MAX_LENGTH } from '@nexo/shared'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { logWorkspaceAudit } from '../audit.js'
import { all, get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { detectImageMime } from '../images.js'
import { cookieSecureForRequest } from '../remote.js'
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
import { IMPORTED_PASSWORD_HASH } from '../source-import-format.js'
import {
  getUserById,
  listWorkspaceSummaries,
  toUser,
  toUserSummary,
  type UserRow,
} from '../store.js'
import {
  consumeInvite,
  createWorkspaceRecords,
  joinWorkspaceRecords,
  resolveInvite,
} from '../workspace-service.js'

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

const appearanceSchema = z.object({
  theme: z
    .enum(['system', 'light', 'dark', 'contrast', 'nexo'], {
      message: 'Elige un tema válido.',
    })
    .optional(),
  accent: z
    .enum(['coral', 'forest', 'gold', 'violet'], {
      message: 'Elige un acento válido.',
    })
    .optional(),
  density: z
    .enum(['comfortable', 'compact'], {
      message: 'Elige una densidad válida.',
    })
    .optional(),
  chatFontSize: z
    .enum(['small', 'medium', 'large'], {
      message: 'Elige un tamaño de letra válido.',
    })
    .optional(),
})

const profileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Escribe tu nombre.')
    .max(60, 'El nombre es demasiado largo.')
    .optional(),
  title: z.string().trim().max(80, 'El cargo es demasiado largo.').optional(),
  bio: z
    .string()
    .trim()
    .max(USER_BIO_MAX_LENGTH, `La biografía puede tener hasta ${USER_BIO_MAX_LENGTH} caracteres.`)
    .optional(),
  statusEmoji: z.string().trim().max(8, 'Elige un emoji más corto.').optional(),
  statusText: z
    .string()
    .trim()
    .max(
      STATUS_TEXT_MAX_LENGTH,
      `El estado puede tener hasta ${STATUS_TEXT_MAX_LENGTH} caracteres.`,
    )
    .optional(),
  statusExpiresAt: z.string().trim().max(40).nullable().optional(),
})

const authRateLimit = { rateLimit: { max: 40, timeWindow: '1 minute' as const } }

function isUploadTooLarge(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: string; statusCode?: number }
  return (
    candidate.code === 'FST_REQ_FILE_TOO_LARGE' ||
    candidate.code === 'FST_FILES_LIMIT' ||
    candidate.statusCode === 413
  )
}

function safeRemoveAvatar(dir: string, key: string | null): void {
  if (!key) return
  const root = path.resolve(dir)
  const target = path.resolve(root, key)
  if (!target.startsWith(`${root}${path.sep}`)) return
  rmSync(target, { force: true })
}

function parseStatusExpiry(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(400, 'La fecha de caducidad del estado no es válida.')
  }
  return parsed.toISOString()
}

async function readAvatarUpload(request: FastifyRequest): Promise<Buffer> {
  let part: Awaited<ReturnType<FastifyRequest['file']>>
  try {
    part = await request.file()
  } catch (error) {
    if (isUploadTooLarge(error)) throw new HttpError(413, 'La foto supera el límite de 2 MB.')
    throw error
  }
  if (!part) throw new HttpError(400, 'No se recibió ninguna imagen.')
  let buffer: Buffer
  try {
    buffer = await part.toBuffer()
  } catch (error) {
    if (isUploadTooLarge(error)) throw new HttpError(413, 'La foto supera el límite de 2 MB.')
    throw error
  }
  if (buffer.length === 0) throw new HttpError(400, 'El archivo está vacío.')
  return buffer
}

export function registerAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config, hub, now } = deps

  const announceProfile = (updated: UserRow) => {
    const workspaceRows = all<{ workspace_id: string }>(
      db,
      'SELECT workspace_id FROM workspace_members WHERE user_id = ? AND suspended_at IS NULL',
      updated.id,
    )
    const summary = toUserSummary(updated)
    for (const row of workspaceRows) {
      hub.emitToWorkspace(row.workspace_id, { type: 'member.updated', user: summary })
    }
  }

  app.post('/api/auth/register', { config: authRateLimit }, async (request, reply) => {
    const input = parseBody(credentialsSchema, request.body)
    const email = input.email.toLowerCase()
    if (!EMAIL_PATTERN.test(email)) throw new HttpError(400, 'Escribe un correo válido.')
    const existing = get<UserRow>(db, 'SELECT * FROM users WHERE email = ?', email)
    const claimableImported = existing?.password_hash === IMPORTED_PASSWORD_HASH
    if (existing && !claimableImported) {
      throw new HttpError(409, 'Ya existe una cuenta con ese correo.')
    }

    const inviteCode = input.inviteCode?.trim().toUpperCase() ?? ''
    let resolvedInvite: ReturnType<typeof resolveInvite>
    if (inviteCode) {
      resolvedInvite = resolveInvite(db, inviteCode, now())
      if (!resolvedInvite) throw new HttpError(400, 'La invitación no es válida o ha caducado.')
    }
    const claimingImported = Boolean(existing && claimableImported && resolvedInvite)
    if (existing && !claimingImported) {
      throw new HttpError(
        409,
        'Esta cuenta pertenece a un perfil importado. Usa una invitación del espacio para activarla.',
        'IMPORTED_ACCOUNT',
      )
    }

    const nowIso = now().toISOString()
    const userId = existing && claimingImported ? existing.id : randomUUID()
    const firstName = (input.name.split(/\s+/)[0] ?? input.name).slice(0, 40)
    const passwordHash = hashPassword(input.password)

    tx(db, () => {
      if (claimingImported) {
        run(
          db,
          'UPDATE users SET name = ?, password_hash = ? WHERE id = ?',
          input.name,
          passwordHash,
          userId,
        )
      } else {
        run(
          db,
          `INSERT INTO users (id, email, name, title, status_emoji, status_text, avatar_color, password_hash, created_at)
           VALUES (?, ?, ?, '', '', '', ?, ?, ?)`,
          userId,
          email,
          input.name,
          pickAvatarColor(email),
          passwordHash,
          nowIso,
        )
      }
      if (resolvedInvite) {
        if (!resolvedInvite) throw new HttpError(400, 'La invitación no es válida o ha caducado.')
        if (!consumeInvite(db, resolvedInvite.invite.id, now())) {
          throw new HttpError(400, 'La invitación no es válida o ha caducado.')
        }
        joinWorkspaceRecords(db, resolvedInvite.workspace.id, userId)
        logWorkspaceAudit(
          db,
          {
            workspaceId: resolvedInvite.workspace.id,
            actorId: userId,
            actorName: input.name,
            type: 'invite.accepted',
            summary: claimingImported
              ? `${input.name} activó su perfil importado y se unió al espacio con una invitación.`
              : `${input.name} se unió al espacio con una invitación.`,
            data: { inviteId: resolvedInvite.invite.id, claimedImported: claimingImported },
          },
          nowIso,
        )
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
    reply.setCookie(
      SESSION_COOKIE,
      session.token,
      sessionCookieOptions(config, session.maxAge, cookieSecureForRequest(config, request)),
    )
    const userRow = getUserById(db, userId)
    if (!userRow) throw new HttpError(500, 'No se pudo crear la cuenta.')
    if (resolvedInvite) {
      hub.emitToWorkspace(resolvedInvite.workspace.id, { type: 'workspace.refresh' })
    }
    if (claimingImported) announceProfile(userRow)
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
    reply.setCookie(
      SESSION_COOKIE,
      session.token,
      sessionCookieOptions(config, session.maxAge, cookieSecureForRequest(config, request)),
    )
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
    reply.clearCookie(SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: cookieSecureForRequest(config, request),
    })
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
    const nextName = input.name ?? user.name
    const nextTitle = input.title ?? user.title
    const nextBio = input.bio ?? user.bio
    const nextStatusEmoji = input.statusEmoji ?? user.status_emoji
    const nextStatusText = input.statusText ?? user.status_text
    const statusChanged = input.statusEmoji !== undefined || input.statusText !== undefined
    let nextExpiry: string | null
    if (input.statusExpiresAt !== undefined) {
      nextExpiry = parseStatusExpiry(input.statusExpiresAt)
    } else if (statusChanged) {
      nextExpiry = null
    } else {
      nextExpiry = user.status_expires_at
    }
    if (!nextStatusEmoji && !nextStatusText) nextExpiry = null
    run(
      db,
      `UPDATE users
       SET name = ?, title = ?, bio = ?, status_emoji = ?, status_text = ?, status_expires_at = ?
       WHERE id = ?`,
      nextName,
      nextTitle,
      nextBio,
      nextStatusEmoji,
      nextStatusText,
      nextExpiry,
      user.id,
    )
    const updated = getUserById(db, user.id)
    if (!updated) throw new HttpError(500, 'No se pudo actualizar el perfil.')
    announceProfile(updated)
    return {
      user: toUser(updated),
      workspaces: listWorkspaceSummaries(db, user.id),
    }
  })

  app.patch('/api/me/appearance', async (request) => {
    const user = requireUser(request, db)
    const input = parseBody(appearanceSchema, request.body ?? {})
    run(
      db,
      `UPDATE users
       SET appearance_theme = ?, appearance_accent = ?, appearance_density = ?, appearance_chat_font = ?
       WHERE id = ?`,
      input.theme ?? user.appearance_theme,
      input.accent ?? user.appearance_accent,
      input.density ?? user.appearance_density,
      input.chatFontSize ?? user.appearance_chat_font,
      user.id,
    )
    const updated = getUserById(db, user.id)
    if (!updated) throw new HttpError(500, 'No se pudo guardar la apariencia.')
    return { user: toUser(updated) }
  })

  app.post('/api/me/avatar', async (request) => {
    const user = requireUser(request, db)
    const buffer = await readAvatarUpload(request)
    if (buffer.length > AVATAR_MAX_BYTES) {
      throw new HttpError(413, 'La foto supera el límite de 2 MB.')
    }
    const mime = detectImageMime(buffer)
    if (!mime) throw new HttpError(400, 'Usa una imagen PNG, JPG, GIF o WebP.')
    const dir = path.join(config.uploadsDir, 'avatars')
    mkdirSync(dir, { recursive: true })
    const key = randomUUID()
    await writeFile(path.join(dir, key), buffer, { flag: 'wx' })
    const timestamp = now().toISOString()
    try {
      run(
        db,
        'UPDATE users SET avatar_key = ?, avatar_mime = ?, avatar_updated_at = ? WHERE id = ?',
        key,
        mime,
        timestamp,
        user.id,
      )
    } catch (error) {
      safeRemoveAvatar(dir, key)
      throw error
    }
    safeRemoveAvatar(dir, user.avatar_key)
    const updated = getUserById(db, user.id)
    if (!updated) throw new HttpError(500, 'No se pudo actualizar la foto.')
    announceProfile(updated)
    return {
      user: toUser(updated),
      workspaces: listWorkspaceSummaries(db, user.id),
    }
  })

  app.delete('/api/me/avatar', async (request) => {
    const user = requireUser(request, db)
    if (user.avatar_key) {
      const timestamp = now().toISOString()
      run(
        db,
        'UPDATE users SET avatar_key = NULL, avatar_mime = NULL, avatar_updated_at = ? WHERE id = ?',
        timestamp,
        user.id,
      )
      safeRemoveAvatar(path.join(config.uploadsDir, 'avatars'), user.avatar_key)
      const updated = getUserById(db, user.id)
      if (updated) announceProfile(updated)
    }
    const fresh = getUserById(db, user.id)
    if (!fresh) throw new HttpError(500, 'No se pudo actualizar la foto.')
    return {
      user: toUser(fresh),
      workspaces: listWorkspaceSummaries(db, user.id),
    }
  })

  app.get('/api/users/:id/avatar', async (request, reply) => {
    const viewer = requireUser(request, db)
    const targetId = param(request, 'id')
    const target = getUserById(db, targetId)
    if (!target || !target.avatar_key || !target.avatar_mime) {
      throw new HttpError(404, 'Foto no encontrada.')
    }
    if (target.id !== viewer.id) {
      const shared = get<{ present: number }>(
        db,
        `SELECT 1 AS present FROM workspace_members a
         JOIN workspace_members b ON b.workspace_id = a.workspace_id
         WHERE a.user_id = ? AND b.user_id = ?
           AND a.suspended_at IS NULL AND b.suspended_at IS NULL
         LIMIT 1`,
        viewer.id,
        target.id,
      )
      if (!shared) throw new HttpError(404, 'Foto no encontrada.')
    }
    const dir = path.resolve(config.uploadsDir, 'avatars')
    const file = path.resolve(dir, target.avatar_key)
    if (!file.startsWith(`${dir}${path.sep}`) || !existsSync(file)) {
      throw new HttpError(404, 'Foto no encontrada.')
    }
    reply
      .header('Content-Type', target.avatar_mime)
      .header('Content-Disposition', 'inline')
      .header('Cache-Control', 'private, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff')
    return reply.send(createReadStream(file))
  })
}
