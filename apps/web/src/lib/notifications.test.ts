import type {
  NotificationItem,
  NotificationOverride,
  NotificationPreferences,
  NotificationSummaryResponse,
} from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  applyIncomingUnread,
  createNotificationBatcher,
  effectiveNotificationMode,
  filterNotifications,
  formatDndUntil,
  groupNotifications,
  groupSoundKind,
  isDndActive,
  isQuietWindow,
  messageMentionSignals,
  messageShouldNotify,
  missedSummaryText,
  notificationSystemTitle,
  systemNotificationForGroup,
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
    broadcast: null,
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
    quietDays: [1, 2, 3, 4, 5, 6, 7],
    timezone: 'Europe/Madrid',
    soundEnabled: true,
    mutedAgentIds: [],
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

  it('resume varios avisos seguidos en una sola notificación del sistema', () => {
    const first = item({ id: 'n1', authorName: 'Alice', snippet: 'Primer mensaje' })
    const second = item({
      id: 'n2',
      authorName: 'Bob',
      snippet: 'Segundo mensaje con detalle',
      kind: 'mention',
      broadcast: 'here',
    })
    const single = systemNotificationForGroup([first])
    expect(single?.title).toBe('#general · Alice')
    expect(single?.body).toBe('Primer mensaje')
    expect(single?.tag).toBe('nexo-channel-general')

    const group = systemNotificationForGroup([first, second])
    expect(group?.title).toBe('2 mensajes nuevos en #general')
    expect(group?.body).toBe('Bob y 1 más: Segundo mensaje con detalle')
    expect(group?.tag).toBe('nexo-channel-general')
    expect(group?.latest.id).toBe('n2')
    expect(groupSoundKind([first, second])).toBe('mention')
    expect(
      groupSoundKind([
        first,
        item({
          id: 'n3',
          channel: { ...first.channel!, id: 'dm', name: 'Bob', kind: 'dm', dmUserId: 'bob' },
        }),
      ]),
    ).toBe('dm')
  })

  it('agrupa por conversación con retardo y reinicia el contador con cada mensaje', () => {
    let time = 0
    const timers = new Map<number, { at: number; callback: () => void }>()
    let nextId = 1
    const flushed: string[][] = []
    const batcher = createNotificationBatcher({
      delayMs: 1500,
      onFlush: (items) => flushed.push(items.map((entry) => entry.id)),
      setTimeoutFn: (callback, delay) => {
        const id = nextId++
        timers.set(id, { at: time + delay, callback })
        return id as unknown as ReturnType<typeof setTimeout>
      },
      clearTimeoutFn: (handle) => {
        timers.delete(handle as unknown as number)
      },
    })
    const tick = (ms: number) => {
      time += ms
      for (const [id, timer] of [...timers.entries()]) {
        if (timer.at <= time) {
          timers.delete(id)
          timer.callback()
        }
      }
    }
    const design = {
      id: 'design',
      name: 'diseño',
      kind: 'public' as const,
      channelType: 'chat' as const,
      dmUserId: null,
    }
    batcher.push(item({ id: 'a' }))
    batcher.push(item({ id: 'b' }))
    tick(1000)
    expect(flushed).toEqual([])
    batcher.push(item({ id: 'c', channel: design }))
    tick(600)
    expect(flushed).toEqual([['a', 'b']])
    tick(1000)
    expect(flushed).toEqual([['a', 'b'], ['c']])
    batcher.clear()
  })

  it('decide el nivel efectivo y qué avisar con palabras clave y menciones amplias', () => {
    const overrides: NotificationOverride[] = [
      { scopeType: 'channel', scopeId: 'design', mode: 'muted' },
      { scopeType: 'channel', scopeId: 'product', mode: 'all' },
    ]
    expect(effectiveNotificationMode('mentions', overrides, 'general')).toBe('mentions')
    expect(effectiveNotificationMode('mentions', overrides, 'design')).toBe('none')
    expect(effectiveNotificationMode('none', overrides, 'product')).toBe('all')
    expect(messageMentionSignals('Hola @Bob y @aquí', 'Bob Smith').mention).toBe(true)
    expect(messageMentionSignals('Hola @Bob y @aquí', 'Bob Smith').broadcast).toBe('here')
    expect(messageMentionSignals('Aviso @canal', 'Bob Smith').broadcast).toBe('channel')
    expect(messageMentionSignals('correo@bob.com', 'Bob Smith').mention).toBe(false)
    expect(messageShouldNotify('none', { mention: true, keyword: true })).toBe(false)
    expect(messageShouldNotify('mentions', { mention: false, keyword: true })).toBe(true)
    expect(messageShouldNotify('mentions', { mention: false })).toBe(false)
    expect(messageShouldNotify('all', { mention: false })).toBe(true)
  })

  it('cuenta sin leer por canal sin sumar mensajes propios ni de agentes silenciados', () => {
    const base = { unreadCount: 1, hasUnreadMentions: false }
    const flags = {
      isNew: true,
      self: false,
      mutedAgent: false,
      activeVisible: false,
      mention: false,
      mode: 'mentions' as const,
    }
    expect(applyIncomingUnread(base, flags)).toEqual({
      unreadCount: 2,
      hasUnreadMentions: false,
    })
    expect(applyIncomingUnread(base, { ...flags, mention: true })).toEqual({
      unreadCount: 2,
      hasUnreadMentions: true,
    })
    expect(applyIncomingUnread(base, { ...flags, mention: true, mode: 'none' })).toEqual({
      unreadCount: 2,
      hasUnreadMentions: false,
    })
    expect(applyIncomingUnread(base, { ...flags, self: true })).toEqual(base)
    expect(applyIncomingUnread(base, { ...flags, mutedAgent: true, mention: true })).toEqual(base)
    expect(applyIncomingUnread(base, { ...flags, isNew: false })).toEqual(base)
    expect(
      applyIncomingUnread(
        { unreadCount: 3, hasUnreadMentions: true },
        { ...flags, activeVisible: true },
      ),
    ).toEqual({
      unreadCount: 0,
      hasUnreadMentions: false,
    })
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

  it('respeta No molestar, días de silencio y la zona horaria en el cliente', () => {
    const late = new Date('2026-12-16T23:30:00.000Z') // 00:30 del jueves en Madrid
    const noon = new Date('2026-12-16T12:00:00.000Z')
    expect(systemNotificationsAllowed(prefs(), late)).toBe(true)
    expect(systemNotificationsAllowed(prefs({ quietEnabled: true }), late)).toBe(false)
    expect(systemNotificationsAllowed(prefs({ quietEnabled: true }), noon)).toBe(true)
    expect(systemNotificationsAllowed(prefs({ quietEnabled: true, quietDays: [4] }), late)).toBe(
      true,
    )
    expect(systemNotificationsAllowed(prefs({ quietEnabled: true, quietDays: [3] }), late)).toBe(
      false,
    )
    expect(systemNotificationsAllowed(prefs({ quietEnabled: true, quietDays: [3] }), noon)).toBe(
      true,
    )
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
    expect(isQuietWindow('22:00', '08:00', 'Europe/Madrid', late, [3])).toBe(true)
    expect(isQuietWindow('22:00', '08:00', 'Europe/Madrid', late, [4])).toBe(false)
    expect(isQuietWindow('22:00', '08:00', 'Europe/Madrid', late, [])).toBe(false)
  })

  it('redacta títulos y resúmenes útiles para el aviso del sistema', () => {
    expect(notificationSystemTitle(item({ id: 'n', kind: 'mention' }))).toContain(
      'Alice te mencionó en #general',
    )
    expect(
      notificationSystemTitle(item({ id: 'n', kind: 'mention', broadcast: 'here' })),
    ).toContain('mencionó a @aquí en #general')
    expect(
      notificationSystemTitle(item({ id: 'n', kind: 'mention', broadcast: 'channel' })),
    ).toContain('mencionó a @canal en #general')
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
