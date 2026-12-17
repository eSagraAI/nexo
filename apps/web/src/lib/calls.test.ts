import {
  type CallParticipant,
  type CallSnapshot,
  type CallsConfigResponse,
  extraIceCandidatesForHost,
  replaceIceCandidateHost,
} from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  buildCallIceConfig,
  describeMediaError,
  diffCallParticipants,
  findOtherCallForUser,
  formatCallTimer,
  isCallFull,
  isInsecureCallOrigin,
  openPeerConnection,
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

  it('añade candidatos host con IP de Tailscale sin tocar candidatos relay ni duplicar', () => {
    const mdns =
      'candidate:1 1 udp 2122260223 2222-abcd.local 55000 typ host generation 0 ufrag abcd network-cost 999'
    expect(replaceIceCandidateHost(mdns, '100.101.102.30')).toBe(
      'candidate:1 1 udp 2122260223 100.101.102.30 55000 typ host generation 0 ufrag abcd network-cost 999',
    )
    expect(
      extraIceCandidatesForHost(mdns, ['100.101.102.30', '100.101.102.30', '100.101.102.31']),
    ).toEqual([
      'candidate:1 1 udp 2122260223 100.101.102.30 55000 typ host generation 0 ufrag abcd network-cost 999',
      'candidate:1 1 udp 2122260223 100.101.102.31 55000 typ host generation 0 ufrag abcd network-cost 999',
    ])
    const srflx = 'candidate:2 1 udp 1694498815 203.0.113.5 40000 typ srflx raddr 0.0.0.0 rport 0'
    expect(replaceIceCandidateHost(srflx, '100.64.0.1')).toBeNull()
    expect(extraIceCandidatesForHost(srflx, ['100.64.0.1'])).toEqual([])
    expect(
      extraIceCandidatesForHost('candidate:1 1 udp 2122260223 100.101.102.30 5000 typ host', [
        '100.101.102.30',
      ]),
    ).toEqual([])
  })

  it('pasa las URLs extra a iceServers del RTCPeerConnection y separa las IPs para candidatos host', () => {
    const config: CallsConfigResponse = {
      maxParticipants: 6,
      iceServers: [
        {
          urls: ['turn:turn.example.com:3478?transport=udp'],
          username: 'nexo',
          credential: 'secreto',
        },
      ],
      extraIceCandidates: [
        'stun:stun.extra.example:3478',
        'turns:turn.extra.example:5349',
        'turn:turn.example.com:3478?transport=udp',
        '100.101.102.30',
      ],
    }
    const iceConfig = buildCallIceConfig(config)
    expect(iceConfig.extraHosts).toEqual(['100.101.102.30'])

    const configurations: RTCConfiguration[] = []
    const fakeConnection = {} as RTCPeerConnection
    const connection = openPeerConnection(iceConfig, (configuration) => {
      configurations.push(configuration)
      return fakeConnection
    })
    expect(connection).toBe(fakeConnection)
    expect(configurations).toHaveLength(1)
    expect(configurations[0]).toEqual({
      iceServers: [
        {
          urls: ['turn:turn.example.com:3478?transport=udp'],
          username: 'nexo',
          credential: 'secreto',
        },
        { urls: ['stun:stun.extra.example:3478'] },
        { urls: ['turns:turn.extra.example:5349'] },
      ],
    })
  })

  it('detecta conexión insegura solo en HTTP fuera de localhost', () => {
    expect(isInsecureCallOrigin({ protocol: 'http:', hostname: 'localhost' })).toBe(false)
    expect(isInsecureCallOrigin({ protocol: 'http:', hostname: '127.0.0.1' })).toBe(false)
    expect(isInsecureCallOrigin({ protocol: 'http:', hostname: 'app.localhost' })).toBe(false)
    expect(isInsecureCallOrigin({ protocol: 'http:', hostname: '[::1]' })).toBe(false)
    expect(isInsecureCallOrigin({ protocol: 'https:', hostname: 'nexo.example.com' })).toBe(false)
    expect(isInsecureCallOrigin({ protocol: 'http:', hostname: 'nexo.example.com' })).toBe(true)
    expect(isInsecureCallOrigin({ protocol: 'http:', hostname: '100.64.1.2' })).toBe(true)
    expect(isInsecureCallOrigin({ protocol: 'http:', hostname: '192.168.1.20' })).toBe(true)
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
