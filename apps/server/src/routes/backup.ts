import { createWriteStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { AuthResponse, ImportAvailabilityResponse } from '@nexo/shared'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { logWorkspaceAudit } from '../audit.js'
import { HttpError } from '../errors.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { cookieSecureForRequest } from '../remote.js'
import { createSession, SESSION_COOKIE, sessionCookieOptions } from '../security.js'
import {
  getUserById,
  listWorkspaceSummaries,
  requireWorkspaceAdmin,
  requireWorkspaceMember,
  toUser,
} from '../store.js'
import { createWorkspaceExport, IMPORT_MAX_UPLOAD_BYTES } from '../workspace-export.js'
import { importWorkspace, isImportAvailable } from '../workspace-import.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const importOwnerSchema = z.object({
  name: z.string().trim().min(1, 'Escribe tu nombre.').max(60, 'El nombre es demasiado largo.'),
  email: z.string().trim().min(3, 'Escribe tu correo.').max(254, 'El correo es demasiado largo.'),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres.')
    .max(200, 'La contraseña es demasiado larga.'),
})

export function formatAuditSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isUploadTooLarge(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as {
    code?: string
    statusCode?: number
    message?: string
    cause?: unknown
  }
  if (
    candidate.code === 'FST_REQ_FILE_TOO_LARGE' ||
    candidate.code === 'FST_FILES_LIMIT' ||
    candidate.statusCode === 413
  ) {
    return true
  }
  return isUploadTooLarge(candidate.cause)
}

interface ImportUpload {
  zipPath: string
  tempDir: string
  fields: Record<string, string>
}

async function readImportUpload(request: FastifyRequest): Promise<ImportUpload> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-import-zip-'))
  const fields: Record<string, string> = {}
  let zipPath: string | null = null
  let fileSeen = false
  try {
    let iterator: Awaited<ReturnType<FastifyRequest['parts']>>
    try {
      iterator = request.parts({
        limits: {
          fileSize: IMPORT_MAX_UPLOAD_BYTES,
          files: 1,
          fields: 12,
          parts: 20,
          fieldSize: 10_000,
        },
      })
    } catch (error) {
      if (isUploadTooLarge(error)) {
        throw new HttpError(413, 'El archivo ZIP supera el tamaño máximo permitido.')
      }
      throw new HttpError(400, 'Envía la copia como formulario con un archivo ZIP.')
    }
    for await (const part of iterator) {
      if (part.type === 'file') {
        if (fileSeen || part.fieldname !== 'file') {
          part.file.resume()
          throw new HttpError(400, 'Envía exactamente un archivo ZIP en el campo «file».')
        }
        fileSeen = true
        zipPath = path.join(tempDir, 'import.zip')
        try {
          await pipeline(part.file, createWriteStream(zipPath))
        } catch (error) {
          if (isUploadTooLarge(error)) {
            throw new HttpError(
              413,
              `El archivo ZIP supera el límite de ${Math.round(IMPORT_MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
            )
          }
          throw error
        }
        if (part.file.truncated) {
          throw new HttpError(
            413,
            `El archivo ZIP supera el límite de ${Math.round(IMPORT_MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
          )
        }
        const stat = await fs.stat(zipPath)
        if (stat.size > IMPORT_MAX_UPLOAD_BYTES) {
          throw new HttpError(
            413,
            `El archivo ZIP supera el límite de ${Math.round(IMPORT_MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
          )
        }
      } else if (part.type === 'field') {
        if (typeof part.value !== 'string') {
          throw new HttpError(400, 'Los datos del formulario no son válidos.')
        }
        if (Object.keys(fields).length >= 12 || part.value.length > 10_000) {
          throw new HttpError(400, 'Los datos del formulario son demasiado grandes.')
        }
        fields[part.fieldname] = part.value
      }
    }
    if (!zipPath) throw new HttpError(400, 'No se recibió ningún archivo ZIP.')
    return { zipPath, tempDir, fields }
  } catch (error) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
    if (isUploadTooLarge(error)) {
      throw new HttpError(
        413,
        `El archivo ZIP supera el límite de ${Math.round(IMPORT_MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      )
    }
    throw error
  }
}

export function registerBackupRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config, hub, backups, now } = deps

  const audit = (
    actor: { id: string; name: string },
    workspaceId: string,
    type: string,
    summary: string,
    data?: Record<string, unknown>,
  ) => {
    logWorkspaceAudit(
      db,
      {
        workspaceId,
        actorId: actor.id,
        actorName: actor.name,
        type,
        summary,
        data,
      },
      now().toISOString(),
    )
  }

  app.get('/api/workspaces/:id/admin/backups', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    return backups.status()
  })

  app.post('/api/workspaces/:id/admin/backups', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    try {
      const run = await backups.run('manual', { id: user.id, name: user.name })
      audit(
        user,
        workspaceId,
        'backup.created',
        `Creó una copia de seguridad manual (${formatAuditSize(run.sizeBytes)}).`,
        { backupName: run.backupName, sizeBytes: run.sizeBytes, durationMs: run.durationMs },
      )
      reply.code(201)
      return { run }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo crear la copia.'
      audit(user, workspaceId, 'backup.failed', `Falló una copia de seguridad manual: ${message}`, {
        error: message,
      })
      throw error
    }
  })

  app.get('/api/workspaces/:id/export', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const membership = requireWorkspaceMember(db, workspaceId, user.id)
    if (membership.role !== 'owner') {
      throw new HttpError(403, 'Solo el propietario puede exportar el espacio.', 'OWNER_ONLY')
    }
    const result = createWorkspaceExport({ db, config, now }, workspaceId)
    audit(user, workspaceId, 'workspace.exported', 'Exportó el espacio en un archivo ZIP.', {
      workspaceId,
    })
    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="${result.filename}"`)
      .header('Cache-Control', 'no-store')
    return reply.send(result.stream)
  })

  app.get('/api/import/available', async () => {
    const response: ImportAvailabilityResponse = { available: isImportAvailable(db) }
    return response
  })

  app.post(
    '/api/import',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!isImportAvailable(db)) {
        throw new HttpError(
          409,
          'Solo se puede importar en una instalación vacía, sin usuarios ni espacios.',
          'NOT_EMPTY',
        )
      }
      const upload = await readImportUpload(request)
      try {
        const rawInput = parseBody(importOwnerSchema, upload.fields)
        if (!EMAIL_PATTERN.test(rawInput.email.toLowerCase())) {
          throw new HttpError(400, 'Escribe un correo válido.')
        }
        const result = await importWorkspace(
          { db, config, now },
          {
            zipPath: upload.zipPath,
            ownerName: rawInput.name,
            ownerEmail: rawInput.email.toLowerCase(),
            ownerPassword: rawInput.password,
          },
        )
        const session = createSession(db, result.userId, config.sessionTtlDays)
        reply.setCookie(
          SESSION_COOKIE,
          session.token,
          sessionCookieOptions(config, session.maxAge, cookieSecureForRequest(config, request)),
        )
        const userRow = getUserById(db, result.userId)
        if (!userRow) throw new HttpError(500, 'No se pudo abrir la sesión tras importar.')
        hub.emitToWorkspace(result.workspaceId, { type: 'workspace.refresh' })
        reply.code(201)
        const response: AuthResponse = {
          me: {
            user: toUser(userRow),
            workspaces: listWorkspaceSummaries(db, result.userId),
          },
        }
        return response
      } finally {
        await fs.rm(upload.tempDir, { recursive: true, force: true }).catch(() => undefined)
      }
    },
  )
}
