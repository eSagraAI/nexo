import { describe, expect, it } from 'vitest'
import {
  canManageGroupMember,
  filterDmCandidates,
  GROUP_DM_COLORS,
  groupColorFor,
  groupInitials,
  groupNamePreview,
  toggleGroupMember,
} from './dm'

describe('mensajes directos de grupo: utilidades del cliente', () => {
  it('genera nombres e iniciales a partir de las personas del grupo', () => {
    expect(groupNamePreview([])).toBe('Grupo')
    expect(groupNamePreview(['Ana López', 'Luis Pérez', 'Marta Ruiz'])).toBe('Ana, Luis, Marta')
    expect(groupNamePreview(['Ana', 'Luis', 'Marta', 'Nora', 'Iván', 'Sol'])).toBe(
      'Ana, Luis, Marta y 3 más',
    )
    expect(groupInitials([])).toBe('G')
    expect(groupInitials(['Ana López'])).toBe('AN')
    expect(groupInitials(['Ana López', 'Luis Pérez', 'Marta Ruiz'])).toBe('AL')
  })

  it('elige un color estable de la paleta y filtra personas sin distinguir tildes', () => {
    expect(GROUP_DM_COLORS).toContain(groupColorFor('grupo-1'))
    expect(groupColorFor('grupo-1')).toBe(groupColorFor('grupo-1'))
    const people = [{ name: 'Iván Núñez' }, { name: 'Lucía Paz' }, { name: 'Marta Ruiz' }]
    expect(filterDmCandidates(people, 'ivan')).toEqual([{ name: 'Iván Núñez' }])
    expect(filterDmCandidates(people, 'LUCIA')).toEqual([{ name: 'Lucía Paz' }])
    expect(filterDmCandidates(people, '')).toHaveLength(3)
    expect(filterDmCandidates(people, 'nadie')).toEqual([])
  })

  it('selecciona y quita personas manteniendo el orden de elección', () => {
    let selected: string[] = []
    selected = toggleGroupMember(selected, 'bob')
    selected = toggleGroupMember(selected, 'carol')
    selected = toggleGroupMember(selected, 'ana')
    expect(selected).toEqual(['bob', 'carol', 'ana'])
    selected = toggleGroupMember(selected, 'carol')
    expect(selected).toEqual(['bob', 'ana'])
  })

  it('permite salir a cualquiera y quitar a otras personas solo a quien creó el grupo o administra', () => {
    expect(canManageGroupMember({ meId: 'bob', targetId: 'bob', myWorkspaceRole: 'member' })).toBe(
      true,
    )
    expect(
      canManageGroupMember({
        meId: 'bob',
        targetId: 'carol',
        myWorkspaceRole: 'member',
        dmOwnerId: 'bob',
      }),
    ).toBe(true)
    expect(
      canManageGroupMember({
        meId: 'bob',
        targetId: 'carol',
        myWorkspaceRole: 'admin',
        dmOwnerId: 'alice',
      }),
    ).toBe(true)
    expect(
      canManageGroupMember({
        meId: 'bob',
        targetId: 'carol',
        myWorkspaceRole: 'owner',
        dmOwnerId: 'alice',
      }),
    ).toBe(true)
    expect(
      canManageGroupMember({
        meId: 'bob',
        targetId: 'carol',
        myWorkspaceRole: 'member',
        dmOwnerId: 'alice',
      }),
    ).toBe(false)
    expect(
      canManageGroupMember({
        meId: 'bob',
        targetId: 'carol',
        myWorkspaceRole: null,
        dmOwnerId: null,
      }),
    ).toBe(false)
  })
})
