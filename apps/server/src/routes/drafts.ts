import { MESSAGE_MAX_LENGTH } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { all, get, run } from '../db.js'
import { HttpError } from '../errors.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { requireChannelMember } from '../store.js'

const saveDraftSchema = z.object({
  threadId: z.string().trim().max(80).nullable().optional(),
  content: z
    .string()
    .max(MESSAGE_MAX_LENGTH, `El borrador no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`),
})

interface DraftRow {
  channel_id: string
  thread_id: string
  content: string
  updated_at: string
}

function draftPreview(content: string): string {
  const clean = content.replace(/\s+/g, ' ').trim()
  return clean.length > 90 ? `${clean.slice(0, 89)}…` : clean
}

function toDraftSummary(row: DraftRow) {
  return {
    channelId: row.channel_id,
    threadId: row.thread_id || null,
    preview: draftPreview(row.content),
    updatedAt: row.updated_at,
  }
}

export function registerDraftRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps

  // Borradores completos de una conversación para quien escribe (canal, DM o hilo).
  app.get('/api/channels/:id/drafts', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    requireChannelMember(db, channelId, user.id)
    const rows = all<DraftRow>(
      db,
      `SELECT channel_id, thread_id, content, updated_at FROM drafts
       WHERE user_id = ? AND channel_id = ?
       ORDER BY updated_at DESC`,
      user.id,
      channelId,
    )
    return {
      drafts: rows.map((row) => ({
        channelId: row.channel_id,
        threadId: row.thread_id || null,
        content: row.content,
        updatedAt: row.updated_at,
      })),
    }
  })

  // Guarda o actualiza un borrador. El contenido vacío borra el borrador.
  app.put('/api/channels/:id/drafts', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = requireChannelMember(db, channelId, user.id)
    const input = parseBody(saveDraftSchema, request.body ?? {})
    const threadId = input.threadId?.trim() ?? ''
    if (threadId) {
      const parent = get<{ id: string }>(
        db,
        'SELECT id FROM messages WHERE id = ? AND channel_id = ?',
        threadId,
        channelId,
      )
      if (!parent) {
        throw new HttpError(400, 'El hilo del borrador no existe en esta conversación.')
      }
    }
    if (input.content.trim().length === 0) {
      run(
        db,
        'DELETE FROM drafts WHERE user_id = ? AND channel_id = ? AND thread_id = ?',
        user.id,
        channelId,
        threadId,
      )
      return { draft: null }
    }
    const now = deps.now().toISOString()
    run(
      db,
      `INSERT INTO drafts (user_id, workspace_id, channel_id, thread_id, content, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, channel_id, thread_id)
       DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at,
                     workspace_id = excluded.workspace_id`,
      user.id,
      channel.workspace_id,
      channelId,
      threadId,
      input.content,
      now,
    )
    const row = get<DraftRow>(
      db,
      `SELECT channel_id, thread_id, content, updated_at FROM drafts
       WHERE user_id = ? AND channel_id = ? AND thread_id = ?`,
      user.id,
      channelId,
      threadId,
    )
    return { draft: row ? toDraftSummary(row) : null }
  })
}
