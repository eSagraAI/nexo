import { randomUUID } from 'node:crypto'
import { DM_GROUP_MAX_MEMBERS, DM_NAME_MAX_LENGTH } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { logWorkspaceAudit } from '../audit.js'
import { all, get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import { logForumAudit } from '../forums.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import {
  type ChannelRow,
  getChannelById,
  getChannelMemberIds,
  getChannelSummary,
  getMembership,
  getWorkspaceById,
  isChannelMember,
  listFavoriteIds,
  requireChannelMember,
  requireWorkspaceAdmin,
  requireWorkspaceMember,
} from '../store.js'
import { insertChannelRecords, resolveChannelTemplate } from '../templates.js'
import {
  createDirectChannelRecords,
  createGroupDmRecords,
  normalizeChannelName,
} from '../workspace-service.js'

const createChannelSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Escribe un nombre para el canal.')
    .max(60, 'El nombre es demasiado largo.'),
  description: z.string().trim().max(160, 'La descripción es demasiado larga.').optional(),
  kind: z.enum(['public', 'private']).optional(),
  channelType: z.enum(['chat', 'forum']).optional(),
  postPermission: z.enum(['everyone', 'moderators']).optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Usa un color con formato #RRGGBB.')
    .optional(),
  templateId: z.string().trim().min(1).max(120).optional(),
})

const addMemberSchema = z.object({
  userId: z.string().trim().min(1, 'Elige a una persona.'),
})

const createDmSchema = z.object({
  userId: z.string().trim().min(1, 'Elige a una persona.'),
})

const createGroupDmSchema = z.object({
  userIds: z
    .array(z.string().trim().min(1).max(80))
    .min(1, 'Elige al menos a dos personas.')
    .max(50),
  name: z
    .string()
    .trim()
    .max(DM_NAME_MAX_LENGTH, `El nombre puede tener hasta ${DM_NAME_MAX_LENGTH} caracteres.`)
    .optional(),
  color: z.string().trim().max(20).optional(),
})

const updateDmSchema = z.object({
  name: z
    .string()
    .trim()
    .max(DM_NAME_MAX_LENGTH, `El nombre puede tener hasta ${DM_NAME_MAX_LENGTH} caracteres.`)
    .optional(),
  color: z.string().trim().max(20).optional(),
})

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

const reorderFavoritesSchema = z.object({
  channelIds: z.array(z.string().trim().min(1).max(80)).max(500),
})

export function registerChannelRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub } = deps

  app.post('/api/workspaces/:id/channels', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const membership = requireWorkspaceMember(db, workspaceId, user.id)
    const workspace = getWorkspaceById(db, workspaceId)
    if (!workspace) throw new HttpError(404, 'Espacio no encontrado.')
    if (membership.role === 'member' && workspace.allow_member_channel_creation !== 1) {
      throw new HttpError(403, 'Solo los administradores pueden crear canales en este espacio.')
    }
    const input = parseBody(createChannelSchema, request.body)
    const template = input.templateId
      ? resolveChannelTemplate(db, workspaceId, input.templateId, user.id)
      : null
    const name = normalizeChannelName(input.name)
    if (name.length < 2) {
      throw new HttpError(400, 'Usa al menos 2 letras o números en el nombre del canal.')
    }
    const duplicate = get<{ id: string }>(
      db,
      `SELECT id FROM channels WHERE workspace_id = ? AND kind != 'dm' AND lower(name) = ?`,
      workspaceId,
      name,
    )
    if (duplicate) throw new HttpError(409, 'Ya existe un canal con ese nombre en este espacio.')

    const kind = input.kind ?? 'public'
    const channelType = input.channelType ?? 'chat'
    const postPermission = input.postPermission ?? template?.data.postPermission ?? 'everyone'
    const description = input.description ?? template?.data.description ?? ''
    const color = input.color ?? template?.data.color ?? ''
    const now = deps.now().toISOString()
    let channelId = ''
    tx(db, () => {
      channelId = insertChannelRecords(db, {
        workspaceId,
        actorId: user.id,
        name,
        description,
        color,
        kind,
        channelType,
        postPermission,
        pinnedMessages: template?.data.pinnedMessages,
        guide: template?.data.guide,
        now,
      })
      logWorkspaceAudit(
        db,
        {
          workspaceId,
          actorId: user.id,
          actorName: user.name,
          type: 'channel.created',
          summary: template
            ? `Creó el canal #${name} con la plantilla «${template.name}».`
            : `Creó el canal ${kind === 'private' ? 'privado' : 'público'} #${name}.`,
          data: { channelId, kind, channelType, color, templateId: template?.id ?? null },
        },
        now,
      )
      if (channelType === 'forum') {
        logForumAudit(db, {
          workspaceId,
          channelId,
          topicId: null,
          actorId: user.id,
          type: 'channel.created',
          summary: `Foro #${name} creado (${kind === 'private' ? 'privado' : 'público'}, publicación: ${
            postPermission === 'moderators' ? 'solo moderadores' : 'cualquier miembro'
          })`,
          data: { visibility: kind, postPermission },
        })
      }
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    reply.code(201)
    return getChannelSummary(db, channelId, user.id)
  })

  app.post('/api/channels/:id/join', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = getChannelById(db, channelId)
    if (!channel) throw new HttpError(404, 'Canal no encontrado.')
    if (channel.kind !== 'public') {
      throw new HttpError(403, 'Solo puedes unirte por tu cuenta a canales públicos.')
    }
    requireWorkspaceMember(db, channel.workspace_id, user.id)
    if (channel.archived_at) {
      throw new HttpError(400, 'Este canal está archivado. Desarchívalo para unirte.')
    }
    const existing = get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM channel_members WHERE channel_id = ? AND user_id = ?',
      channelId,
      user.id,
    )
    if (!existing) {
      run(
        db,
        `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
        channelId,
        user.id,
        new Date().toISOString(),
      )
      hub.emitToUsers([...new Set([user.id, ...getChannelMemberIds(db, channelId)])], {
        type: 'workspace.refresh',
      })
    }
    return getChannelSummary(db, channelId, user.id)
  })

  app.post('/api/channels/:id/members', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = requireChannelMember(db, channelId, user.id)
    if (channel.kind === 'dm') {
      if (channel.dm_group !== 1)
        throw new HttpError(400, 'No puedes añadir personas a un mensaje directo.')
      const current = get<{ count: number }>(
        db,
        'SELECT COUNT(*) AS count FROM channel_members WHERE channel_id = ?',
        channelId,
      )
      if ((current?.count ?? 0) >= DM_GROUP_MAX_MEMBERS) {
        throw new HttpError(400, `Un grupo puede tener hasta ${DM_GROUP_MAX_MEMBERS} personas.`)
      }
    }
    const input = parseBody(addMemberSchema, request.body)
    const target = getMembership(db, channel.workspace_id, input.userId)
    if (!target) throw new HttpError(404, 'Esa persona no está en este espacio.')
    const existing = get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM channel_members WHERE channel_id = ? AND user_id = ?',
      channelId,
      input.userId,
    )
    if (!existing) {
      run(
        db,
        `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
        channelId,
        input.userId,
        new Date().toISOString(),
      )
      hub.emitToUsers([input.userId], { type: 'workspace.refresh' })
      hub.emitToChannel(channelId, { type: 'workspace.refresh' }, { exceptUserId: input.userId })
    }
    return getChannelSummary(db, channelId, user.id)
  })

  app.delete('/api/channels/:id/members/:userId', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const targetUserId = param(request, 'userId')
    const channel = requireChannelMember(db, channelId, user.id)
    if (channel.kind === 'dm') {
      if (channel.dm_group !== 1)
        throw new HttpError(400, 'No puedes quitar personas de un mensaje directo.')
      const target = get<{ role: string }>(
        db,
        'SELECT role FROM channel_members WHERE channel_id = ? AND user_id = ?',
        channelId,
        targetUserId,
      )
      if (!target) throw new HttpError(404, 'Esa persona no está en esta conversación.')
      if (targetUserId !== user.id) {
        const myChannelRole =
          get<{ role: string }>(
            db,
            'SELECT role FROM channel_members WHERE channel_id = ? AND user_id = ?',
            channelId,
            user.id,
          )?.role ?? 'member'
        const myWorkspaceRole = getMembership(db, channel.workspace_id, user.id)?.role ?? 'member'
        const canRemove =
          myChannelRole === 'owner' || myWorkspaceRole === 'owner' || myWorkspaceRole === 'admin'
        if (!canRemove) {
          throw new HttpError(403, 'No tienes permiso para quitar a esa persona del grupo.')
        }
      }
      tx(db, () => {
        run(
          db,
          'DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?',
          channelId,
          targetUserId,
        )
        const remaining = all<{ user_id: string; role: string }>(
          db,
          `SELECT user_id, role FROM channel_members WHERE channel_id = ?
           ORDER BY joined_at ASC, rowid ASC`,
          channelId,
        )
        if (remaining.length === 0) {
          run(db, 'DELETE FROM channels WHERE id = ?', channelId)
        } else if (!remaining.some((member) => member.role === 'owner')) {
          const nextOwner = remaining[0]
          if (nextOwner) {
            run(
              db,
              `UPDATE channel_members SET role = 'owner' WHERE channel_id = ? AND user_id = ?`,
              channelId,
              nextOwner.user_id,
            )
          }
        }
      })
      hub.emitToUsers([targetUserId], { type: 'workspace.refresh' })
      const remainingIds = getChannelMemberIds(db, channelId)
      if (remainingIds.length > 0) {
        hub.emitToUsers(remainingIds, { type: 'workspace.refresh' })
      }
      return { ok: true }
    }
    if (targetUserId !== user.id) {
      const myChannelRole =
        get<{ role: string }>(
          db,
          'SELECT role FROM channel_members WHERE channel_id = ? AND user_id = ?',
          channelId,
          user.id,
        )?.role ?? 'member'
      const myWorkspaceRole = getMembership(db, channel.workspace_id, user.id)?.role ?? 'member'
      const canRemove =
        myChannelRole === 'owner' || myWorkspaceRole === 'owner' || myWorkspaceRole === 'admin'
      if (!canRemove) throw new HttpError(403, 'No tienes permiso para quitar a esa persona.')
    }
    if (targetUserId === user.id && channel.kind === 'public' && channel.name === 'general') {
      throw new HttpError(400, 'No puedes salir de #general.')
    }
    run(
      db,
      'DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?',
      channelId,
      targetUserId,
    )
    hub.emitToUsers([targetUserId], { type: 'workspace.refresh' })
    hub.emitToChannel(channelId, { type: 'workspace.refresh' })
    return { ok: true }
  })

  app.post('/api/workspaces/:id/dm-groups', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const input = parseBody(createGroupDmSchema, request.body)
    if (input.color && !HEX_COLOR.test(input.color)) {
      throw new HttpError(400, 'El color del grupo no es válido.')
    }
    const unique = [...new Set(input.userIds)].filter((id) => id !== user.id)
    if (unique.length < 2) {
      throw new HttpError(400, 'Elige al menos a dos personas para crear un grupo.')
    }
    if (unique.length + 1 > DM_GROUP_MAX_MEMBERS) {
      throw new HttpError(400, `Un grupo puede tener hasta ${DM_GROUP_MAX_MEMBERS} personas.`)
    }
    for (const userId of unique) {
      if (!getMembership(db, workspaceId, userId)) {
        throw new HttpError(404, 'Esa persona no está en este espacio.')
      }
    }
    const channel = tx(db, () =>
      createGroupDmRecords(db, workspaceId, user.id, unique, {
        name: input.name,
        color: input.color,
      }),
    )
    hub.emitToUsers([user.id, ...unique], { type: 'workspace.refresh' })
    reply.code(201)
    return { channelId: channel.id }
  })

  app.patch('/api/channels/:id/dm', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = requireChannelMember(db, channelId, user.id)
    if (channel.kind !== 'dm' || channel.dm_group !== 1) {
      throw new HttpError(400, 'Solo puedes editar los datos de un grupo.')
    }
    const input = parseBody(updateDmSchema, request.body ?? {})
    if (input.color !== undefined && input.color !== '' && !HEX_COLOR.test(input.color)) {
      throw new HttpError(400, 'El color del grupo no es válido.')
    }
    tx(db, () => {
      if (input.name !== undefined) {
        run(db, 'UPDATE channels SET dm_name = ? WHERE id = ?', input.name, channelId)
      }
      if (input.color !== undefined) {
        run(
          db,
          'UPDATE channels SET dm_color = ? WHERE id = ?',
          input.color ? input.color.toLowerCase() : '',
          channelId,
        )
      }
    })
    hub.emitToUsers(getChannelMemberIds(db, channelId), { type: 'workspace.refresh' })
    return getChannelSummary(db, channelId, user.id)
  })

  app.post('/api/workspaces/:id/dms', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const input = parseBody(createDmSchema, request.body)
    if (input.userId === user.id) {
      throw new HttpError(400, 'No puedes abrir un mensaje directo contigo.')
    }
    requireWorkspaceMember(db, workspaceId, input.userId)
    const dmKey = [user.id, input.userId].sort().join(':')
    const existing = get<ChannelRow>(db, 'SELECT * FROM channels WHERE dm_key = ?', dmKey)
    if (existing) return { channelId: existing.id }

    const channel = tx(db, () => createDirectChannelRecords(db, workspaceId, user.id, input.userId))
    hub.emitToUsers([user.id, input.userId], { type: 'workspace.refresh' })
    reply.code(201)
    return { channelId: channel.id }
  })

  app.post('/api/channels/:id/archive', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = getChannelById(db, channelId)
    if (!channel || channel.kind === 'dm') throw new HttpError(404, 'Canal no encontrado.')
    requireWorkspaceAdmin(db, channel.workspace_id, user.id)
    if (!channel.archived_at) {
      const timestamp = deps.now().toISOString()
      tx(db, () => {
        run(
          db,
          'UPDATE channels SET archived_at = ?, archived_by = ? WHERE id = ?',
          timestamp,
          user.id,
          channelId,
        )
        logWorkspaceAudit(
          db,
          {
            workspaceId: channel.workspace_id,
            actorId: user.id,
            actorName: user.name,
            type: 'channel.archived',
            summary: `Archivó el canal #${channel.name}.`,
            data: { channelId },
          },
          timestamp,
        )
      })
      hub.emitToWorkspace(channel.workspace_id, { type: 'workspace.refresh' })
    }
    return getChannelSummary(db, channelId, user.id)
  })

  app.post('/api/channels/:id/unarchive', async (request) => {
    const user = requireUser(request, db)
    const channelId = param(request, 'id')
    const channel = getChannelById(db, channelId)
    if (!channel || channel.kind === 'dm') throw new HttpError(404, 'Canal no encontrado.')
    requireWorkspaceAdmin(db, channel.workspace_id, user.id)
    if (channel.archived_at) {
      const timestamp = deps.now().toISOString()
      tx(db, () => {
        run(
          db,
          'UPDATE channels SET archived_at = NULL, archived_by = NULL WHERE id = ?',
          channelId,
        )
        logWorkspaceAudit(
          db,
          {
            workspaceId: channel.workspace_id,
            actorId: user.id,
            actorName: user.name,
            type: 'channel.unarchived',
            summary: `Desarchivó el canal #${channel.name}.`,
            data: { channelId },
          },
          timestamp,
        )
      })
      hub.emitToWorkspace(channel.workspace_id, { type: 'workspace.refresh' })
    }
    return getChannelSummary(db, channelId, user.id)
  })

  // Favoritos por persona, ordenables.
  app.put('/api/workspaces/:id/favorites/:channelId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const channelId = param(request, 'channelId')
    requireWorkspaceMember(db, workspaceId, user.id)
    const channel = getChannelById(db, channelId)
    if (!channel || channel.workspace_id !== workspaceId || channel.kind === 'dm') {
      throw new HttpError(404, 'Canal no encontrado.')
    }
    if (!isChannelMember(db, channelId, user.id)) {
      throw new HttpError(403, 'No tienes acceso a ese canal.')
    }
    const existing = get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM channel_favorites WHERE workspace_id = ? AND user_id = ? AND channel_id = ?',
      workspaceId,
      user.id,
      channelId,
    )
    if (!existing) {
      const nextPosition =
        (get<{ max: number | null }>(
          db,
          'SELECT MAX(position) AS max FROM channel_favorites WHERE workspace_id = ? AND user_id = ?',
          workspaceId,
          user.id,
        )?.max ?? -1) + 1
      run(
        db,
        `INSERT INTO channel_favorites (workspace_id, user_id, channel_id, position, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        workspaceId,
        user.id,
        channelId,
        nextPosition,
        deps.now().toISOString(),
      )
      const favorites = listFavoriteIds(db, workspaceId, user.id)
      hub.emitToUsers([user.id], { type: 'favorites.updated', workspaceId, favorites })
      return { favorites }
    }
    return { favorites: listFavoriteIds(db, workspaceId, user.id) }
  })

  app.delete('/api/workspaces/:id/favorites/:channelId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const channelId = param(request, 'channelId')
    requireWorkspaceMember(db, workspaceId, user.id)
    run(
      db,
      'DELETE FROM channel_favorites WHERE workspace_id = ? AND user_id = ? AND channel_id = ?',
      workspaceId,
      user.id,
      channelId,
    )
    const favorites = listFavoriteIds(db, workspaceId, user.id)
    hub.emitToUsers([user.id], { type: 'favorites.updated', workspaceId, favorites })
    return { favorites }
  })

  app.put('/api/workspaces/:id/favorites', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const input = parseBody(reorderFavoritesSchema, request.body ?? {})
    const stored = all<{ channel_id: string }>(
      db,
      'SELECT channel_id FROM channel_favorites WHERE workspace_id = ? AND user_id = ?',
      workspaceId,
      user.id,
    ).map((row) => row.channel_id)
    const storedSet = new Set(stored)
    const unique = [...new Set(input.channelIds)]
    if (unique.length !== input.channelIds.length || unique.some((id) => !storedSet.has(id))) {
      throw new HttpError(400, 'Solo puedes ordenar tus canales favoritos.')
    }
    const ordered = [...unique, ...stored.filter((id) => !unique.includes(id))]
    tx(db, () => {
      ordered.forEach((id, index) => {
        run(
          db,
          'UPDATE channel_favorites SET position = ? WHERE workspace_id = ? AND user_id = ? AND channel_id = ?',
          index,
          workspaceId,
          user.id,
          id,
        )
      })
    })
    const favorites = listFavoriteIds(db, workspaceId, user.id)
    hub.emitToUsers([user.id], { type: 'favorites.updated', workspaceId, favorites })
    return { favorites }
  })
}
