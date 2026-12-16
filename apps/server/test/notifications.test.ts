import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  ChannelSummary,
  DndResponse,
  ForumTopicDetailResponse,
  NotificationItem,
  NotificationSummaryResponse,
  NotificationsOverviewResponse,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import {
  decideNotificationKind,
  isDndActive,
  isQuietTimeAt,
  keywordMatches,
  normalizeNotificationText,
} from '../src/notifications.js'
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
      decideNotificationKind('muted', { ...base, mention: true, threadReply: true }),
    ).toBeNull()
    expect(decideNotificationKind('muted', { ...base, keyword: true })).toBe('keyword')
    expect(decideNotificationKind('mentions', { ...base, threadReply: true })).toBe('thread')
    expect(decideNotificationKind('mentions', { ...base, mention: true })).toBe('mention')
    expect(decideNotificationKind('mentions', { ...base, directMessage: true })).toBe('dm')
    expect(decideNotificationKind('mentions', base)).toBeNull()
    expect(decideNotificationKind('all', base)).toBe('channel')
    expect(decideNotificationKind('all', { ...base, directMessage: true })).toBe('dm')
    expect(decideNotificationKind('all', { ...base, keyword: true })).toBe('keyword')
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

    // Canal silenciado: ni mensajes normales ni menciones.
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
    await sleep(30)
    expect((await overview(bob)).notifications).toHaveLength(2)

    // Una palabra clave siempre avisa aunque el canal esté silenciado.
    response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${bob.workspaceId}/notifications/keywords`,
      { keywords: ['Reunión', 'despliegue'] },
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

    dndResponse = await api(app, bob, 'PATCH', '/api/me/dnd', { enabled: true })
    expect(dndResponse.statusCode, dndResponse.body).toBe(200)
    expect((dndResponse.json() as DndResponse).dndUntil).toBe('9999-12-31T23:59:59.999Z')
    dndResponse = await api(app, bob, 'PATCH', '/api/me/dnd', { enabled: false })
    expect((dndResponse.json() as DndResponse).dndUntil).toBeNull()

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
})
