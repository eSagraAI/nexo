import type {
  NotificationItem,
  NotificationPreferences,
  NotificationSummaryResponse,
} from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  filterNotifications,
  formatDndUntil,
  groupNotifications,
  isDndActive,
  isQuietWindow,
  missedSummaryText,
  notificationSystemTitle,
  systemNotificationsAllowed,
} from './notifications'

function item(overrides: Partial<NotificationItem> & { id: string }): NotificationItem {
  return {
    kind: 'channel',
    channel: {
      id: 'general',
      name: 'general',
      kind: 'public',
      channelType: 'chat',
      dmUserId: null,
    },
    message: null,
    messageId: 'm1',
    parentId: null,
    seq: 1,
    authorName: 'Alice',
    snippet: 'Hola',
    keyword: null,
    createdAt: '2026-12-16T10:00:00.000Z',
    read: false,
    ...overrides,
  }
}

function prefs(overrides: Partial<NotificationPreferences> = {}): NotificationPreferences {
  return {
    mode: 'mentions',
    quietEnabled: false,
    quietStart: '22:00',
    quietEnd: '08:00',
    timezone: 'Europe/Madrid',
    dndUntil: null,
    dndActive: false,
    quietActive: false,
    ...overrides,
  }
}

describe('notificaciones del cliente', () => {
  it('agrupa avisos consecutivos del mismo canal y los separa si cambia el canal', () => {
    const design = {
      id: 'design',
      name: 'diseño',
      kind: 'public' as const,
      channelType: 'chat' as const,
      dmUserId: null,
    }
    const items = [
      item({ id: 'n1', read: true }),
      item({ id: 'n2', read: false }),
      item({ id: 'n3', channel: design }),
      item({ id: 'n4' }),
      item({ id: 'n5', channel: null, kind: 'keyword' }),
    ]
    const groups = groupNotifications(items)
    expect(groups.map((group) => group.count)).toEqual([2, 1, 1, 1])
    expect(groups[0]?.unread).toBe(1)
    expect(groups[0]?.items.map((entry) => entry.id)).toEqual(['n1', 'n2'])
    expect(groups[1]?.channelId).toBe('design')
    expect(groups[3]?.channelId).toBeNull()
  })

  it('filtra por menciones, hilos y el resto sin perder el orden', () => {
    const items = [
      item({ id: 'a', kind: 'mention' }),
      item({ id: 'b', kind: 'thread' }),
      item({ id: 'c', kind: 'keyword' }),
      item({ id: 'd', kind: 'channel' }),
      item({ id: 'e', kind: 'dm' }),
    ]
    expect(filterNotifications(items, 'all').map((entry) => entry.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ])
    expect(filterNotifications(items, 'mention').map((entry) => entry.id)).toEqual(['a'])
    expect(filterNotifications(items, 'thread').map((entry) => entry.id)).toEqual(['b'])
    expect(filterNotifications(items, 'other').map((entry) => entry.id)).toEqual(['c', 'd', 'e'])
  })

  it('respeta No molestar y el horario de silencio en el cliente', () => {
    const late = new Date('2026-12-16T23:30:00.000Z') // 00:30 en Madrid
    const noon = new Date('2026-12-16T12:00:00.000Z')
    expect(systemNotificationsAllowed(prefs(), late)).toBe(true)
    expect(systemNotificationsAllowed(prefs({ quietEnabled: true }), late)).toBe(false)
    expect(systemNotificationsAllowed(prefs({ quietEnabled: true }), noon)).toBe(true)
    expect(systemNotificationsAllowed(prefs({ dndUntil: '2026-12-16T23:45:00.000Z' }), late)).toBe(
      false,
    )
    expect(systemNotificationsAllowed(prefs({ dndUntil: '2026-12-16T23:00:00.000Z' }), late)).toBe(
      true,
    )
    expect(systemNotificationsAllowed(null, late)).toBe(true)
    expect(isDndActive('9999-12-31T23:59:59.999Z', late)).toBe(true)
    expect(formatDndUntil('9999-12-31T23:59:59.999Z')).toBe('hasta que lo desactives')
    expect(isQuietWindow('22:00', '08:00', 'Europe/Madrid', late)).toBe(true)
    expect(isQuietWindow('22:00', '08:00', 'Europe/Madrid', noon)).toBe(false)
  })

  it('redacta títulos y resúmenes útiles para el aviso del sistema', () => {
    expect(notificationSystemTitle(item({ id: 'n', kind: 'mention' }))).toContain(
      'Alice te mencionó en #general',
    )
    expect(
      notificationSystemTitle(
        item({
          id: 'n',
          kind: 'dm',
          channel: {
            id: 'dm1',
            name: 'Bob',
            kind: 'dm',
            channelType: 'chat',
            dmUserId: 'bob',
          },
        }),
      ),
    ).toBe('Alice · mensaje directo')
    expect(
      notificationSystemTitle(item({ id: 'n', kind: 'keyword', keyword: 'despliegue' })),
    ).toContain('«despliegue»')
    const summary: NotificationSummaryResponse = {
      since: '2026-12-16T09:00:00.000Z',
      total: 3,
      unread: 3,
      kinds: { mentions: 1, threads: 1, other: 1 },
      channels: [
        {
          channelId: 'general',
          channelName: 'general',
          count: 2,
          unread: 2,
          latestSnippet: 'Hola',
          latestAt: '2026-12-16T10:00:00.000Z',
        },
        {
          channelId: 'design',
          channelName: 'diseño',
          count: 1,
          unread: 1,
          latestSnippet: 'Nuevo',
          latestAt: '2026-12-16T09:30:00.000Z',
        },
      ],
      systemAllowed: true,
    }
    expect(missedSummaryText(summary)).toBe(
      'Mientras no estabas: 3 avisos · 2 en «general», 1 en «diseño».',
    )
  })
})
