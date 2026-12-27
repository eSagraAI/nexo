import type { WorkspaceRoleInfo } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  channelAccessText,
  channelPermissionAudience,
  customRolesForMember,
  enabledPermissionOverrides,
  hasWorkspacePermission,
  resolveRoles,
  rolePermissionsText,
  toggleId,
} from './permissions'

const roles: WorkspaceRoleInfo[] = [
  {
    id: 'r-owner',
    workspaceId: 'w',
    name: 'Propietario',
    color: '#2f8f7a',
    permissions: ['manageChannels', 'viewAudit'],
    builtin: true,
    builtinKey: 'owner',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'r-editor',
    workspaceId: 'w',
    name: 'Moderador',
    color: '#3f8ea6',
    permissions: ['moderateMessages', 'viewAudit'],
    builtin: false,
    builtinKey: null,
    createdAt: '',
    updatedAt: '',
  },
]

const people = [
  { id: 'u-1', name: 'Bob' },
  { id: 'u-2', name: 'Carol' },
]

describe('ayudas de permisos y roles', () => {
  it('resuelve roles, personas y permisos con etiquetas legibles', () => {
    expect(resolveRoles(roles, ['r-editor', 'no-existe']).map((role) => role.name)).toEqual([
      'Moderador',
    ])
    expect(customRolesForMember(roles, ['r-owner', 'r-editor']).map((role) => role.id)).toEqual([
      'r-editor',
    ])
    expect(rolePermissionsText(['viewAudit', 'moderateMessages'])).toBe(
      'Moderar mensajes, Ver auditoría',
    )
    expect(rolePermissionsText([])).toBe('Sin permisos de administración')
    expect(hasWorkspacePermission(['manageAgents'], 'manageAgents')).toBe(true)
    expect(hasWorkspacePermission(['manageAgents'], 'viewAudit')).toBe(false)
  })

  it('describe permiso heredado, personalizado y vacío', () => {
    expect(channelPermissionAudience('write', undefined, roles, people)).toMatchObject({
      inherited: true,
      text: 'Cualquier miembro con acceso al canal',
    })
    expect(
      channelPermissionAudience(
        'write',
        { roleIds: ['r-editor'], userIds: ['u-2'] },
        roles,
        people,
      ),
    ).toMatchObject({
      inherited: false,
      text: 'Roles: Moderador · Personas: Carol',
    })
    expect(
      channelPermissionAudience('manageChannel', { roleIds: [], userIds: [] }, roles, people),
    ).toEqual({
      inherited: false,
      text: 'Solo el propietario del espacio',
      roles: [],
      users: [],
    })
  })

  it('resume el acceso privado y conserva solo sobrescrituras activas', () => {
    expect(channelAccessText(['r-editor'], ['u-1'], roles, people)).toBe(
      'Roles: Moderador · Personas: Bob',
    )
    expect(channelAccessText([], [], roles, people)).toBe('Sin roles ni personas permitidos')
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b'])
    expect(
      enabledPermissionOverrides({
        write: { roleIds: ['r-editor'], userIds: [] },
        react: undefined,
      }),
    ).toEqual({ write: { roleIds: ['r-editor'], userIds: [] } })
  })
})
