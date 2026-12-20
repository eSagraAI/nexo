import { DM_GROUP_COLORS, type WorkspaceRole } from '@nexo/shared'
import { firstNameOf, normalizeText } from './format'

export const GROUP_DM_COLORS = DM_GROUP_COLORS

/** Nombre de vista previa para un grupo sin nombre propio. */
export function groupNamePreview(names: string[]): string {
  const firsts = names.map(firstNameOf).filter(Boolean)
  if (firsts.length === 0) return 'Grupo'
  if (firsts.length <= 4) return firsts.join(', ')
  return `${firsts.slice(0, 3).join(', ')} y ${firsts.length - 3} más`
}

/** Iniciales para el avatar del grupo. */
export function groupInitials(names: string[]): string {
  const firsts = names.map(firstNameOf).filter(Boolean)
  if (firsts.length === 0) return 'G'
  const first = firsts[0] ?? ''
  if (firsts.length === 1) return first.slice(0, 2).toUpperCase()
  return `${first[0] ?? ''}${firsts[1]?.[0] ?? ''}`.toUpperCase()
}

/** Color estable del grupo cuando no tiene uno guardado. */
export function groupColorFor(seed: string): string {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return GROUP_DM_COLORS[hash % GROUP_DM_COLORS.length] ?? GROUP_DM_COLORS[0]
}

/** Añade o quita una persona de la selección sin cambiar el orden. */
export function toggleGroupMember(selected: string[], userId: string): string[] {
  return selected.includes(userId) ? selected.filter((id) => id !== userId) : [...selected, userId]
}

/** Filtra personas por nombre sin distinguir tildes ni mayúsculas. */
export function filterDmCandidates<T extends { name: string }>(members: T[], query: string): T[] {
  const needle = normalizeText(query)
  if (!needle) return members
  return members.filter((member) => normalizeText(member.name).includes(needle))
}

/**
 * Permisos de gestión de un grupo: cualquiera puede salir de él; solo quien
 * lo creó o una persona administradora del espacio puede quitar a otra.
 */
export function canManageGroupMember(input: {
  meId: string
  targetId: string
  myWorkspaceRole: WorkspaceRole | null | undefined
  dmOwnerId?: string | null
}): boolean {
  if (input.meId === input.targetId) return true
  return (
    input.dmOwnerId === input.meId ||
    input.myWorkspaceRole === 'owner' ||
    input.myWorkspaceRole === 'admin'
  )
}
