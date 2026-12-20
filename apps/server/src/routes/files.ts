import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  FILE_MAX_BYTES,
  filePreviewContentType,
  filePreviewKind,
  isFilePreviewInline,
} from '@nexo/shared'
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

function parseByteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'invalid' | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return 'invalid'
  const rawStart = match[1] ?? ''
  const rawEnd = match[2] ?? ''
  if (!rawStart && !rawEnd) return 'invalid'
  if (size <= 0) return 'invalid'
  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(rawStart)
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return 'invalid'
  if (!rawEnd) return { start, end: size - 1 }
  const parsedEnd = Number(rawEnd)
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return 'invalid'
  return { start, end: Math.min(parsedEnd, size - 1) }
}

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

    const kind = filePreviewKind(row.mime, row.name)
    const inline = isFilePreviewInline(kind, row.size)
    const encodedName = encodeURIComponent(row.name)
    const contentType = inline
      ? filePreviewContentType(row.mime, row.name)
      : 'application/octet-stream'
    reply
      .header('Content-Type', contentType)
      .header(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`,
      )
      .header('X-Content-Type-Options', 'nosniff')
      .header('Accept-Ranges', 'bytes')
      .header('Content-Length', String(row.size))
      .header('Cache-Control', 'private, max-age=3600')

    const rawRange = request.headers.range
    const range = parseByteRange(typeof rawRange === 'string' ? rawRange : undefined, row.size)
    if (range === 'invalid') {
      return reply
        .code(416)
        .header('Content-Range', `bytes */${row.size}`)
        .header('Content-Type', 'application/json; charset=utf-8')
        .send({ error: 'El rango solicitado no es válido.' })
    }
    if (range) {
      const length = range.end - range.start + 1
      return reply
        .code(206)
        .header('Content-Range', `bytes ${range.start}-${range.end}/${row.size}`)
        .header('Content-Length', String(length))
        .send(createReadStream(filePath, { start: range.start, end: range.end }))
    }
    return reply.code(200).send(createReadStream(filePath))
  })
}
