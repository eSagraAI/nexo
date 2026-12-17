import { createWriteStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { AuthResponse, SourceImportProvider, StartSourceImportResponse } from '@nexo/shared'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { HttpError } from '../errors.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { cookieSecureForRequest } from '../remote.js'
import { createSession, SESSION_COOKIE, sessionCookieOptions } from '../security.js'
import { SourceImportManager } from '../source-import.js'
import {
  SOURCE_IMPORT_MAX_JSON_FILES,
  SOURCE_IMPORT_MAX_UPLOAD_BYTES,
  type SourceImportUploadFile,
} from '../source-import-format.js'
import { getUserById, listWorkspaceSummaries, requireWorkspaceAdmin, toUser } from '../store.js'
import { isImportAvailable } from '../workspace-import.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_UPLOAD_MB = Math.round(SOURCE_IMPORT_MAX_UPLOAD_BYTES / (1024 * 1024))

const startEmptySchema = z.object({
  name: z.string().trim().min(1, 'Escribe tu nombre.').max(60, 'El nombre es demasiado largo.'),
  email: z.string().trim().min(3, 'Escribe tu correo.').max(254, 'El correo es demasiado largo.'),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres.')
    .max(200, 'La contraseña es demasiado larga.'),
})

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

function isFilesLimitError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: string; cause?: unknown }
  return candidate.code === 'FST_FILES_LIMIT' || isFilesLimitError(candidate.cause)
}

function tooLargeMessage(): string {
  return `La exportación supera el tamaño máximo permitido (${MAX_UPLOAD_MB} MB).`
}

interface SourceUpload {
  tempDir: string
  files: SourceImportUploadFile[]
  fields: Record<string, string>
}

async function readSourceUpload(request: FastifyRequest): Promise<SourceUpload> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-source-import-'))
  const files: SourceImportUploadFile[] = []
  const fields: Record<string, string> = {}
  try {
    let iterator: Awaited<ReturnType<FastifyRequest['parts']>>
    try {
      iterator = request.parts({
        limits: {
          fileSize: SOURCE_IMPORT_MAX_UPLOAD_BYTES,
          files: SOURCE_IMPORT_MAX_JSON_FILES,
          fields: 8,
          parts: SOURCE_IMPORT_MAX_JSON_FILES + 12,
          fieldSize: 10_000,
        },
      })
    } catch (error) {
      if (isUploadTooLarge(error)) throw new HttpError(413, tooLargeMessage())
      throw new HttpError(400, 'Envía la exportación como formulario con uno o varios archivos.')
    }

    let totalBytes = 0
    for await (const part of iterator) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file' && part.fieldname !== 'files') {
          part.file.resume()
          throw new HttpError(400, 'El campo del archivo no es válido.')
        }
        const originalName = part.filename
          .replace(/\\/g, '/')
          .split('/')
          .pop()
          ?.replace(/\p{Cc}/gu, '')
          .trim()
          .slice(0, 180)
        const diskPath = path.join(tempDir, `upload-${files.length}`)
        try {
          await pipeline(part.file, createWriteStream(diskPath))
        } catch (error) {
          if (isUploadTooLarge(error)) throw new HttpError(413, tooLargeMessage())
          throw error
        }
        if (part.file.truncated) throw new HttpError(413, tooLargeMessage())
        const stat = await fs.stat(diskPath)
        totalBytes += stat.size
        if (totalBytes > SOURCE_IMPORT_MAX_UPLOAD_BYTES) {
          throw new HttpError(413, tooLargeMessage())
        }
        if (stat.size === 0) {
          throw new HttpError(400, `El archivo «${originalName || 'sin nombre'}» está vacío.`)
        }
        files.push({
          diskPath,
          originalName: originalName || `archivo-${files.length + 1}`,
        })
      } else if (part.type === 'field') {
        if (typeof part.value !== 'string') {
          throw new HttpError(400, 'Los datos del formulario no son válidos.')
        }
        if (part.fieldname !== 'provider') {
          throw new HttpError(400, 'El formulario contiene un campo no reconocido.')
        }
        fields[part.fieldname] = part.value
      }
    }
    return { tempDir, files, fields }
  } catch (error) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
    if (isFilesLimitError(error)) {
      throw new HttpError(
        413,
        `Se enviaron demasiados archivos (máximo ${SOURCE_IMPORT_MAX_JSON_FILES}).`,
      )
    }
    if (isUploadTooLarge(error)) throw new HttpError(413, tooLargeMessage())
    throw error
  }
}

function parseProvider(fields: Record<string, string>): SourceImportProvider {
  const parsed = z.enum(['slack', 'discord']).safeParse(fields.provider)
  if (!parsed.success) {
    throw new HttpError(400, 'Elige si la exportación viene de Slack o de Discord.', 'VALIDATION')
  }
  return parsed.data
}

function validateUploadShape(
  provider: SourceImportProvider,
  files: SourceImportUploadFile[],
): void {
  if (files.length === 0) {
    throw new HttpError(400, 'No se recibió ningún archivo.')
  }
  if (provider === 'slack') {
    if (files.length !== 1 || !/\.zip$/i.test(files[0]?.originalName ?? '')) {
      throw new HttpError(
        400,
        'Para importar desde Slack, sube un único archivo ZIP de exportación.',
      )
    }
    return
  }
  const zips = files.filter((file) => /\.zip$/i.test(file.originalName))
  if (zips.length > 1 || (zips.length === 1 && files.length > 1)) {
    throw new HttpError(
      400,
      'Para importar desde Discord, sube un solo ZIP o varios archivos JSON, no ambos.',
    )
  }
  if (zips.length === 1) return
  if (files.length > SOURCE_IMPORT_MAX_JSON_FILES) {
    throw new HttpError(
      400,
      `Se enviaron demasiados archivos JSON (máximo ${SOURCE_IMPORT_MAX_JSON_FILES}).`,
    )
  }
  if (files.some((file) => !/\.json$/i.test(file.originalName))) {
    throw new HttpError(
      400,
      'Los archivos de Discord deben ser .json de DiscordChatExporter o un ZIP que los contenga.',
    )
  }
}

export function registerSourceImportRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config, hub, now } = deps
  const manager = new SourceImportManager({ db, config, hub, now })
  app.addHook('onClose', async () => {
    await manager.close()
  })

  const analyzeHandler = async (
    request: FastifyRequest,
    reply: import('fastify').FastifyReply,
    scope: { kind: 'empty' } | { kind: 'workspace'; workspaceId: string; analyzedBy: string },
  ) => {
    const upload = await readSourceUpload(request)
    let handedOff = false
    try {
      const provider = parseProvider(upload.fields)
      validateUploadShape(provider, upload.files)
      const status = await manager.analyze(scope, provider, upload.tempDir, upload.files)
      handedOff = true
      reply.code(201)
      return status
    } finally {
      if (!handedOff) {
        await fs.rm(upload.tempDir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  app.post(
    '/api/imports/analyze',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!isImportAvailable(db)) {
        throw new HttpError(
          409,
          'Solo se puede importar en una instalación vacía, sin usuarios ni espacios.',
          'NOT_EMPTY',
        )
      }
      return analyzeHandler(request, reply, { kind: 'empty' })
    },
  )

  app.post(
    '/api/workspaces/:id/imports/analyze',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const user = requireUser(request, db)
      const workspaceId = param(request, 'id')
      requireWorkspaceAdmin(db, workspaceId, user.id)
      return analyzeHandler(request, reply, {
        kind: 'workspace',
        workspaceId,
        analyzedBy: user.id,
      })
    },
  )

  app.get('/api/imports/:jobId', async (request) => {
    const jobId = param(request, 'jobId')
    const scope = manager.jobScope(jobId)
    if (!scope) {
      throw new HttpError(404, 'La importación no existe o ha caducado.', 'JOB_NOT_FOUND')
    }
    if (scope.kind === 'workspace') {
      const user = requireUser(request, db)
      requireWorkspaceAdmin(db, scope.workspaceId, user.id)
    }
    const status = manager.getStatus(jobId)
    if (!status) {
      throw new HttpError(404, 'La importación no existe o ha caducado.', 'JOB_NOT_FOUND')
    }
    return status
  })

  app.post(
    '/api/imports/:jobId/start',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const jobId = param(request, 'jobId')
      const scope = manager.jobScope(jobId)
      if (!scope) {
        throw new HttpError(404, 'La importación no existe o ha caducado.', 'JOB_NOT_FOUND')
      }
      if (scope.kind === 'empty') {
        if (!isImportAvailable(db)) {
          throw new HttpError(
            409,
            'Solo se puede importar en una instalación vacía, sin usuarios ni espacios.',
            'NOT_EMPTY',
          )
        }
        const rawInput = parseBody(startEmptySchema, request.body ?? {})
        const email = rawInput.email.trim().toLowerCase()
        if (!EMAIL_PATTERN.test(email)) throw new HttpError(400, 'Escribe un correo válido.')
        const outcome = await manager.startEmpty(jobId, {
          name: rawInput.name,
          email,
          ['password']: rawInput.password,
        })
        if (!outcome.ownerUserId) {
          throw new HttpError(500, 'No se pudo abrir la sesión tras importar.')
        }
        const session = createSession(db, outcome.ownerUserId, config.sessionTtlDays)
        reply.setCookie(
          SESSION_COOKIE,
          session.token,
          sessionCookieOptions(config, session.maxAge, cookieSecureForRequest(config, request)),
        )
        const userRow = getUserById(db, outcome.ownerUserId)
        if (!userRow) throw new HttpError(500, 'No se pudo abrir la sesión tras importar.')
        const auth: AuthResponse = {
          me: {
            user: toUser(userRow),
            workspaces: listWorkspaceSummaries(db, userRow.id),
          },
        }
        reply.code(201)
        const response: StartSourceImportResponse = { result: outcome.result, auth }
        return response
      }

      const user = requireUser(request, db)
      requireWorkspaceAdmin(db, scope.workspaceId, user.id)
      const outcome = await manager.startWorkspace(jobId, { id: user.id, name: user.name })
      reply.code(201)
      const response: StartSourceImportResponse = { result: outcome.result }
      return response
    },
  )

  app.post('/api/imports/:jobId/cancel', async (request) => {
    const jobId = param(request, 'jobId')
    const scope = manager.jobScope(jobId)
    if (!scope) {
      throw new HttpError(404, 'La importación no existe o ha caducado.', 'JOB_NOT_FOUND')
    }
    if (scope.kind === 'workspace') {
      const user = requireUser(request, db)
      requireWorkspaceAdmin(db, scope.workspaceId, user.id)
    }
    return manager.cancel(jobId)
  })
}
