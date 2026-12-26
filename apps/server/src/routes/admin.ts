import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  type AdminMember,
  type AdminOverviewResponse,
  CUSTOM_EMOJI_MAX_BYTES,
  CUSTOM_EMOJI_MAX_PER_WORKSPACE,
  type CustomEmoji,
  INVITE_MAX_USES_LIMIT,
  WORKSPACE_ICON_MAX_BYTES,
  WORKSPACE_PERMISSION_KEYS,
  type WorkspacePermissionKey,
  type WorkspaceRole,
} from '@nexo/shared'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { listWorkspaceAudit, logWorkspaceAudit } from '../audit.js'
import { all, type Db, get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import { type AppDeps, numericQuery, param, parseBody, requireUser } from '../http.js'
import { detectImageMime } from '../images.js'
import {
  getEffectiveWorkspacePermissions,
  getMemberRoleIds,
  getWorkspaceRoleRow,
  insertCustomRole,
  listWorkspaceRoles,
  parseWorkspacePermissionList,
  removeRoleFromChannelConfigs,
  requireWorkspacePermission,
  serializeWorkspaceRole,
  setMemberCustomRoles,
  syncBuiltinRoleAssignment,
  syncPrivateChannelMembers,
  syncWorkspacePrivateChannels,
  validateWorkspaceUserIds,
  type WorkspaceRoleRow,
} from '../permissions.js'
import {
  type ChannelRow,
  type CustomEmojiRow,
  getMembershipAny,
  getUserById,
  getWorkspaceById,
  listCustomEmojis,
  type MessageRow,
  requireWorkspaceAdmin,
  requireWorkspaceMember,
  serializeChannelSummary,
  serializeMessage,
  toUserSummary,
  toWorkspaceInfo,
  type UserRow,
  type WorkspaceRow,
} from '../store.js'
import {
  createWorkspaceInvite,
  listWorkspaceInvites,
  revokeWorkspaceInvite,
} from '../workspace-service.js'

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  member: 'Miembro',
}

const settingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'El nombre debe tener al menos 2 caracteres.')
    .max(60, 'El nombre es demasiado largo.')
    .optional(),
  description: z.string().trim().max(160, 'La descripción es demasiado larga.').optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Usa un color con formato #RRGGBB.')
    .optional(),
  allowMemberChannelCreation: z.boolean().optional(),
})

const inviteSchema = z.object({
  label: z.string().trim().max(60, 'La etiqueta es demasiado larga.').optional(),
  expiresInHours: z
    .number()
    .positive('La caducidad debe ser mayor que cero.')
    .max(24 * 365, 'La caducidad es demasiado larga.')
    .nullable()
    .optional(),
  maxUses: z
    .number()
    .int('Los usos deben ser un número entero.')
    .min(1, 'La invitación debe permitir al menos un uso.')
    .max(INVITE_MAX_USES_LIMIT, 'El máximo de usos es demasiado alto.')
    .nullable()
    .optional(),
})

const roleSchema = z.object({
  role: z.enum(['owner', 'admin', 'member']),
})

const memberRolesSchema = z.object({
  roleIds: z.array(z.string().trim().min(1).max(120)).max(100),
})

const workspacePermissionSchema = z.enum(
  WORKSPACE_PERMISSION_KEYS as [WorkspacePermissionKey, ...WorkspacePermissionKey[]],
)

const customRoleFieldsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'El nombre del rol debe tener al menos 2 caracteres.')
    .max(40, 'El nombre del rol es demasiado largo.'),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Usa un color con formato #RRGGBB.'),
  permissions: z.array(workspacePermissionSchema).max(WORKSPACE_PERMISSION_KEYS.length),
})

const createRoleSchema = customRoleFieldsSchema

const updateRoleSchema = z.object({
  name: customRoleFieldsSchema.shape.name.optional(),
  color: customRoleFieldsSchema.shape.color.optional(),
  permissions: customRoleFieldsSchema.shape.permissions.optional(),
})

const ADMIN_OVERVIEW_PERMISSIONS: WorkspacePermissionKey[] = [
  'manageChannels',
  'manageMembers',
  'removeMembers',
  'createInvites',
  'manageAgents',
  'viewAudit',
]

const suspendSchema = z.object({
  suspended: z.boolean(),
})

function isUploadTooLarge(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: string; statusCode?: number }
  return (
    candidate.code === 'FST_REQ_FILE_TOO_LARGE' ||
    candidate.code === 'FST_FILES_LIMIT' ||
    candidate.statusCode === 413
  )
}

function safeRemove(dir: string, key: string | null): void {
  if (!key) return
  const root = path.resolve(dir)
  const target = path.resolve(root, key)
  if (!target.startsWith(`${root}${path.sep}`)) return
  rmSync(target, { force: true })
}

async function readSingleFile(request: FastifyRequest, tooLargeMessage: string): Promise<Buffer> {
  let part: Awaited<ReturnType<FastifyRequest['file']>>
  try {
    part = await request.file()
  } catch (error) {
    if (isUploadTooLarge(error)) throw new HttpError(413, tooLargeMessage)
    throw error
  }
  if (!part) throw new HttpError(400, 'No se recibió ningún archivo.')
  let buffer: Buffer
  try {
    buffer = await part.toBuffer()
  } catch (error) {
    if (isUploadTooLarge(error)) throw new HttpError(413, tooLargeMessage)
    throw error
  }
  if (buffer.length === 0) throw new HttpError(400, 'El archivo está vacío.')
  return buffer
}

function emojiUrl(row: CustomEmojiRow): string {
  return `/api/workspaces/${row.workspace_id}/emojis/${row.id}/image?v=${encodeURIComponent(row.created_at)}`
}

function serializeCustomEmoji(row: CustomEmojiRow): CustomEmoji {
  return { id: row.id, name: row.name, url: emojiUrl(row), createdAt: row.created_at }
}

export function normalizeCustomEmojiName(raw: string): string {
  return raw
    .trim()
    .replace(/^:+|:+$/g, '')
    .toLowerCase()
    .replace(/\s+/g, '_')
}

function getWorkspaceOrThrow(db: Db, workspaceId: string): WorkspaceRow {
  const workspace = getWorkspaceById(db, workspaceId)
  if (!workspace) throw new HttpError(404, 'Espacio no encontrado.')
  return workspace
}

function buildAdminOverview(
  deps: AppDeps,
  workspaceId: string,
  viewerId: string,
  viewerRole: WorkspaceRole,
): AdminOverviewResponse {
  const { db, hub, now } = deps
  const workspace = getWorkspaceOrThrow(db, workspaceId)
  const online = new Set(hub.onlineUserIds())
  const nowDate = now()
  const permissions = getEffectiveWorkspacePermissions(db, workspaceId, viewerId)
  const isBuiltinAdmin = viewerRole === 'owner' || viewerRole === 'admin'
  const memberRows = all<
    UserRow & { member_role: WorkspaceRole; joined_at: string; suspended_at: string | null }
  >(
    db,
    `SELECT u.*, wm.role AS member_role, wm.joined_at AS joined_at, wm.suspended_at AS suspended_at
     FROM workspace_members wm JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = ?
     ORDER BY CASE wm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, lower(u.name)`,
    workspaceId,
  )
  const agentProfiles = new Map(
    all<{
      user_id: string
      description: string
      adapter_name: string | null
      adapter_version: string | null
    }>(
      db,
      'SELECT user_id, description, adapter_name, adapter_version FROM agents WHERE workspace_id = ?',
      workspaceId,
    ).map((agent) => [agent.user_id, agent]),
  )
  const members: AdminMember[] = memberRows.map((row) => {
    const profile = agentProfiles.get(row.id)
    const suspended = Boolean(row.suspended_at)
    return {
      ...toUserSummary(row),
      email: row.email,
      role: row.member_role,
      roleIds: getMemberRoleIds(db, workspaceId, row.id),
      joinedAt: row.joined_at,
      agent: profile
        ? {
            description: profile.description,
            adapterName: profile.adapter_name,
            adapterVersion: profile.adapter_version,
          }
        : null,
      suspendedAt: row.suspended_at,
      online: !suspended && online.has(row.id),
    }
  })
  const activeIds = new Set(
    members.filter((member) => !member.suspendedAt).map((member) => member.id),
  )
  const channelRows = all<ChannelRow>(
    db,
    `SELECT * FROM channels
     WHERE workspace_id = ? AND kind IN ('public', 'private')
     ORDER BY CASE WHEN archived_at IS NULL THEN 0 ELSE 1 END, lower(name)`,
    workspaceId,
  )
  return {
    workspace: toWorkspaceInfo(workspace),
    members,
    roles: listWorkspaceRoles(db, workspaceId),
    myPermissions: permissions,
    invites:
      isBuiltinAdmin || permissions.includes('createInvites')
        ? listWorkspaceInvites(db, workspaceId, nowDate)
        : [],
    emojis:
      isBuiltinAdmin || permissions.includes('manageChannels')
        ? listCustomEmojis(db, workspaceId)
        : [],
    channels:
      isBuiltinAdmin || permissions.includes('manageChannels')
        ? channelRows.map((row) => serializeChannelSummary(db, row, viewerId))
        : [],
    audit:
      isBuiltinAdmin || permissions.includes('viewAudit')
        ? listWorkspaceAudit(db, workspaceId, 100)
        : [],
    onlineUserIds: hub.onlineUserIds().filter((id) => activeIds.has(id)),
  }
}

function requireAdminOverviewAccess(
  db: Db,
  workspaceId: string,
  userId: string,
): { role: WorkspaceRole } {
  const membership = requireWorkspaceMember(db, workspaceId, userId)
  if (membership.role === 'owner' || membership.role === 'admin') return membership
  const permissions = getEffectiveWorkspacePermissions(db, workspaceId, userId)
  if (!permissions.some((permission) => ADMIN_OVERVIEW_PERMISSIONS.includes(permission))) {
    throw new HttpError(403, 'No tienes permiso para abrir la administración.', 'FORBIDDEN')
  }
  return membership
}

export function registerAdminRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, hub, config, now } = deps

  const audit = (
    actor: UserRow,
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

  app.get('/api/workspaces/:id/admin', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const actor = requireAdminOverviewAccess(db, workspaceId, user.id)
    return buildAdminOverview(deps, workspaceId, user.id, actor.role)
  })

  app.get('/api/workspaces/:id/audit', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspacePermission(
      db,
      workspaceId,
      user.id,
      'viewAudit',
      'No tienes permiso para ver la auditoría.',
    )
    const query = request.query as Record<string, unknown>
    const limit = numericQuery(query.limit) ?? 100
    return { entries: listWorkspaceAudit(db, workspaceId, limit) }
  })

  // Ajustes generales del espacio.
  app.patch('/api/workspaces/:id', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    const input = parseBody(settingsSchema, request.body ?? {})
    const workspace = getWorkspaceOrThrow(db, workspaceId)
    const nextName = input.name ?? workspace.name
    const nextDescription = input.description ?? workspace.description
    const nextColor = input.color ? input.color.toLowerCase() : workspace.color
    const nextAllow =
      input.allowMemberChannelCreation ?? workspace.allow_member_channel_creation === 1
    const timestamp = now().toISOString()
    const changes: Array<{ type: string; summary: string; data: Record<string, unknown> }> = []
    if (nextName !== workspace.name) {
      changes.push({
        type: 'workspace.name',
        summary: `Cambió el nombre del espacio de «${workspace.name}» a «${nextName}».`,
        data: { from: workspace.name, to: nextName },
      })
    }
    if (nextDescription !== workspace.description) {
      changes.push({
        type: 'workspace.description',
        summary: 'Cambió la descripción del espacio.',
        data: { from: workspace.description, to: nextDescription },
      })
    }
    if (nextColor !== workspace.color) {
      changes.push({
        type: 'workspace.color',
        summary: `Cambió el color del espacio a ${nextColor}.`,
        data: { from: workspace.color, to: nextColor },
      })
    }
    if (nextAllow !== (workspace.allow_member_channel_creation === 1)) {
      changes.push({
        type: 'workspace.channel_policy',
        summary: nextAllow
          ? 'Permitió que cualquier miembro cree canales.'
          : 'Restringió la creación de canales a administradores.',
        data: { allowMemberChannelCreation: nextAllow },
      })
    }
    if (changes.length > 0) {
      tx(db, () => {
        run(
          db,
          `UPDATE workspaces
           SET name = ?, description = ?, color = ?, allow_member_channel_creation = ?, updated_at = ?
           WHERE id = ?`,
          nextName,
          nextDescription,
          nextColor,
          nextAllow ? 1 : 0,
          timestamp,
          workspaceId,
        )
        for (const change of changes) {
          audit(user, workspaceId, change.type, change.summary, change.data)
        }
      })
      hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    }
    return { workspace: toWorkspaceInfo(getWorkspaceOrThrow(db, workspaceId)) }
  })

  app.post('/api/workspaces/:id/icon', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    const buffer = await readSingleFile(request, 'El icono supera el límite de 1 MB.')
    if (buffer.length > WORKSPACE_ICON_MAX_BYTES) {
      throw new HttpError(413, 'El icono supera el límite de 1 MB.')
    }
    const mime = detectImageMime(buffer)
    if (!mime) throw new HttpError(400, 'Usa una imagen PNG, JPG, GIF o WebP.')
    const workspace = getWorkspaceOrThrow(db, workspaceId)
    const dir = path.join(config.uploadsDir, 'workspace-icons')
    mkdirSync(dir, { recursive: true })
    const key = randomUUID()
    await writeFile(path.join(dir, key), buffer, { flag: 'wx' })
    const timestamp = now().toISOString()
    try {
      run(
        db,
        `UPDATE workspaces
         SET icon_key = ?, icon_mime = ?, icon_updated_at = ?, updated_at = ?
         WHERE id = ?`,
        key,
        mime,
        timestamp,
        timestamp,
        workspaceId,
      )
    } catch (error) {
      safeRemove(dir, key)
      throw error
    }
    safeRemove(dir, workspace.icon_key)
    audit(user, workspaceId, 'workspace.icon', 'Actualizó el icono del espacio.', { mime })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { workspace: toWorkspaceInfo(getWorkspaceOrThrow(db, workspaceId)) }
  })

  app.delete('/api/workspaces/:id/icon', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    const workspace = getWorkspaceOrThrow(db, workspaceId)
    if (workspace.icon_key) {
      const dir = path.join(config.uploadsDir, 'workspace-icons')
      const timestamp = now().toISOString()
      run(
        db,
        `UPDATE workspaces
         SET icon_key = NULL, icon_mime = NULL, icon_updated_at = ?, updated_at = ?
         WHERE id = ?`,
        timestamp,
        timestamp,
        workspaceId,
      )
      safeRemove(dir, workspace.icon_key)
      audit(user, workspaceId, 'workspace.icon', 'Quitó el icono del espacio.')
      hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    }
    return { workspace: toWorkspaceInfo(getWorkspaceOrThrow(db, workspaceId)) }
  })

  app.get('/api/workspaces/:id/icon', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const workspace = getWorkspaceOrThrow(db, workspaceId)
    if (!workspace.icon_key || !workspace.icon_mime) {
      throw new HttpError(404, 'Este espacio no tiene icono.')
    }
    const dir = path.resolve(config.uploadsDir, 'workspace-icons')
    const target = path.resolve(dir, workspace.icon_key)
    if (!target.startsWith(`${dir}${path.sep}`) || !existsSync(target)) {
      throw new HttpError(404, 'Icono no encontrado.')
    }
    reply
      .header('Content-Type', workspace.icon_mime)
      .header('Content-Disposition', 'inline')
      .header('Cache-Control', 'private, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff')
    return reply.send(createReadStream(target))
  })

  // Invitaciones.
  app.get('/api/workspaces/:id/invites', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspacePermission(
      db,
      workspaceId,
      user.id,
      'createInvites',
      'No tienes permiso para ver las invitaciones.',
    )
    return { invites: listWorkspaceInvites(db, workspaceId, now()) }
  })

  app.post('/api/workspaces/:id/invites', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspacePermission(
      db,
      workspaceId,
      user.id,
      'createInvites',
      'No tienes permiso para crear invitaciones.',
    )
    const input = parseBody(inviteSchema, request.body ?? {})
    const invite = createWorkspaceInvite(
      db,
      {
        workspaceId,
        createdBy: user.id,
        label: input.label,
        expiresInHours: input.expiresInHours ?? null,
        maxUses: input.maxUses ?? null,
      },
      now(),
    )
    const expiryLabel = invite.expiresAt ? 'con caducidad' : 'sin caducidad'
    const usesLabel = invite.maxUses ? `máximo ${invite.maxUses} usos` : 'usos ilimitados'
    audit(
      user,
      workspaceId,
      'invite.created',
      `Creó una invitación ${expiryLabel} y ${usesLabel}.`,
      { inviteId: invite.id, expiresAt: invite.expiresAt, maxUses: invite.maxUses },
    )
    reply.code(201)
    return { invite }
  })

  app.delete('/api/workspaces/:id/invites/:inviteId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const inviteId = param(request, 'inviteId')
    requireWorkspacePermission(
      db,
      workspaceId,
      user.id,
      'createInvites',
      'No tienes permiso para revocar invitaciones.',
    )
    const before = get<{ revoked_at: string | null; code: string }>(
      db,
      'SELECT revoked_at, code FROM workspace_invites WHERE id = ? AND workspace_id = ?',
      inviteId,
      workspaceId,
    )
    if (!before) throw new HttpError(404, 'Invitación no encontrada.')
    const invite = revokeWorkspaceInvite(db, workspaceId, inviteId, user.id, now())
    if (!invite) throw new HttpError(404, 'Invitación no encontrada.')
    if (!before.revoked_at) {
      audit(user, workspaceId, 'invite.revoked', 'Revocó una invitación.', { inviteId })
    }
    return { invite }
  })

  // Miembros: rol, suspensión y expulsión.
  app.patch('/api/workspaces/:id/members/:userId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const targetUserId = param(request, 'userId')
    const actor = requireWorkspaceMember(db, workspaceId, user.id)
    if (actor.role !== 'owner') {
      throw new HttpError(403, 'Solo el propietario puede cambiar roles.')
    }
    const target = getMembershipAny(db, workspaceId, targetUserId)
    if (!target) throw new HttpError(404, 'Esa persona no está en este espacio.')
    if (targetUserId === user.id) {
      throw new HttpError(400, 'No puedes cambiar tu propio rol.')
    }
    const input = parseBody(roleSchema, request.body ?? {})
    const targetUser = getUserById(db, targetUserId)
    if (!targetUser) throw new HttpError(404, 'Esa persona no está en este espacio.')
    if (target.role === input.role) return { ok: true, role: input.role }
    if (input.role === 'owner') {
      tx(db, () => {
        run(
          db,
          "UPDATE workspace_members SET role = 'owner' WHERE workspace_id = ? AND user_id = ?",
          workspaceId,
          targetUserId,
        )
        run(
          db,
          "UPDATE workspace_members SET role = 'admin' WHERE workspace_id = ? AND user_id = ?",
          workspaceId,
          user.id,
        )
        syncBuiltinRoleAssignment(db, workspaceId, targetUserId, 'owner')
        syncBuiltinRoleAssignment(db, workspaceId, user.id, 'admin')
        syncWorkspacePrivateChannels(db, workspaceId)
        audit(
          user,
          workspaceId,
          'member.ownership_transferred',
          `Transfirió la propiedad del espacio a ${targetUser.name}.`,
          { from: user.id, to: targetUserId },
        )
      })
      hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
      return { ok: true, role: 'owner' }
    }
    tx(db, () => {
      run(
        db,
        'UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?',
        input.role,
        workspaceId,
        targetUserId,
      )
      syncBuiltinRoleAssignment(db, workspaceId, targetUserId, input.role)
      syncWorkspacePrivateChannels(db, workspaceId)
      audit(
        user,
        workspaceId,
        'member.role',
        `Cambió el rol de ${targetUser.name} de ${ROLE_LABELS[target.role]} a ${ROLE_LABELS[input.role]}.`,
        { userId: targetUserId, from: target.role, to: input.role },
      )
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { ok: true, role: input.role }
  })

  app.put('/api/workspaces/:id/members/:userId/roles', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const targetUserId = param(request, 'userId')
    const actor = requireWorkspaceAdmin(db, workspaceId, user.id)
    if (actor.role !== 'owner' && actor.role !== 'admin') {
      throw new HttpError(403, 'Solo la administración puede asignar roles.')
    }
    const target = getMembershipAny(db, workspaceId, targetUserId)
    if (!target) throw new HttpError(404, 'Esa persona no está en este espacio.')
    const input = parseBody(memberRolesSchema, request.body ?? {})
    validateWorkspaceUserIds(db, workspaceId, [targetUserId])
    const roleIds = [...new Set(input.roleIds)]
    for (const roleId of roleIds) {
      const roleRow = getWorkspaceRoleRow(db, workspaceId, roleId)
      if (!roleRow) throw new HttpError(400, 'Algún rol no pertenece a este espacio.')
      if (roleRow.builtin_key) {
        throw new HttpError(400, 'El rol base se cambia desde el rol de la persona, no aquí.')
      }
    }
    const targetUser = getUserById(db, targetUserId)
    if (!targetUser) throw new HttpError(404, 'Esa persona no está en este espacio.')
    tx(db, () => {
      setMemberCustomRoles(db, workspaceId, targetUserId, roleIds)
      syncWorkspacePrivateChannels(db, workspaceId)
      const names = roleIds
        .map((roleId) => getWorkspaceRoleRow(db, workspaceId, roleId)?.name ?? '')
        .filter(Boolean)
      audit(
        user,
        workspaceId,
        'member.roles',
        names.length > 0
          ? `Asignó los roles ${names.map((name) => `«${name}»`).join(', ')} a ${targetUser.name}.`
          : `Quitó los roles propios de ${targetUser.name}.`,
        { userId: targetUserId, roleIds },
      )
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { ok: true, roleIds: getMemberRoleIds(db, workspaceId, targetUserId) }
  })

  app.post('/api/workspaces/:id/members/:userId/suspend', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const targetUserId = param(request, 'userId')
    const actor = requireWorkspacePermission(
      db,
      workspaceId,
      user.id,
      'manageMembers',
      'No tienes permiso para suspender o reactivar miembros.',
    )
    const target = getMembershipAny(db, workspaceId, targetUserId)
    if (!target) throw new HttpError(404, 'Esa persona no está en este espacio.')
    if (targetUserId === user.id) {
      throw new HttpError(400, 'No puedes suspenderte a ti mismo.')
    }
    if (target.role === 'owner') {
      throw new HttpError(403, 'El propietario no puede ser suspendido.')
    }
    if (actor.role !== 'owner' && target.role === 'admin') {
      throw new HttpError(403, 'Solo el propietario puede suspender a un administrador.')
    }
    const input = parseBody(suspendSchema, request.body ?? {})
    const targetUser = getUserById(db, targetUserId)
    if (!targetUser) throw new HttpError(404, 'Esa persona no está en este espacio.')
    const currentlySuspended = Boolean(target.suspended_at)
    if (currentlySuspended === input.suspended) {
      return { ok: true, suspended: input.suspended }
    }
    const timestamp = now().toISOString()
    if (input.suspended) {
      run(
        db,
        'UPDATE workspace_members SET suspended_at = ?, suspended_by = ? WHERE workspace_id = ? AND user_id = ?',
        timestamp,
        user.id,
        workspaceId,
        targetUserId,
      )
      audit(user, workspaceId, 'member.suspended', `Suspendió a ${targetUser.name}.`, {
        userId: targetUserId,
      })
      hub.emitToUsers([targetUserId], {
        type: 'workspace.access_revoked',
        workspaceId,
        reason: 'suspended',
      })
    } else {
      run(
        db,
        'UPDATE workspace_members SET suspended_at = NULL, suspended_by = NULL WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        targetUserId,
      )
      syncWorkspacePrivateChannels(db, workspaceId)
      audit(user, workspaceId, 'member.reactivated', `Reactivó a ${targetUser.name}.`, {
        userId: targetUserId,
      })
    }
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { ok: true, suspended: input.suspended }
  })

  app.delete('/api/workspaces/:id/members/:userId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const targetUserId = param(request, 'userId')
    const actor = requireWorkspacePermission(
      db,
      workspaceId,
      user.id,
      'removeMembers',
      'No tienes permiso para expulsar miembros.',
    )
    const target = getMembershipAny(db, workspaceId, targetUserId)
    if (!target) throw new HttpError(404, 'Esa persona no está en este espacio.')
    if (targetUserId === user.id) {
      throw new HttpError(400, 'No puedes expulsarte a ti mismo.')
    }
    if (target.role === 'owner') {
      throw new HttpError(403, 'El propietario no puede ser expulsado.')
    }
    if (actor.role !== 'owner' && target.role === 'admin') {
      throw new HttpError(403, 'Solo el propietario puede expulsar a un administrador.')
    }
    const targetUser = getUserById(db, targetUserId)
    if (!targetUser) throw new HttpError(404, 'Esa persona no está en este espacio.')
    tx(db, () => {
      run(
        db,
        `DELETE FROM channel_members
         WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE workspace_id = ?)`,
        targetUserId,
        workspaceId,
      )
      run(
        db,
        'DELETE FROM channel_favorites WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        targetUserId,
      )
      run(
        db,
        'DELETE FROM notification_preferences WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        targetUserId,
      )
      run(
        db,
        'DELETE FROM notification_keywords WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        targetUserId,
      )
      run(
        db,
        'DELETE FROM notification_overrides WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        targetUserId,
      )
      run(
        db,
        'DELETE FROM workspace_member_roles WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        targetUserId,
      )
      run(
        db,
        `DELETE FROM channel_access_users
         WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE workspace_id = ?)`,
        targetUserId,
        workspaceId,
      )
      run(
        db,
        'DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
        workspaceId,
        targetUserId,
      )
      syncWorkspacePrivateChannels(db, workspaceId)
      audit(user, workspaceId, 'member.removed', `Expulsó a ${targetUser.name} del espacio.`, {
        userId: targetUserId,
      })
    })
    hub.emitToUsers([targetUserId], {
      type: 'workspace.access_revoked',
      workspaceId,
      reason: 'removed',
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { ok: true }
  })

  // Roles propios y permisos del espacio.
  app.get('/api/workspaces/:id/roles', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    return { roles: listWorkspaceRoles(db, workspaceId) }
  })

  app.post('/api/workspaces/:id/roles', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    const input = parseBody(createRoleSchema, request.body ?? {})
    const name = input.name.trim()
    const duplicate = get<{ id: string }>(
      db,
      'SELECT id FROM workspace_roles WHERE workspace_id = ? AND lower(name) = lower(?)',
      workspaceId,
      name,
    )
    if (duplicate) throw new HttpError(409, 'Ya existe un rol con ese nombre.')
    const permissions = WORKSPACE_PERMISSION_KEYS.filter((key) => input.permissions.includes(key))
    const role = insertCustomRole(db, {
      workspaceId,
      name,
      color: input.color.toLowerCase(),
      permissions,
      now: now().toISOString(),
    })
    audit(user, workspaceId, 'role.created', `Creó el rol «${role.name}».`, {
      roleId: role.id,
      permissions: role.permissions,
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    reply.code(201)
    return { role }
  })

  app.patch('/api/workspaces/:id/roles/:roleId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const roleId = param(request, 'roleId')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    const row = getWorkspaceRoleRow(db, workspaceId, roleId)
    if (!row) throw new HttpError(404, 'Rol no encontrado.')
    const input = parseBody(updateRoleSchema, request.body ?? {})
    if (row.builtin_key === 'owner') {
      throw new HttpError(400, 'El rol Propietario siempre tiene todos los permisos.')
    }
    if (row.builtin_key && (input.name !== undefined || input.color !== undefined)) {
      throw new HttpError(400, 'El nombre y el color de los roles base no se pueden cambiar.')
    }
    const nextName = row.builtin_key ? row.name : (input.name?.trim() ?? row.name)
    const nextColor = row.builtin_key ? row.color : (input.color?.toLowerCase() ?? row.color)
    const nextPermissions = input.permissions
      ? WORKSPACE_PERMISSION_KEYS.filter((key) => input.permissions?.includes(key))
      : parseWorkspacePermissionList(row.permissions)
    if (!row.builtin_key) {
      const duplicate = get<{ id: string }>(
        db,
        'SELECT id FROM workspace_roles WHERE workspace_id = ? AND lower(name) = lower(?) AND id != ?',
        workspaceId,
        nextName,
        roleId,
      )
      if (duplicate) throw new HttpError(409, 'Ya existe un rol con ese nombre.')
    }
    const timestamp = now().toISOString()
    run(
      db,
      'UPDATE workspace_roles SET name = ?, color = ?, permissions = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      nextName,
      nextColor,
      JSON.stringify(nextPermissions),
      timestamp,
      roleId,
      workspaceId,
    )
    const updated = getWorkspaceRoleRow(db, workspaceId, roleId)
    if (!updated) throw new HttpError(404, 'Rol no encontrado.')
    const role = serializeWorkspaceRole(updated)
    audit(user, workspaceId, 'role.updated', `Actualizó el rol «${role.name}».`, {
      roleId,
      permissions: role.permissions,
      builtin: role.builtin,
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { role }
  })

  app.delete('/api/workspaces/:id/roles/:roleId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const roleId = param(request, 'roleId')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    const row = getWorkspaceRoleRow(db, workspaceId, roleId)
    if (!row) throw new HttpError(404, 'Rol no encontrado.')
    if (row.builtin_key) throw new HttpError(400, 'Los roles base no se pueden eliminar.')
    tx(db, () => {
      const affectedChannels = removeRoleFromChannelConfigs(db, workspaceId, roleId)
      run(db, 'DELETE FROM workspace_roles WHERE id = ? AND workspace_id = ?', roleId, workspaceId)
      for (const channelId of affectedChannels) syncPrivateChannelMembers(db, channelId)
      audit(user, workspaceId, 'role.deleted', `Eliminó el rol «${row.name}».`, {
        roleId,
        name: row.name,
      })
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { ok: true }
  })

  // Emojis personalizados.
  app.post('/api/workspaces/:id/emojis', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    let rawName = ''
    let fileBuffer: Buffer | null = null
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field') {
          if (part.fieldname === 'name') rawName = String(part.value ?? '')
        } else if (part.fieldname === 'file') {
          if (fileBuffer) throw new HttpError(400, 'Sube un solo archivo de emoji.')
          fileBuffer = await part.toBuffer()
        } else {
          part.file.resume()
        }
      }
    } catch (error) {
      if (error instanceof HttpError) throw error
      if (isUploadTooLarge(error)) {
        throw new HttpError(413, 'El emoji supera el límite de 128 KB.')
      }
      throw error
    }
    const name = normalizeCustomEmojiName(rawName)
    if (!/^[a-z0-9][a-z0-9_+-]{1,31}$/.test(name)) {
      throw new HttpError(
        400,
        'El nombre debe tener entre 2 y 32 letras minúsculas, números, _, + o -, y empezar por letra o número.',
      )
    }
    if (!fileBuffer) throw new HttpError(400, 'Elige una imagen para el emoji.')
    if (fileBuffer.length === 0) throw new HttpError(400, 'El archivo está vacío.')
    if (fileBuffer.length > CUSTOM_EMOJI_MAX_BYTES) {
      throw new HttpError(413, 'El emoji supera el límite de 128 KB.')
    }
    const mime = detectImageMime(fileBuffer)
    if (!mime) throw new HttpError(400, 'Usa una imagen PNG, JPG, GIF o WebP.')
    const count =
      get<{ count: number }>(
        db,
        'SELECT COUNT(*) AS count FROM custom_emojis WHERE workspace_id = ?',
        workspaceId,
      )?.count ?? 0
    if (count >= CUSTOM_EMOJI_MAX_PER_WORKSPACE) {
      throw new HttpError(
        400,
        `El espacio llegó al límite de ${CUSTOM_EMOJI_MAX_PER_WORKSPACE} emojis personalizados.`,
      )
    }
    const duplicate = get<{ id: string }>(
      db,
      'SELECT id FROM custom_emojis WHERE workspace_id = ? AND normalized = ?',
      workspaceId,
      name,
    )
    if (duplicate) throw new HttpError(409, 'Ya existe un emoji con ese nombre.')
    const dir = path.join(config.uploadsDir, 'emojis')
    mkdirSync(dir, { recursive: true })
    const id = randomUUID()
    const fileKey = randomUUID()
    await writeFile(path.join(dir, fileKey), fileBuffer, { flag: 'wx' })
    const createdAt = now().toISOString()
    try {
      run(
        db,
        `INSERT INTO custom_emojis
           (id, workspace_id, name, normalized, mime, size, file_key, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        workspaceId,
        name,
        name,
        mime,
        fileBuffer.length,
        fileKey,
        user.id,
        createdAt,
      )
    } catch (error) {
      safeRemove(dir, fileKey)
      throw error
    }
    const row = get<CustomEmojiRow>(db, 'SELECT * FROM custom_emojis WHERE id = ?', id)
    if (!row) throw new HttpError(500, 'No se pudo guardar el emoji.')
    audit(user, workspaceId, 'emoji.created', `Subió el emoji :${name}:.`, {
      emojiId: id,
      name,
      mime,
      size: fileBuffer.length,
    })
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    reply.code(201)
    return { emoji: serializeCustomEmoji(row) }
  })

  app.delete('/api/workspaces/:id/emojis/:emojiId', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const emojiId = param(request, 'emojiId')
    requireWorkspaceAdmin(db, workspaceId, user.id)
    const row = get<CustomEmojiRow>(
      db,
      'SELECT * FROM custom_emojis WHERE id = ? AND workspace_id = ?',
      emojiId,
      workspaceId,
    )
    if (!row) throw new HttpError(404, 'Emoji no encontrado.')
    const token = `:${row.name}:`
    const affected = all<{ id: string; channel_id: string; parent_id: string | null }>(
      db,
      `SELECT DISTINCT m.id, m.channel_id, m.parent_id
       FROM reactions r JOIN messages m ON m.id = r.message_id
       WHERE r.emoji = ? AND m.workspace_id = ?`,
      token,
      workspaceId,
    )
    tx(db, () => {
      run(
        db,
        `DELETE FROM reactions
         WHERE emoji = ? AND message_id IN (SELECT id FROM messages WHERE workspace_id = ?)`,
        token,
        workspaceId,
      )
      run(db, 'DELETE FROM custom_emojis WHERE id = ? AND workspace_id = ?', emojiId, workspaceId)
      audit(user, workspaceId, 'emoji.deleted', `Eliminó el emoji :${row.name}:.`, {
        emojiId,
        name: row.name,
      })
    })
    safeRemove(path.join(config.uploadsDir, 'emojis'), row.file_key)
    for (const affectedMessage of affected) {
      const messageRow = get<MessageRow>(
        db,
        'SELECT * FROM messages WHERE id = ?',
        affectedMessage.id,
      )
      if (!messageRow) continue
      hub.emitToChannel(affectedMessage.channel_id, {
        type: 'message.reactions',
        messageId: affectedMessage.id,
        channelId: affectedMessage.channel_id,
        parentId: affectedMessage.parent_id,
        reactions: serializeMessage(db, messageRow, user.id).reactions,
      })
    }
    hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    return { ok: true }
  })

  app.get('/api/workspaces/:id/emojis/:emojiId/image', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const emojiId = param(request, 'emojiId')
    requireWorkspaceMember(db, workspaceId, user.id)
    const row = get<CustomEmojiRow>(
      db,
      'SELECT * FROM custom_emojis WHERE id = ? AND workspace_id = ?',
      emojiId,
      workspaceId,
    )
    if (!row) throw new HttpError(404, 'Emoji no encontrado.')
    const dir = path.resolve(config.uploadsDir, 'emojis')
    const target = path.resolve(dir, row.file_key)
    if (!target.startsWith(`${dir}${path.sep}`) || !existsSync(target)) {
      throw new HttpError(404, 'Emoji no encontrado.')
    }
    reply
      .header('Content-Type', row.mime)
      .header('Content-Disposition', 'inline')
      .header('Cache-Control', 'private, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff')
    return reply.send(createReadStream(target))
  })
}
