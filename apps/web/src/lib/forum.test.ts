import { describe, expect, it } from 'vitest'
import {
  buildForumQuery,
  FORUM_STATE_LABELS,
  isForumChannel,
  isForumModerator,
  parseTagInput,
} from './forum'

describe('foros en el cliente', () => {
  it('normaliza etiquetas separadas por comas, sin duplicados y con límite de cinco', () => {
    expect(parseTagInput('  #ayuda, diseño , AYUDA, , soporte ')).toEqual([
      'ayuda',
      'diseño',
      'soporte',
    ])
    expect(parseTagInput('a, b, c, d, e, f')).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(parseTagInput('x'.repeat(30))).toEqual(['x'.repeat(24)])
    expect(parseTagInput('   ')).toEqual([])
  })

  it('construye la consulta de filtros, orden y búsqueda del foro', () => {
    expect(buildForumQuery({})).toBe('')
    expect(buildForumQuery({ q: '  proxy  ' })).toBe('?q=proxy')
    expect(
      buildForumQuery({
        q: 'guía rápida',
        tag: 'ayuda',
        state: 'resolved',
        authorId: 'user-1',
        sort: 'newest',
      }),
    ).toBe('?q=gu%C3%ADa+r%C3%A1pida&tag=ayuda&state=resolved&authorId=user-1&sort=newest')
    // El orden por actividad es el predeterminado y no ensucia la URL.
    expect(buildForumQuery({ sort: 'activity', state: 'closed' })).toBe('?state=closed')
  })

  it('distingue canales de foro, de chat y mensajes directos', () => {
    expect(isForumChannel({ kind: 'public', channelType: 'forum' })).toBe(true)
    expect(isForumChannel({ kind: 'private', channelType: 'forum' })).toBe(true)
    expect(isForumChannel({ kind: 'public', channelType: 'chat' })).toBe(false)
    expect(isForumChannel({ kind: 'dm', channelType: 'chat' })).toBe(false)
    expect(isForumChannel(null)).toBe(false)
  })

  it('reconoce moderadores del foro por rol del espacio o por ser su creador', () => {
    const channel = { createdBy: 'alice' }
    expect(isForumModerator(channel, 'alice', 'member')).toBe(true)
    expect(isForumModerator(channel, 'bob', 'owner')).toBe(true)
    expect(isForumModerator(channel, 'bob', 'admin')).toBe(true)
    expect(isForumModerator(channel, 'bob', 'member')).toBe(false)
    expect(isForumModerator(channel, 'bob', undefined)).toBe(false)
  })

  it('tiene etiquetas legibles para los tres estados de un tema', () => {
    expect(FORUM_STATE_LABELS).toEqual({
      open: 'Abierto',
      resolved: 'Resuelto',
      closed: 'Cerrado',
    })
  })
})
