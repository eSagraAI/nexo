import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  type ChannelSummary,
  type DndResponse,
  detectBroadcastMention,
  type ForumTopicDetailResponse,
  type NotificationItem,
  type NotificationSummaryResponse,
  type NotificationsOverviewResponse,
  type ServerRealtimeEvent,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { get, openDatabase, run } from '../src/db.js'
import {
  decideNotificationKind,
  isDndActive,
  isQuietTimeAt,
  keywordMatches,
  NotificationEngine,
  normalizeNotificationText,
  normalizeQuietDays,
  tomorrowMorning,
} from '../src/notifications.js'
import {
  type ChannelRow,
  getActivity,
  type MessageRow,
  serializeChannelSummary,
  type WorkspaceRow,
} from '../src/store.js'
import { api, bootstrap, type Client, generalOf, register, sleep, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string
let clock = Date.now()

beforeEach(async () => {
  clock = Date.now()
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-notifications-test-'))
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: ':memory:',
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    logger: false,
    schedulerIntervalMs: 60_000,
    automationIntervalMs: 60_000,
    notificationNow: () => new Date(clock),
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

async function overview(client: Client): Promise<NotificationsOverviewResponse> {
  const response = await api(
    app,
    client,
    'GET',
    `/api/workspaces/${client.workspaceId}/notifications`,
  )
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as NotificationsOverviewResponse
}

async function send(client: Client, channelId: string, content: string, parentId?: string) {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/messages`, {
    content,
    ...(parentId ? { parentId } : {}),
  })
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as { id: string; seq: number }
}

async function createChannel(
  client: Client,
  name: string,
  options: { kind?: 'public' | 'private'; channelType?: 'chat' | 'forum' } = {},
): Promise<ChannelSummary> {
  const response = await api(
    app,
    client,
    'POST',
    `/api/workspaces/${client.workspaceId}/channels`,
    {
      name,
      kind: options.kind ?? 'public',
      channelType: options.channelType ?? 'chat',
    },
  )
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as ChannelSummary
}

async function addMember(owner: Client, channelId: string, userId: string): Promise<void> {
  const response = await api(app, owner, 'POST', `/api/channels/${channelId}/members`, { userId })
  expect(response.statusCode, response.body).toBe(200)
}

async function setupPair() {
  const alice = await register(app, 'Alice', 'alice@example.com')
  const invite = (await bootstrap(app, alice)).workspace.inviteCode
  const bob = await register(app, 'Bob', 'bob@example.com', invite)
  const general = generalOf(await bootstrap(app, alice))
  return { alice, bob, general }
}

describe('reglas puras de notificaciones', () => {
  it('normaliza tildes y mayúsculas y respeta límites de palabra y frase', () => {
    expect(normalizeNotificationText('  Reunión   ANUAL ')).toBe('reunion anual')
    expect(keywordMatches('La REUNIÓN anual será mañana', 'reunion')).toBe(true)
    expect(keywordMatches('Preparad el despliegue urgente', 'Despliegue')).toBe(true)
    expect(keywordMatches('Pedimos el despliegue completo', 'despliegue completo')).toBe(true)
    expect(keywordMatches('Hay varios despliegues abiertos', 'despliegue')).toBe(false)
    expect(keywordMatches('correo@ejemplo.com', 'ejemplo')).toBe(true)
    expect(keywordMatches('sin coincidencias', '   ')).toBe(false)
  })

  it('decide el tipo de aviso según el modo y las señales del mensaje', () => {
    const base = { mention: false, threadReply: false, keyword: false, directMessage: false }
    expect(decideNotificationKind('none', { ...base, mention: true, keyword: true })).toBeNull()
    expect(
      decideNotificationKind('muted', { ...base, mention: true, threadReply: true, keyword: true }),
    ).toBeNull()
    expect(decideNotificationKind('muted', { ...base, keyword: true })).toBeNull()
    expect(decideNotificationKind('mentions', { ...base, keyword: true })).toBe('keyword')
    expect(decideNotificationKind('mentions', { ...base, threadReply: true })).toBe('thread')
    expect(decideNotificationKind('mentions', { ...base, mention: true })).toBe('mention')
    expect(decideNotificationKind('mentions', { ...base, directMessage: true })).toBe('dm')
    expect(decideNotificationKind('mentions', base)).toBeNull()
    expect(decideNotificationKind('all', base)).toBe('channel')
    expect(decideNotificationKind('all', { ...base, directMessage: true })).toBe('dm')
    expect(decideNotificationKind('all', { ...base, keyword: true })).toBe('keyword')
  })

  it('detecta @aquí y @canal sin distinguir mayúsculas ni tildes', () => {
    expect(detectBroadcastMention('Hola @aquí, atended')).toBe('here')
    expect(detectBroadcastMention('Aviso para @AQUI')).toBe('here')
    expect(detectBroadcastMention('Hola @canal')).toBe('channel')
    expect(detectBroadcastMention('Ping @Channel')).toBe('channel')
    expect(detectBroadcastMention('correo@aquí.com')).toBeNull()
    expect(detectBroadcastMention('@aquíx no es aviso')).toBeNull()
    expect(detectBroadcastMention('Hola @aquí y @canal')).toBe('channel')
    expect(detectBroadcastMention('Nada que ver')).toBeNull()
  })

  it('calcula el horario de silencio con zona horaria y ventanas que cruzan medianoche', () => {
    const madridLate = new Date('2026-12-16T23:30:00.000Z') // 00:30 en Madrid
    const madridEarly = new Date('2026-12-17T06:59:00.000Z') // 07:59 en Madrid
    const madridEnd = new Date('2026-12-17T07:00:00.000Z') // 08:00 en Madrid
    const madridNoon = new Date('2026-12-16T12:00:00.000Z')
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridLate)).toBe(true)
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridEarly)).toBe(true)
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridEnd)).toBe(false)
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridNoon)).toBe(false)
    expect(isQuietTimeAt('09:00', '17:00', 'America/New_York', madridNoon)).toBe(false) // 07:00 NY
    expect(
      isQuietTimeAt('09:00', '17:00', 'America/New_York', new Date('2026-12-16T14:00:00.000Z')),
    ).toBe(true) // 09:00 NY
    expect(isQuietTimeAt('22:00', '22:00', 'UTC', madridLate)).toBe(false)
    expect(isQuietTimeAt('22:00', '08:00', 'Zona/Inventada', madridLate)).toBe(false)
    // 2026-12-16 es miércoles (3) y 2026-12-17 jueves (4).
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridLate, [3])).toBe(true)
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridLate, [4])).toBe(false)
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridEnd, [3])).toBe(false)
    expect(isQuietTimeAt('09:00', '17:00', 'Europe/Madrid', madridNoon, [3])).toBe(true)
    expect(isQuietTimeAt('09:00', '17:00', 'Europe/Madrid', madridNoon, [4])).toBe(false)
    expect(isQuietTimeAt('22:00', '08:00', 'Europe/Madrid', madridLate, [])).toBe(false)
    expect(normalizeQuietDays('5,1,3,3')).toEqual([1, 3, 5])
    expect(normalizeQuietDays([7, 2])).toEqual([2, 7])
    expect(normalizeQuietDays('')).toEqual([])
  })

  it('calcula «hasta mañana» a las 08:00 locales del día siguiente', () => {
    const now = new Date('2026-12-16T12:00:00.000Z') // 13:00 en Madrid
    expect(tomorrowMorning(now, 'Europe/Madrid').toISOString()).toBe('2026-12-17T07:00:00.000Z')
    // A las 00:30 locales del día 17, «mañana» es el día 18 a las 08:00.
    expect(
      tomorrowMorning(new Date('2026-12-16T23:30:00.000Z'), 'Europe/Madrid').toISOString(),
    ).toBe('2026-12-18T07:00:00.000Z')
    expect(tomorrowMorning(now, 'UTC').toISOString()).toBe('2026-12-17T08:00:00.000Z')
  })

  it('considera activo No molestar solo si la fecha límite está en el futuro', () => {
    const now = new Date('2026-12-16T12:00:00.000Z')
    expect(isDndActive('2026-12-16T13:00:00.000Z', now)).toBe(true)
    expect(isDndActive('2026-12-16T11:00:00.000Z', now)).toBe(false)
    expect(isDndActive(null, now)).toBe(false)
    expect(isDndActive('fecha-rota', now)).toBe(false)
    expect(isDndActive('9999-12-31T23:59:59.999Z', now)).toBe(true)
  })
})

describe('preferencias, palabras clave y centro de notificaciones', () => {
  it('respeta modo global, ajustes por canal, palabras clave y lectura', async () => {
    const { alice, bob, general } = await setupPair()
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const bobWs = new WsClient(`${address.replace('http', 'ws')}/ws`, bob.cookie)
    await bobWs.waitFor('hello')

    // Por defecto solo menciones e hilos: un mensaje normal no avisa.
    await send(alice, general.id, 'Mensaje normal sin mención')
    expect((await overview(bob)).notifications).toHaveLength(0)

    const mentionEvent = bobWs.waitFor('notification.created')
    await send(alice, general.id, 'Hola @Bob, revisa esto')
    const mention = await mentionEvent
    expect(mention.notification.kind).toBe('mention')
    expect(mention.system).toBe(true)
    expect(mention.notification.authorName).toBe('Alice')
    expect(mention.notification.message?.id).toBeTruthy()

    // Modo «todo lo de los canales que sigo».
    let response = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { mode: 'all' },
    )
    expect(response.statusCode, response.body).toBe(200)
    const channelEvent = bobWs.waitFor('notification.created')
    await send(alice, general.id, 'Otro mensaje del canal')
    expect((await channelEvent).notification.kind).toBe('channel')

    // Canal silenciado: ni mensajes normales, ni menciones, ni palabras clave.
    response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/keywords`,
      { keywords: ['Reunión', 'despliegue'] },
    )
    expect(response.statusCode, response.body).toBe(200)
    response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/overrides`,
      { scopeType: 'channel', scopeId: general.id, mode: 'muted' },
    )
    expect(response.statusCode, response.body).toBe(200)
    await send(alice, general.id, 'Mensaje silenciado')
    await send(alice, general.id, 'Mención silenciada @Bob')
    await send(alice, general.id, 'Palabra clave silenciada: despliegue')
    await sleep(30)
    expect((await overview(bob)).notifications).toHaveLength(2)

    // En «solo menciones y palabras clave» las palabras clave sí avisan.
    response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/overrides`,
      { scopeType: 'channel', scopeId: general.id, mode: 'mentions' },
    )
    expect(response.statusCode, response.body).toBe(200)
    const keywordEvent = bobWs.waitFor('notification.created')
    await send(alice, general.id, 'La REUNION general empieza a las diez')
    const keyword = await keywordEvent
    expect(keyword.notification.kind).toBe('keyword')
    expect(keyword.notification.keyword).toBe('Reunión')

    // Modo «nada»: silencia todo, salvo que un ajuste explícito del canal diga otra cosa.
    response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/overrides`,
      { scopeType: 'channel', scopeId: general.id, mode: null },
    )
    expect(response.statusCode, response.body).toBe(200)
    response = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { mode: 'none' },
    )
    expect(response.statusCode, response.body).toBe(200)
    await send(alice, general.id, 'Mención con modo nada @Bob')
    await send(alice, general.id, 'Palabra clave con modo nada: despliegue')
    await sleep(30)
    expect((await overview(bob)).notifications).toHaveLength(3)

    response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/overrides`,
      { scopeType: 'channel', scopeId: general.id, mode: 'all' },
    )
    expect(response.statusCode, response.body).toBe(200)
    await send(alice, general.id, 'Con ajuste del canal en todo')
    expect((await overview(bob)).notifications).toHaveLength(4)

    // Marcado individual y masivo de leídas.
    const before = await overview(bob)
    expect(before.counts.unread).toBe(4)
    const first = before.notifications[0]
    expect(first).toBeTruthy()
    response = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${bob.workspaceId}/notifications/${first?.id}/read`,
      { read: true },
    )
    expect(response.statusCode, response.body).toBe(200)
    expect((await overview(bob)).counts.unread).toBe(3)
    response = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${bob.workspaceId}/notifications/read-all`,
    )
    expect(response.statusCode, response.body).toBe(200)
    const after = await overview(bob)
    expect(after.counts.unread).toBe(0)
    expect(after.notifications.every((item) => item.read)).toBe(true)
    bobWs.close()
  })

  it('distingue hilos, menciones y temas de foro con ajustes por tema', async () => {
    const { alice, bob, general } = await setupPair()
    await api(app, bob, 'PATCH', `/api/workspaces/${bob.workspaceId}/notifications/preferences`, {
      mode: 'all',
    })
    const root = await send(alice, general.id, 'Plan del sprint')
    await sleep(20)
    expect((await overview(bob)).notifications[0]?.kind).toBe('channel')

    await send(bob, general.id, 'Respuesta de Bob en el hilo', root.id)
    const aliceInbox = await overview(alice)
    expect(aliceInbox.notifications[0]?.kind).toBe('thread')
    expect(aliceInbox.notifications[0]?.parentId).toBe(root.id)

    const mention = await send(alice, general.id, 'Confirmo, @Bob', root.id)
    expect(mention.id).toBeTruthy()
    const bobInbox = await overview(bob)
    expect(bobInbox.notifications[0]?.kind).toBe('mention')

    // Foro: tema nuevo, silencio del tema y vuelta a «todo» en el tema.
    const forum = await createChannel(alice, 'foro-notificaciones', { channelType: 'forum' })
    await addMember(alice, forum.id, bob.user.id)
    const topicResponse = await api(app, alice, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'Incidencia de ejemplo',
      content: 'Abrimos el tema para el equipo',
    })
    expect(topicResponse.statusCode, topicResponse.body).toBe(201)
    const topic = topicResponse.json() as ForumTopicDetailResponse
    await sleep(20)
    const afterTopic = await overview(bob)
    expect(afterTopic.notifications[0]?.kind).toBe('channel')
    expect(afterTopic.notifications[0]?.channel?.id).toBe(forum.id)
    const countAfterTopic = afterTopic.notifications.length

    const mute = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/overrides`,
      { scopeType: 'topic', scopeId: topic.topic.id, mode: 'muted' },
    )
    expect(mute.statusCode, mute.body).toBe(200)
    await send(alice, forum.id, 'Respuesta silenciada en el tema', topic.topic.messageId)
    await sleep(30)
    expect((await overview(bob)).notifications).toHaveLength(countAfterTopic)

    const unmute = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/overrides`,
      { scopeType: 'topic', scopeId: topic.topic.id, mode: 'all' },
    )
    expect(unmute.statusCode, unmute.body).toBe(200)
    const topicEvent = await api(app, alice, 'POST', `/api/channels/${forum.id}/messages`, {
      content: 'Respuesta visible en el tema',
      parentId: topic.topic.messageId,
    })
    expect(topicEvent.statusCode, topicEvent.body).toBe(201)
    await sleep(20)
    expect((await overview(bob)).notifications).toHaveLength(countAfterTopic + 1)
  })

  it('aplica horario de silencio, No molestar, resumen sin conexión y permisos', async () => {
    const { alice, bob, general } = await setupPair()
    await api(app, bob, 'PATCH', `/api/workspaces/${bob.workspaceId}/notifications/preferences`, {
      mode: 'all',
      quietEnabled: true,
      quietStart: '22:00',
      quietEnd: '08:00',
      timezone: 'Europe/Madrid',
    })
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const bobWs = new WsClient(`${address.replace('http', 'ws')}/ws`, bob.cookie)
    await bobWs.waitFor('hello')

    // 00:30 en Madrid: se guarda en la bandeja, pero no se muestra en el sistema.
    clock = Date.parse('2026-12-16T23:30:00.000Z')
    const quietEvent = bobWs.waitFor('notification.created')
    await send(alice, general.id, 'Aviso dentro del horario de silencio')
    expect((await quietEvent).system).toBe(false)
    let data = await overview(bob)
    expect(data.preferences.quietActive).toBe(true)
    expect(data.notifications).toHaveLength(1)

    // 13:00 en Madrid: el sistema sí puede avisar.
    clock = Date.parse('2026-12-16T12:00:00.000Z')
    const dayEvent = bobWs.waitFor('notification.created')
    const beforeDay = Date.parse('2026-12-16T11:00:00.000Z')
    await send(alice, general.id, 'Aviso fuera del silencio')
    expect((await dayEvent).system).toBe(true)
    data = await overview(bob)
    expect(data.preferences.quietActive).toBe(false)

    const summaryResponse = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/notifications/summary?since=${encodeURIComponent(new Date(beforeDay).toISOString())}`,
    )
    expect(summaryResponse.statusCode, summaryResponse.body).toBe(200)
    const summary = summaryResponse.json() as NotificationSummaryResponse
    expect(summary.total).toBe(2)
    expect(summary.channels).toHaveLength(1)
    expect(summary.channels[0]?.count).toBe(2)
    expect(summary.channels[0]?.channelName).toBe('general')
    expect(summary.systemAllowed).toBe(true)

    // No molestar con duración y sin duración.
    clock = Date.now()
    let dndResponse = await api(app, bob, 'PATCH', '/api/me/dnd', { enabled: true, minutes: 30 })
    expect(dndResponse.statusCode, dndResponse.body).toBe(200)
    const dnd = dndResponse.json() as DndResponse
    expect(dnd.dndUntil).toBeTruthy()
    expect(dnd.user.dndUntil).toBeTruthy()
    expect((await overview(bob)).preferences.dndActive).toBe(true)

    const dndEvent = bobWs.waitFor('notification.created')
    await send(alice, general.id, 'Mensaje durante No molestar')
    expect((await dndEvent).system).toBe(false)
    const dndSummaryResponse = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/notifications/summary?since=${encodeURIComponent(new Date(clock - 60_000).toISOString())}`,
    )
    expect((dndSummaryResponse.json() as NotificationSummaryResponse).systemAllowed).toBe(false)

    // «Hasta mañana» se calcula en el servidor según la zona horaria.
    clock = Date.parse('2026-12-16T12:00:00.000Z')
    dndResponse = await api(app, bob, 'PATCH', '/api/me/dnd', {
      enabled: true,
      until: 'tomorrow',
      timezone: 'Europe/Madrid',
    })
    expect(dndResponse.statusCode, dndResponse.body).toBe(200)
    expect((dndResponse.json() as DndResponse).dndUntil).toBe('2026-12-17T07:00:00.000Z')
    const badDndZone = await api(app, bob, 'PATCH', '/api/me/dnd', {
      enabled: true,
      until: 'tomorrow',
      timezone: 'Marte/Olimpo',
    })
    expect(badDndZone.statusCode).toBe(400)

    dndResponse = await api(app, bob, 'PATCH', '/api/me/dnd', { enabled: true })
    expect(dndResponse.statusCode, dndResponse.body).toBe(200)
    expect((dndResponse.json() as DndResponse).dndUntil).toBe('9999-12-31T23:59:59.999Z')
    dndResponse = await api(app, bob, 'PATCH', '/api/me/dnd', { enabled: false })
    expect((dndResponse.json() as DndResponse).dndUntil).toBeNull()
    clock = Date.now()

    // Resumen solo cuenta lo no leído desde la fecha indicada.
    await api(app, bob, 'POST', `/api/workspaces/${bob.workspaceId}/notifications/read-all`)
    const emptyResponse = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/notifications/summary?since=${encodeURIComponent(new Date(clock - 60_000).toISOString())}`,
    )
    expect((emptyResponse.json() as NotificationSummaryResponse).total).toBe(0)

    // Aislamiento y validaciones.
    const carol = await register(app, 'Carol', 'carol@example.com')
    const forbidden = await api(
      app,
      carol,
      'GET',
      `/api/workspaces/${bob.workspaceId}/notifications`,
    )
    expect(forbidden.statusCode).toBe(404)
    const privateChannel = await createChannel(alice, 'privado-solo-alice', { kind: 'private' })
    const badOverride = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/overrides`,
      { scopeType: 'channel', scopeId: privateChannel.id, mode: 'muted' },
    )
    expect(badOverride.statusCode).toBe(404)
    const invalidClock = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { quietStart: '25:00', quietEnd: '08:00' },
    )
    expect(invalidClock.statusCode).toBe(400)
    const invalidZone = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { timezone: 'Marte/Olimpo' },
    )
    expect(invalidZone.statusCode).toBe(400)
    const invalidSummary = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/notifications/summary?since=no-es-fecha`,
    )
    expect(invalidSummary.statusCode).toBe(400)

    await send(bob, general.id, 'Hola @Alice')
    await sleep(20)
    const aliceInbox = await overview(alice)
    const aliceNotification: NotificationItem | undefined = aliceInbox.notifications[0]
    expect(aliceNotification).toBeTruthy()
    const foreignRead = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${bob.workspaceId}/notifications/${aliceNotification?.id}/read`,
      { read: true },
    )
    expect(foreignRead.statusCode).toBe(404)
    bobWs.close()
  })

  it('guarda días de silencio, sonido, agentes silenciados y avisos @aquí/@canal', async () => {
    const { alice, bob, general } = await setupPair()
    let response = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      {
        mode: 'mentions',
        quietEnabled: true,
        quietStart: '22:00',
        quietEnd: '08:00',
        quietDays: [5, 1, 3, 3],
        timezone: 'Europe/Madrid',
        soundEnabled: false,
      },
    )
    expect(response.statusCode, response.body).toBe(200)
    let data = await overview(bob)
    expect(data.preferences.quietDays).toEqual([1, 3, 5])
    expect(data.preferences.soundEnabled).toBe(false)
    expect(data.preferences.mutedAgentIds).toEqual([])

    const emptyDays = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { quietDays: [] },
    )
    expect(emptyDays.statusCode).toBe(400)
    const badDays = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { quietDays: [0, 8] },
    )
    expect(badDays.statusCode).toBe(400)

    // Un agente del espacio se puede silenciar; una persona no.
    const agentResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/agents`,
      {
        name: 'Bot de prueba',
        channelIds: [general.id],
      },
    )
    expect(agentResponse.statusCode, agentResponse.body).toBe(201)
    const agent = (agentResponse.json() as { agent: { id: string } }).agent
    const badMuted = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { mutedAgentIds: [alice.user.id] },
    )
    expect(badMuted.statusCode).toBe(400)
    response = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/notifications/preferences`,
      { mutedAgentIds: [agent.id, agent.id] },
    )
    expect(response.statusCode, response.body).toBe(200)
    data = await overview(bob)
    expect(data.preferences.mutedAgentIds).toEqual([agent.id])

    // @aquí y @canal avisan como mención según el nivel del canal.
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const bobWs = new WsClient(`${address.replace('http', 'ws')}/ws`, bob.cookie)
    await bobWs.waitFor('hello')
    const hereEvent = bobWs.waitFor('notification.created')
    await send(alice, general.id, 'Revisad esto @aquí')
    const here = await hereEvent
    expect(here.notification.kind).toBe('mention')
    expect(here.notification.broadcast).toBe('here')
    const channelEvent = bobWs.waitFor('notification.created')
    await send(alice, general.id, 'Aviso general @canal')
    const channelNotice = await channelEvent
    expect(channelNotice.notification.kind).toBe('mention')
    expect(channelNotice.notification.broadcast).toBe('channel')

    let boot = await bootstrap(app, bob)
    let generalSummary = boot.channels.find((channel) => channel.id === general.id)
    expect(generalSummary?.unreadCount).toBe(2)
    expect(generalSummary?.hasUnreadMentions).toBe(true)
    let me = await api(app, bob, 'GET', '/api/me')
    let bobWorkspace = (
      me.json() as { workspaces: Array<{ id: string; hasUnreadMentions: boolean }> }
    ).workspaces.find((workspace) => workspace.id === bob.workspaceId)
    expect(bobWorkspace?.hasUnreadMentions).toBe(true)

    // Canal silenciado: no avisa ni enciende el punto de menciones.
    await api(app, bob, 'PUT', `/api/workspaces/${bob.workspaceId}/notifications/overrides`, {
      scopeType: 'channel',
      scopeId: general.id,
      mode: 'muted',
    })
    await send(alice, general.id, 'Mensaje silenciado @aquí')
    await sleep(30)
    boot = await bootstrap(app, bob)
    generalSummary = boot.channels.find((channel) => channel.id === general.id)
    expect(generalSummary?.unreadCount).toBe(3)
    expect(generalSummary?.hasUnreadMentions).toBe(false)
    me = await api(app, bob, 'GET', '/api/me')
    bobWorkspace = (
      me.json() as { workspaces: Array<{ id: string; hasUnreadMentions: boolean }> }
    ).workspaces.find((workspace) => workspace.id === bob.workspaceId)
    expect(bobWorkspace?.hasUnreadMentions).toBe(false)
    expect((await overview(bob)).notifications).toHaveLength(2)

    // Los mensajes propios no cuentan como sin leer.
    const own = await send(bob, general.id, 'Mensaje propio de Bob')
    await api(app, bob, 'POST', `/api/channels/${general.id}/read`, { seq: own.seq })
    boot = await bootstrap(app, bob)
    generalSummary = boot.channels.find((channel) => channel.id === general.id)
    expect(generalSummary?.unreadCount).toBe(0)
    expect(generalSummary?.hasUnreadMentions).toBe(false)
    bobWs.close()
  })

  it('excluye de avisos y contadores los mensajes de agentes silenciados', () => {
    const db = openDatabase(':memory:')
    const now = '2026-12-16T10:00:00.000Z'
    run(
      db,
      `INSERT INTO users (id, email, name, avatar_color, password_hash, created_at, is_agent)
       VALUES ('human', 'ana@example.com', 'Ana', '#2f8f7a', 'x', ?, 0),
              ('agent', 'bot@example.com', 'Bot', '#2f8f7a', 'x', ?, 1)`,
      now,
      now,
    )
    run(
      db,
      `INSERT INTO workspaces (id, name, slug, description, invite_code, created_by, created_at)
       VALUES ('ws', 'Espacio', 'espacio', '', 'inv', 'human', ?)`,
      now,
    )
    run(
      db,
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
       VALUES ('ws', 'human', 'owner', ?), ('ws', 'agent', 'member', ?)`,
      now,
      now,
    )
    run(
      db,
      `INSERT INTO channels (id, workspace_id, name, kind, created_by, last_seq, created_at)
       VALUES ('ch', 'ws', 'general', 'public', 'human', 2, ?)`,
      now,
    )
    run(
      db,
      `INSERT INTO channel_members (channel_id, user_id, joined_at)
       VALUES ('ch', 'human', ?), ('ch', 'agent', ?)`,
      now,
      now,
    )
    run(
      db,
      `INSERT INTO messages (id, channel_id, workspace_id, user_id, content, seq, created_at)
       VALUES ('m1', 'ch', 'ws', 'agent', 'Hola @Ana', 1, ?), ('m2', 'ch', 'ws', 'agent', 'Segundo', 2, ?)`,
      now,
      now,
    )
    run(
      db,
      `INSERT INTO notification_preferences
         (workspace_id, user_id, mode, muted_agents, updated_at)
       VALUES ('ws', 'human', 'all', ?, ?)`,
      JSON.stringify(['agent']),
      now,
    )
    const events: ServerRealtimeEvent[] = []
    const engine = new NotificationEngine(
      db,
      {
        emitToUsers: (_ids: string[], event: ServerRealtimeEvent) => {
          events.push(event)
        },
      } as unknown as ConstructorParameters<typeof NotificationEngine>[1],
      { now: () => new Date(now) },
    )
    const channel = get<ChannelRow>(db, 'SELECT * FROM channels WHERE id = ?', 'ch')
    const first = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', 'm1')
    expect(channel).toBeTruthy()
    expect(first).toBeTruthy()
    if (!channel || !first) return
    engine.onMessageCreated({ channel, message: first, authorId: 'agent' })
    expect(events).toHaveLength(0)
    let summary = serializeChannelSummary(db, channel, 'human')
    expect(summary.unreadCount).toBe(0)
    expect(summary.hasUnreadMentions).toBe(false)
    const workspace = get<WorkspaceRow>(db, 'SELECT * FROM workspaces WHERE id = ?', 'ws')
    expect(workspace).toBeTruthy()
    if (!workspace) return
    // La actividad tampoco falla ni muestra mensajes del agente silenciado.
    let activity = getActivity(db, workspace, 'human')
    expect(activity.counts).toEqual({ mentions: 0, threads: 0, unread: 0 })
    expect(activity.items).toHaveLength(0)

    // Al quitar el silencio, el agente vuelve a avisar y a contar.
    run(db, "UPDATE notification_preferences SET muted_agents = '[]' WHERE workspace_id = 'ws'")
    const second = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', 'm2')
    expect(second).toBeTruthy()
    if (!second) return
    engine.onMessageCreated({ channel, message: second, authorId: 'agent' })
    expect(events).toHaveLength(1)
    const event = events[0]
    expect(event?.type).toBe('notification.created')
    summary = serializeChannelSummary(db, channel, 'human')
    expect(summary.unreadCount).toBe(2)
    expect(summary.hasUnreadMentions).toBe(true)
    activity = getActivity(db, workspace, 'human')
    expect(activity.counts.mentions).toBe(1)
    expect(activity.counts.unread).toBe(1)
    db.close()
  })

  it('migra a la versión 17 con preferencias finas, broadcast y roles', () => {
    const db = openDatabase(path.join(tempDir, 'notifications-migration.db'))
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(version.user_version).toBe(17)
    const prefColumns = db.prepare('PRAGMA table_info(notification_preferences)').all() as Array<{
      name: string
      dflt_value: string | null
    }>
    expect(prefColumns.find((column) => column.name === 'quiet_days')?.dflt_value).toBe(
      "'1,2,3,4,5,6,7'",
    )
    expect(prefColumns.find((column) => column.name === 'sound_enabled')?.dflt_value).toBe('1')
    expect(prefColumns.find((column) => column.name === 'muted_agents')?.dflt_value).toBe("'[]'")
    const notificationColumns = db.prepare('PRAGMA table_info(notifications)').all() as Array<{
      name: string
    }>
    expect(notificationColumns.some((column) => column.name === 'broadcast')).toBe(true)
    db.close()
  })
})
