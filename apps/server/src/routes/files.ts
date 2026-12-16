import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { FILE_MAX_BYTES } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { get, run } from '../db.js'
import { HttpError } from '../errors.js'
import { type AppDeps, param, requireUser } from '../http.js'
import {
  type FileRow,
  fileToAttachment,
  requireChannelMember,
  requireWorkspaceMember,
} from '../store.js'

const INLINE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

function isFileTooLarge(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: string; statusCode?: number }
  return (
    candidate.code === 'FST_REQ_FILE_TOO_LARGE' ||
    candidate.code === 'FST_FILES_LIMIT' ||
    candidate.statusCode === 413
  )
}

export function registerFileRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config } = deps

  app.post('/api/workspaces/:id/files', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)

    let part: Awaited<ReturnType<typeof request.file>>
    try {
      part = await request.file()
    } catch (error) {
      if (isFileTooLarge(error)) throw new HttpError(413, 'El archivo supera el límite de 10 MB.')
      throw error
    }
    if (!part) throw new HttpError(400, 'No se recibió ningún archivo.')

    let buffer: Buffer
    try {
      buffer = await part.toBuffer()
    } catch (error) {
      if (isFileTooLarge(error)) throw new HttpError(413, 'El archivo supera el límite de 10 MB.')
      throw error
    }
    if (buffer.length === 0) throw new HttpError(400, 'El archivo está vacío.')
    if (buffer.length > FILE_MAX_BYTES)
      throw new HttpError(413, 'El archivo supera el límite de 10 MB.')

    const id = randomUUID()
    const cleanName =
      path
        .basename(part.filename || 'archivo')
        .replace(/\p{Cc}/gu, '')
        .slice(0, 180) || 'archivo'
    const mime = (part.mimetype || 'application/octet-stream').slice(0, 120)
    const storageKey = id

    await writeFile(path.join(config.uploadsDir, storageKey), buffer, { flag: 'wx' })
    run(
      db,
      `INSERT INTO files (id, workspace_id, uploader_id, name, mime, size, storage_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      workspaceId,
      user.id,
      cleanName,
      mime,
      buffer.length,
      storageKey,
      new Date().toISOString(),
    )
    const row = get<FileRow>(db, 'SELECT * FROM files WHERE id = ?', id)
    if (!row) throw new HttpError(500, 'No se pudo guardar el archivo.')
    reply.code(201)
    return fileToAttachment(row)
  })

  app.get('/api/files/:id/content', async (request, reply) => {
    const user = requireUser(request, db)
    const fileId = param(request, 'id')
    const row = get<FileRow>(db, 'SELECT * FROM files WHERE id = ?', fileId)
    if (!row) throw new HttpError(404, 'Archivo no encontrado.')
    if (row.message_id) {
      if (!row.channel_id) throw new HttpError(404, 'Archivo no encontrado.')
      requireChannelMember(db, row.channel_id, user.id)
    } else if (row.uploader_id !== user.id) {
      throw new HttpError(404, 'Archivo no encontrado.')
    }

    const filePath = path.join(config.uploadsDir, row.storage_key)
    if (!existsSync(filePath)) throw new HttpError(404, 'Archivo no encontrado.')

    const safeInline = INLINE_MIME_TYPES.has(row.mime)
    const encodedName = encodeURIComponent(row.name)
    reply
      .header('Content-Type', safeInline ? row.mime : 'application/octet-stream')
      .header(
        'Content-Disposition',
        `${safeInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`,
      )
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, max-age=3600')
    return reply.send(createReadStream(filePath))
  })
}
