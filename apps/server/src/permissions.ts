import { randomUUID } from 'node:crypto'
import {
  CHANNEL_PERMISSION_KEYS,
  type ChannelPermissionKey,
  type ChannelPermissionOverrides,
  WORKSPACE_PERMISSION_KEYS,
  type WorkspacePermissionKey,
  type WorkspaceRole,
  type WorkspaceRoleInfo,
} from '@nexo/shared'
import { all, type Db, get, run } from './db.js'
import { HttpError } from './errors.js'
import type { ChannelRow } from './store.js'

export const BUILTIN_ROLE_DEFAULTS: Record<
  WorkspaceRole,
  { name: string; color: string; permissions: WorkspacePermissionKey[] }
> = {
  owner: {
    name: 'Propietario',
    color: '#2f8f7a',
    permissions: [...WORKSPACE_PERMISSION_KEYS],
  },
  admin: {
    name: 'Administrador',
    color: '#5b7fc7',
    permissions: [...WORKSPACE_PERMISSION_KEYS],
  },
  member: {
    name: 'Miembro',
    color: '#6b7280',
    permissions: ['useCalls'],
  },
}

const BUILTIN_KEYS: readonly WorkspaceRole[] = ['owner', 'admin', 'member']
const ALL_WORKSPACE_PERMISSIONS = new Set<string>(WORKSPACE_PERMISSION_KEYS)
const ALL_CHANNEL_PERMISSIONS = new Set<string>(CHANNEL_PERMISSION_KEYS)

export interface WorkspaceRoleRow {
  id: string
  workspace_id: string
  name: string
  color: string
  permissions: string
  builtin_key: WorkspaceRole | null
  created_at: string
  updated_at: string
}

export function parseWorkspacePermissionList(raw: unknown): WorkspacePermissionKey[] {
  let parsed = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw) as unknown
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []
  const unique: WorkspacePermissionKey[] = []
  for (const value of parsed) {
    if (typeof value === 'string' && ALL_WORKSPACE_PERMISSIONS.has(value)) {
      const key = value as WorkspacePermissionKey
      if (!unique.includes(key)) unique.push(key)
    }
  }
  return unique
}

export function serializeWorkspaceRole(row: WorkspaceRoleRow): WorkspaceRoleInfo {
  const builtinKey = row.builtin_key
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    color: row.color,
    permissions: parseWorkspacePermissionList(row.permissions),
    builtin: builtinKey !== null,
    builtinKey,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function listWorkspaceRoles(db: Db, workspaceId: string): WorkspaceRoleInfo[] {
  const rows = all<WorkspaceRoleRow>(
    db,
    `SELECT * FROM workspace_roles
     WHERE workspace_id = ?
     ORDER BY CASE builtin_key WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END,
       lower(name) ASC, rowid ASC`,
    workspaceId,
  )
  return rows.map(serializeWorkspaceRole)
}

export function getWorkspaceRoleRow(
  db: Db,
  workspaceId: string,
  roleId: string,
): WorkspaceRoleRow | undefined {
  return get<WorkspaceRoleRow>(
    db,
    'SELECT * FROM workspace_roles WHERE id = ? AND workspace_id = ?',
    roleId,
    workspaceId,
  )
}

export function getBuiltinWorkspaceRole(
  db: Db,
  workspaceId: string,
  builtinKey: WorkspaceRole,
): WorkspaceRoleRow | undefined {
  return get<WorkspaceRoleRow>(
    db,
    'SELECT * FROM workspace_roles WHERE workspace_id = ? AND builtin_key = ?',
    workspaceId,
    builtinKey,
  )
}

/** Crea los tres roles base de un espacio si todavía no existen. */
export function seedDefaultWorkspaceRoles(
  db: Db,
  workspaceId: string,
  now = new Date().toISOString(),
): void {
  for (const key of BUILTIN_KEYS) {
    const defaults = BUILTIN_ROLE_DEFAULTS[key]
    run(
      db,
      `INSERT OR IGNORE INTO workspace_roles
         (id, workspace_id, name, color, permissions, builtin_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      `role-${workspaceId}-${key}`,
      workspaceId,
      defaults.name,
      defaults.color,
      JSON.stringify(defaults.permissions),
      key,
      now,
      now,
    )
  }
}

export function getMemberRoleIds(db: Db, workspaceId: string, userId: string): string[] {
  const member = get<{ role: WorkspaceRole }>(
    db,
    'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
    workspaceId,
    userId,
  )
  if (!member) return []
  const builtin = getBuiltinWorkspaceRole(db, workspaceId, member.role)
  const assigned = all<{ role_id: string }>(
    db,
    `SELECT wmr.role_id FROM workspace_member_roles wmr
     JOIN workspace_roles wr ON wr.id = wmr.role_id AND wr.workspace_id = wmr.workspace_id
     WHERE wmr.workspace_id = ? AND wmr.user_id = ?`,
    workspaceId,
    userId,
  ).map((row) => row.role_id)
  const ids = new Set(assigned)
  if (builtin) ids.add(builtin.id)
  return [...ids]
}

/**
 * Sustituye los roles propios asignados; conserva siempre el rol base.
 * Usa un savepoint para ser atómica también cuando la llama una ruta que ya
 * abrió su propia transacción.
 */
export function setMemberCustomRoles(
  db: Db,
  workspaceId: string,
  userId: string,
  roleIds: string[],
): void {
  const savepoint = `set_member_custom_roles_${randomUUID().replace(/-/g, '')}`
  db.exec(`SAVEPOINT ${savepoint}`)
  try {
    run(
      db,
      `DELETE FROM workspace_member_roles
       WHERE workspace_id = ? AND user_id = ?
         AND role_id IN (SELECT id FROM workspace_roles WHERE workspace_id = ? AND builtin_key IS NULL)`,
      workspaceId,
      userId,
      workspaceId,
    )
    const now = new Date().toISOString()
    for (const roleId of [...new Set(roleIds)]) {
      run(
        db,
        `INSERT OR IGNORE INTO workspace_member_roles (workspace_id, user_id, role_id, assigned_at)
         VALUES (?, ?, ?, ?)`,
        workspaceId,
        userId,
        roleId,
        now,
      )
    }
    db.exec(`RELEASE SAVEPOINT ${savepoint}`)
  } catch (error) {
    db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`)
    db.exec(`RELEASE SAVEPOINT ${savepoint}`)
    throw error
  }
}

/** Ajusta la asignación del rol base despues de cambiar `workspace_members.role`. */
export function syncBuiltinRoleAssignment(
  db: Db,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): void {
  if (!getBuiltinWorkspaceRole(db, workspaceId, role)) {
    seedDefaultWorkspaceRoles(db, workspaceId)
  }
  const builtin = getBuiltinWorkspaceRole(db, workspaceId, role)
  run(
    db,
    `DELETE FROM workspace_member_roles
     WHERE workspace_id = ? AND user_id = ?
       AND role_id IN (SELECT id FROM workspace_roles WHERE workspace_id = ? AND builtin_key IS NOT NULL)`,
    workspaceId,
    userId,
    workspaceId,
  )
  if (builtin) {
    run(
      db,
      `INSERT OR IGNORE INTO workspace_member_roles (workspace_id, user_id, role_id, assigned_at)
       VALUES (?, ?, ?, ?)`,
      workspaceId,
      userId,
      builtin.id,
      new Date().toISOString(),
    )
  }
}

export function getEffectiveWorkspacePermissions(
  db: Db,
  workspaceId: string,
  userId: string,
): WorkspacePermissionKey[] {
  const membership = get<{ role: WorkspaceRole }>(
    db,
    `SELECT role FROM workspace_members
     WHERE workspace_id = ? AND user_id = ? AND suspended_at IS NULL`,
    workspaceId,
    userId,
  )
  if (!membership) return []
  // El propietario del espacio siempre conserva todos los permisos. No se
  // consultan sus roles propios ni el rol base `owner` (inmutable): esta regla
  // garantiza que nunca pierda el control del espacio.
  if (membership.role === 'owner') return [...WORKSPACE_PERMISSION_KEYS]
  const permissions = new Set<WorkspacePermissionKey>()
  const roleIds = new Set(getMemberRoleIds(db, workspaceId, userId))
  const builtin = getBuiltinWorkspaceRole(db, workspaceId, membership.role)
  if (builtin) roleIds.add(builtin.id)
  for (const roleId of roleIds) {
    const row = getWorkspaceRoleRow(db, workspaceId, roleId)
    if (!row) {
      for (const key of BUILTIN_KEYS) {
        if (key === membership.role) {
          for (const permission of BUILTIN_ROLE_DEFAULTS[key].permissions)
            permissions.add(permission)
        }
      }
      continue
    }
    for (const permission of parseWorkspacePermissionList(row.permissions))
      permissions.add(permission)
  }
  return WORKSPACE_PERMISSION_KEYS.filter((key) => permissions.has(key))
}

export function hasWorkspacePermission(
  db: Db,
  workspaceId: string,
  userId: string,
  permission: WorkspacePermissionKey,
): boolean {
  const membership = get<{ role: WorkspaceRole }>(
    db,
    `SELECT role FROM workspace_members
     WHERE workspace_id = ? AND user_id = ? AND suspended_at IS NULL`,
    workspaceId,
    userId,
  )
  if (!membership) return false
  // El propietario del espacio siempre tiene todos los permisos.
  if (membership.role === 'owner') return true
  return getEffectiveWorkspacePermissions(db, workspaceId, userId).includes(permission)
}

export function requireWorkspacePermission(
  db: Db,
  workspaceId: string,
  userId: string,
  permission: WorkspacePermissionKey,
  message = 'No tienes permiso para hacer esto en este espacio.',
): { role: WorkspaceRole } {
  const membership = get<{ role: WorkspaceRole }>(
    db,
    `SELECT role FROM workspace_members
     WHERE workspace_id = ? AND user_id = ? AND suspended_at IS NULL`,
    workspaceId,
    userId,
  )
  if (!membership) throw new HttpError(404, 'Espacio no encontrado o sin acceso.')
  if (!hasWorkspacePermission(db, workspaceId, userId, permission)) {
    throw new HttpError(403, message, 'FORBIDDEN')
  }
  return membership
}

export function parseChannelPermissionOverrides(raw: unknown): ChannelPermissionOverrides {
  let parsed = raw
  if (typeof raw === 'string') {
    if (!raw.trim()) return {}
    try {
      parsed = JSON.parse(raw) as unknown
    } catch {
      return {}
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const source = parsed as Record<string, unknown>
  const result: ChannelPermissionOverrides = {}
  for (const key of CHANNEL_PERMISSION_KEYS) {
    const value = source[key]
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const rule = value as { roleIds?: unknown; userIds?: unknown }
    const roleIds = Array.isArray(rule.roleIds)
      ? [
          ...new Set(
            rule.roleIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
          ),
        ]
      : []
    const userIds = Array.isArray(rule.userIds)
      ? [
          ...new Set(
            rule.userIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
          ),
        ]
      : []
    if (!ALL_CHANNEL_PERMISSIONS.has(key)) continue
    result[key as ChannelPermissionKey] = { roleIds, userIds }
  }
  return result
}

export function serializeChannelPermissionOverrides(overrides: ChannelPermissionOverrides): string {
  const clean: ChannelPermissionOverrides = {}
  for (const key of CHANNEL_PERMISSION_KEYS) {
    const rule = overrides[key]
    if (!rule) continue
    clean[key] = { roleIds: [...new Set(rule.roleIds)], userIds: [...new Set(rule.userIds)] }
  }
  return JSON.stringify(clean)
}

export function getChannelAccess(
  db: Db,
  channelId: string,
): { roleIds: string[]; userIds: string[] } {
  const roleIds = all<{ role_id: string }>(
    db,
    'SELECT role_id FROM channel_access_roles WHERE channel_id = ? ORDER BY role_id',
    channelId,
  ).map((row) => row.role_id)
  const userIds = all<{ user_id: string }>(
    db,
    'SELECT user_id FROM channel_access_users WHERE channel_id = ? ORDER BY user_id',
    channelId,
  ).map((row) => row.user_id)
  return { roleIds, userIds }
}

export function setChannelAccess(
  db: Db,
  channelId: string,
  input: { roleIds: string[]; userIds: string[] },
): void {
  run(db, 'DELETE FROM channel_access_roles WHERE channel_id = ?', channelId)
  run(db, 'DELETE FROM channel_access_users WHERE channel_id = ?', channelId)
  for (const roleId of [...new Set(input.roleIds)]) {
    run(
      db,
      'INSERT OR IGNORE INTO channel_access_roles (channel_id, role_id) VALUES (?, ?)',
      channelId,
      roleId,
    )
  }
  for (const userId of [...new Set(input.userIds)]) {
    run(
      db,
      'INSERT OR IGNORE INTO channel_access_users (channel_id, user_id) VALUES (?, ?)',
      channelId,
      userId,
    )
  }
}

export function validateRoleIds(db: Db, workspaceId: string, roleIds: string[]): void {
  for (const roleId of roleIds) {
    if (!getWorkspaceRoleRow(db, workspaceId, roleId)) {
      throw new HttpError(400, 'Algún rol no pertenece a este espacio.')
    }
  }
}

export function validateWorkspaceUserIds(db: Db, workspaceId: string, userIds: string[]): void {
  for (const userId of userIds) {
    const member = get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
      workspaceId,
      userId,
    )
    if (!member) throw new HttpError(400, 'Alguna persona no pertenece a este espacio.')
  }
}

/**
 * Mantiene `channel_members` al día para canales privados: tienen acceso el
 * propietario del espacio, las personas permitidas y quienes tienen un rol permitido.
 */
export function syncPrivateChannelMembers(
  db: Db,
  channelId: string,
  now = new Date().toISOString(),
): void {
  const channel = get<{ id: string; workspace_id: string; kind: string }>(
    db,
    'SELECT id, workspace_id, kind FROM channels WHERE id = ?',
    channelId,
  )
  if (!channel || channel.kind !== 'private') return
  const access = getChannelAccess(db, channelId)
  const allowed = new Set<string>()
  const members = all<{ user_id: string; role: WorkspaceRole }>(
    db,
    `SELECT user_id, role FROM workspace_members
     WHERE workspace_id = ? AND suspended_at IS NULL`,
    channel.workspace_id,
  )
  for (const userId of access.userIds) allowed.add(userId)
  if (access.roleIds.length > 0) {
    const roleSet = new Set(access.roleIds)
    for (const member of members) {
      const memberRoleIds = getMemberRoleIds(db, channel.workspace_id, member.user_id)
      if (memberRoleIds.some((roleId) => roleSet.has(roleId))) allowed.add(member.user_id)
    }
  }
  const existing = all<{ user_id: string }>(
    db,
    'SELECT user_id FROM channel_members WHERE channel_id = ?',
    channelId,
  ).map((row) => row.user_id)
  for (const userId of existing) {
    if (!allowed.has(userId)) {
      run(db, 'DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?', channelId, userId)
    }
  }
  for (const userId of allowed) {
    run(
      db,
      `INSERT OR IGNORE INTO channel_members (channel_id, user_id, role, joined_at)
       VALUES (?, ?, 'member', ?)`,
      channelId,
      userId,
      now,
    )
  }
}

export function syncWorkspacePrivateChannels(db: Db, workspaceId: string): void {
  const channels = all<{ id: string }>(
    db,
    "SELECT id FROM channels WHERE workspace_id = ? AND kind = 'private'",
    workspaceId,
  )
  for (const channel of channels) syncPrivateChannelMembers(db, channel.id)
}

export function effectiveChannelPermission(
  db: Db,
  channel: Pick<ChannelRow, 'id' | 'workspace_id' | 'kind' | 'created_by' | 'permission_overrides'>,
  userId: string,
  permission: ChannelPermissionKey,
): boolean {
  const membership = get<{ role: WorkspaceRole }>(
    db,
    `SELECT role FROM workspace_members
     WHERE workspace_id = ? AND user_id = ? AND suspended_at IS NULL`,
    channel.workspace_id,
    userId,
  )
  if (!membership) return false
  if (channel.kind === 'dm') return true
  if (membership.role === 'owner') return true
  const overrides = parseChannelPermissionOverrides(channel.permission_overrides)
  const rule = overrides[permission]
  if (rule) {
    if (rule.userIds.includes(userId)) return true
    if (rule.roleIds.length > 0) {
      const roleIds = getMemberRoleIds(db, channel.workspace_id, userId)
      if (roleIds.some((roleId) => rule.roleIds.includes(roleId))) return true
    }
    return false
  }
  if (permission === 'manageChannel') {
    return (
      hasWorkspacePermission(db, channel.workspace_id, userId, 'manageChannels') ||
      channel.created_by === userId
    )
  }
  return true
}

export function getChannelAbilityMap(
  db: Db,
  channel: Pick<ChannelRow, 'id' | 'workspace_id' | 'kind' | 'created_by' | 'permission_overrides'>,
  userId: string,
): Record<ChannelPermissionKey, boolean> {
  const map = {} as Record<ChannelPermissionKey, boolean>
  for (const key of CHANNEL_PERMISSION_KEYS) {
    map[key] = effectiveChannelPermission(db, channel, userId, key)
  }
  return map
}

export function requireChannelPermission(
  db: Db,
  channel: Pick<ChannelRow, 'id' | 'workspace_id' | 'kind' | 'created_by' | 'permission_overrides'>,
  userId: string,
  permission: ChannelPermissionKey,
  message = 'No tienes permiso para hacer esto en este canal.',
): void {
  if (!effectiveChannelPermission(db, channel, userId, permission)) {
    throw new HttpError(403, message, 'FORBIDDEN')
  }
}

export function isWorkspaceModerator(
  db: Db,
  channel: Pick<ChannelRow, 'id' | 'workspace_id' | 'kind' | 'created_by' | 'permission_overrides'>,
  userId: string,
): boolean {
  const membership = get<{ role: WorkspaceRole }>(
    db,
    `SELECT role FROM workspace_members
     WHERE workspace_id = ? AND user_id = ? AND suspended_at IS NULL`,
    channel.workspace_id,
    userId,
  )
  if (!membership) return false
  if (membership.role === 'owner') return true
  return (
    hasWorkspacePermission(db, channel.workspace_id, userId, 'moderateMessages') ||
    effectiveChannelPermission(db, channel, userId, 'manageChannel')
  )
}

/** Quita un rol de las sobrescrituras de permisos de todos los canales del espacio. */
export function removeRoleFromChannelConfigs(
  db: Db,
  workspaceId: string,
  roleId: string,
): string[] {
  const channels = all<{ id: string; permission_overrides: string }>(
    db,
    'SELECT id, permission_overrides FROM channels WHERE workspace_id = ?',
    workspaceId,
  )
  const affected: string[] = []
  for (const channel of channels) {
    const overrides = parseChannelPermissionOverrides(channel.permission_overrides)
    let changed = false
    for (const key of CHANNEL_PERMISSION_KEYS) {
      const rule = overrides[key]
      if (!rule || !rule.roleIds.includes(roleId)) continue
      rule.roleIds = rule.roleIds.filter((id) => id !== roleId)
      changed = true
    }
    if (changed) {
      run(
        db,
        'UPDATE channels SET permission_overrides = ? WHERE id = ?',
        serializeChannelPermissionOverrides(overrides),
        channel.id,
      )
      affected.push(channel.id)
    }
  }
  const accessChannels = all<{ channel_id: string }>(
    db,
    `SELECT car.channel_id FROM channel_access_roles car
     JOIN channels c ON c.id = car.channel_id
     WHERE c.workspace_id = ? AND car.role_id = ?`,
    workspaceId,
    roleId,
  ).map((row) => row.channel_id)
  run(
    db,
    `DELETE FROM channel_access_roles
     WHERE role_id = ? AND channel_id IN (SELECT id FROM channels WHERE workspace_id = ?)`,
    roleId,
    workspaceId,
  )
  for (const channelId of accessChannels) {
    if (!affected.includes(channelId)) affected.push(channelId)
  }
  return affected
}

/** Crea un rol propio; el llamador valida nombre, color y permisos. */
export function insertCustomRole(
  db: Db,
  input: {
    workspaceId: string
    name: string
    color: string
    permissions: WorkspacePermissionKey[]
    now?: string
  },
): WorkspaceRoleInfo {
  const id = randomUUID()
  const now = input.now ?? new Date().toISOString()
  run(
    db,
    `INSERT INTO workspace_roles
       (id, workspace_id, name, color, permissions, builtin_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
    id,
    input.workspaceId,
    input.name,
    input.color,
    JSON.stringify(input.permissions),
    now,
    now,
  )
  const row = getWorkspaceRoleRow(db, input.workspaceId, id)
  if (!row) throw new HttpError(500, 'No se pudo crear el rol.')
  return serializeWorkspaceRole(row)
}

/** Crea los roles base y asigna el rol base de cada miembro tras una importación. */
export function seedRolesForWorkspaceMembers(
  db: Db,
  workspaceId: string,
  now = new Date().toISOString(),
): void {
  seedDefaultWorkspaceRoles(db, workspaceId, now)
  const members = all<{ user_id: string; role: WorkspaceRole }>(
    db,
    'SELECT user_id, role FROM workspace_members WHERE workspace_id = ?',
    workspaceId,
  )
  for (const member of members) {
    syncBuiltinRoleAssignment(db, workspaceId, member.user_id, member.role)
  }
}
