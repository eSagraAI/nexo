import type { CallParticipant, CallSnapshot } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  describeMediaError,
  diffCallParticipants,
  findOtherCallForUser,
  formatCallTimer,
  isCallFull,
} from './calls'

function participant(userId: string, name = userId): CallParticipant {
  return {
    userId,
    name,
    avatarColor: '#123456',
    isAgent: false,
    joinedAt: '2026-12-16T10:00:00.000Z',
    muted: false,
    cameraOn: false,
    screenSharing: false,
  }
}

function call(channelId: string, ids: string[], maxParticipants = 6): CallSnapshot {
  return {
    channelId,
    workspaceId: 'w1',
    startedAt: '2026-12-16T10:00:00.000Z',
    maxParticipants,
    participants: ids.map((id) => participant(id)),
  }
}

describe('llamadas: utilidades de cliente', () => {
  it('formatea el temporizador de la llamada', () => {
    expect(formatCallTimer(0)).toBe('00:00')
    expect(formatCallTimer(59_999)).toBe('00:59')
    expect(formatCallTimer(65_000)).toBe('01:05')
    expect(formatCallTimer(3_725_000)).toBe('1:02:05')
  })

  it('detecta quién entra y sale sin avisar de uno mismo ni de los que ya estaban', () => {
    const initial = diffCallParticipants([], [participant('ana'), participant('luis')], 'ana')
    expect(initial.joined.map((item) => item.userId)).toEqual(['luis'])
    expect(initial.nextIds).toEqual(['ana', 'luis'])

    const later = diffCallParticipants(
      ['ana', 'luis'],
      [participant('ana'), participant('luis'), participant('marta')],
      'ana',
    )
    expect(later.joined.map((item) => item.name)).toEqual(['marta'])
    expect(later.leftIds).toEqual([])
    expect(later.nextIds).toEqual(['ana', 'luis', 'marta'])

    const selfJoinsElsewhere = diffCallParticipants(
      ['ana'],
      [participant('ana'), participant('bob')],
      'bob',
    )
    expect(selfJoinsElsewhere.joined).toEqual([])

    const left = diffCallParticipants(
      ['ana', 'luis', 'marta'],
      [participant('ana'), participant('marta')],
      'ana',
    )
    expect(left.leftIds).toEqual(['luis'])
    expect(left.joined).toEqual([])

    const rejoined = diffCallParticipants(
      ['ana', 'marta'],
      [participant('ana'), participant('luis'), participant('marta')],
      'ana',
    )
    expect(rejoined.joined.map((item) => item.userId)).toEqual(['luis'])
  })

  it('avisa antes de unirse si ya estás en otra llamada y marca el tope', () => {
    const calls = [call('general', ['ana']), call('dm-1', ['luis'])]
    expect(findOtherCallForUser(calls, 'ana', 'dm-2')?.channelId).toBe('general')
    expect(findOtherCallForUser(calls, 'ana', 'general')).toBeUndefined()
    expect(findOtherCallForUser(calls, 'marta', 'general')).toBeUndefined()

    const full = call('general', ['a', 'b', 'c'], 3)
    expect(isCallFull(full, 6)).toBe(true)
    expect(isCallFull({ ...full, participants: full.participants.slice(0, 2) }, 6)).toBe(false)
    expect(isCallFull(null, 6)).toBe(false)
    const fullSix = call('general', ['a', 'b', 'c', 'd', 'e', 'f'], 6)
    expect(isCallFull(fullSix, 6)).toBe(true)
    expect(isCallFull({ ...fullSix, participants: fullSix.participants.slice(0, 5) }, 6)).toBe(
      false,
    )
  })

  it('explica los errores de permisos y dispositivos con un motivo claro', () => {
    expect(describeMediaError({ name: 'NotAllowedError' }, 'microphone')).toContain(
      'Puedes seguir escuchando',
    )
    expect(describeMediaError({ name: 'PermissionDeniedError' }, 'microphone')).toContain(
      'denegó el permiso',
    )
    expect(describeMediaError({ name: 'NotAllowedError' }, 'camera')).toContain('sin vídeo')
    expect(describeMediaError({ name: 'NotFoundError' }, 'microphone')).toContain(
      'No se encontró ningún micrófono',
    )
    expect(describeMediaError({ name: 'NotReadableError' }, 'camera')).toContain('en uso')
    expect(describeMediaError({ name: 'NotAllowedError' }, 'screen')).toContain('pantalla')
    expect(describeMediaError(new Error('raro'), 'microphone')).toContain('No se pudo acceder')
  })
})
