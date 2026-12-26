import {
  CHANNEL_PERMISSIONS,
  type ChannelPermissionKey,
  type ChannelPermissionOverrides,
  type ChannelPermissionRule,
  WORKSPACE_PERMISSIONS,
  type WorkspacePermissionKey,
  type WorkspaceRoleInfo,
} from '@nexo/shared'

export interface PermissionPerson {
  id: string
  name: string
  isAgent?: boolean
}

export interface ChannelPermissionAudience {
  inherited: boolean
  text: string
  roles: WorkspaceRoleInfo[]
  users: PermissionPerson[]
}

export function workspacePermissionLabel(key: WorkspacePermissionKey): string {
  return WORKSPACE_PERMISSIONS.find((permission) => permission.key === key)?.label ?? key
}

export function channelPermissionLabel(key: ChannelPermissionKey): string {
  return CHANNEL_PERMISSIONS.find((permission) => permission.key === key)?.label ?? key
}

export function hasWorkspacePermission(
  permissions: readonly WorkspacePermissionKey[] | undefined,
  key: WorkspacePermissionKey,
): boolean {
  return Boolean(permissions?.includes(key))
}

export function resolveRoles(
  roles: readonly WorkspaceRoleInfo[],
  roleIds: readonly string[],
): WorkspaceRoleInfo[] {
  return roleIds
    .map((roleId) => roles.find((role) => role.id === roleId))
    .filter((role): role is WorkspaceRoleInfo => Boolean(role))
}

export function resolvePeople(
  people: readonly PermissionPerson[],
  userIds: readonly string[],
): PermissionPerson[] {
  return userIds
    .map((userId) => people.find((person) => person.id === userId))
    .filter((person): person is PermissionPerson => Boolean(person))
}

export function rolePermissionsText(permissions: readonly WorkspacePermissionKey[]): string {
  if (permissions.length === 0) return 'Sin permisos de administración'
  return WORKSPACE_PERMISSIONS.filter((permission) => permissions.includes(permission.key))
    .map((permission) => permission.label)
    .join(', ')
}

export function customRolesForMember(
  roles: readonly WorkspaceRoleInfo[],
  roleIds: readonly string[] | undefined,
): WorkspaceRoleInfo[] {
  if (!roleIds) return []
  return roles.filter((role) => !role.builtin && roleIds.includes(role.id))
}

export function channelPermissionAudience(
  key: ChannelPermissionKey,
  override: ChannelPermissionRule | undefined,
  roles: readonly WorkspaceRoleInfo[],
  people: readonly PermissionPerson[],
): ChannelPermissionAudience {
  const definition = CHANNEL_PERMISSIONS.find((permission) => permission.key === key)
  if (!override) {
    return {
      inherited: true,
      text: definition?.inheritedLabel ?? 'Hereda del espacio',
      roles: [],
      users: [],
    }
  }
  const allowedRoles = resolveRoles(roles, override.roleIds)
  const allowedUsers = resolvePeople(people, override.userIds)
  if (allowedRoles.length === 0 && allowedUsers.length === 0) {
    return {
      inherited: false,
      text: 'Solo el propietario del espacio',
      roles: [],
      users: [],
    }
  }
  const parts: string[] = []
  if (allowedRoles.length > 0) {
    parts.push(`Roles: ${allowedRoles.map((role) => role.name).join(', ')}`)
  }
  if (allowedUsers.length > 0) {
    parts.push(`Personas: ${allowedUsers.map((person) => person.name).join(', ')}`)
  }
  return { inherited: false, text: parts.join(' · '), roles: allowedRoles, users: allowedUsers }
}

export function channelAccessText(
  accessRoleIds: readonly string[],
  accessUserIds: readonly string[],
  roles: readonly WorkspaceRoleInfo[],
  people: readonly PermissionPerson[],
): string {
  const allowedRoles = resolveRoles(roles, accessRoleIds)
  const allowedUsers = resolvePeople(people, accessUserIds)
  if (allowedRoles.length === 0 && allowedUsers.length === 0) {
    return 'Sin roles ni personas permitidos'
  }
  const parts: string[] = []
  if (allowedRoles.length > 0) {
    parts.push(`Roles: ${allowedRoles.map((role) => role.name).join(', ')}`)
  }
  if (allowedUsers.length > 0) {
    parts.push(`Personas: ${allowedUsers.map((person) => person.name).join(', ')}`)
  }
  return parts.join(' · ')
}

export function toggleId(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]
}

export function enabledPermissionOverrides(
  overrides: Partial<Record<ChannelPermissionKey, ChannelPermissionRule | undefined>>,
): ChannelPermissionOverrides {
  const result: Partial<Record<ChannelPermissionKey, ChannelPermissionRule>> = {}
  for (const key of ['write', 'react', 'openThreads', 'invite', 'manageChannel'] as const) {
    const rule = overrides[key]
    if (rule) result[key] = { roleIds: [...rule.roleIds], userIds: [...rule.userIds] }
  }
  return result
}
