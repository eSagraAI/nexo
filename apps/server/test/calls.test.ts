import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CALL_MAX_PARTICIPANTS,
  type CallSnapshot,
  type CallsConfigResponse,
  type CallsResponse,
  type ChannelMessagesResponse,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { buildCallSummaryContent, formatCallDuration } from '../src/calls.js'
import { api, bootstrap, type Client, generalOf, register, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-calls-test-'))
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
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

async function listen(): Promise<string> {
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  return `${address.replace('http', 'ws')}/ws`
}

async function createDm(owner: Client, other: Client): Promise<string> {
  const response = await api(app, owner, 'POST', `/api/workspaces/${owner.workspaceId}/dms`, {
    userId: other.user.id,
  })
  expect([200, 201], response.body).toContain(response.statusCode)
  return (response.json() as { channelId: string }).channelId
}

describe('formato de llamadas', () => {
  it('formatea duraciones y construye el mensaje final', () => {
    expect(formatCallDuration(0)).toBe('0 s')
    expect(formatCallDuration(59_999)).toBe('59 s')
    expect(formatCallDuration(61_000)).toBe('1 min 1 s')
    expect(formatCallDuration(3_600_000)).toBe('1 h 0 min')
    expect(formatCallDuration(7_440_000)).toBe('2 h 4 min')
    expect(buildCallSummaryContent(65_000, ['Alice'])).toBe(
      'Llamada finalizada · 1 min 5 s\nParticipó: Alice',
    )
    expect(buildCallSummaryContent(125_000, ['Alice', 'Bob'])).toBe(
      'Llamada finalizada · 2 min 5 s\nParticiparon: Alice, Bob',
    )
  })
})

describe('señalización de llamadas', () => {
  it('une, actualiza silencio/cámara/pantalla, señaliza y deja mensaje final', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const general = generalOf(await bootstrap(app, alice))

    const configResponse = await api(app, alice, 'GET', '/api/calls/config')
    expect(configResponse.statusCode).toBe(200)
    expect(configResponse.json() as CallsConfigResponse).toEqual({
      maxParticipants: CALL_MAX_PARTICIPANTS,
      iceServers: [],
      extraIceCandidates: [],
    })
    const policy = await app.inject({ method: 'GET', url: '/api/me' })
    expect(policy.headers['permissions-policy']).toContain('camera=(self)')
    expect(policy.headers['permissions-policy']).toContain('microphone=(self)')
    expect(policy.headers['permissions-policy']).toContain('geolocation=()')

    const wsUrl = await listen()
    const aliceWs = new WsClient(wsUrl, alice.cookie)
    const bobWs = new WsClient(wsUrl, bob.cookie)
    await Promise.all([aliceWs.opened, bobWs.opened])

    aliceWs.send({ type: 'call.join', channelId: general.id })
    const aliceJoined = await aliceWs.waitFor(
      'call.joined',
      (event) => event.call.channelId === general.id,
    )
    expect(aliceJoined.call.participants).toHaveLength(1)
    expect(aliceJoined.call.participants[0]).toMatchObject({
      userId: alice.user.id,
      name: 'Alice',
      muted: false,
      cameraOn: false,
      screenSharing: false,
    })
    expect(aliceJoined.call.maxParticipants).toBe(CALL_MAX_PARTICIPANTS)

    const bobSeesStart = await bobWs.waitFor(
      'call.state',
      (event) => event.channelId === general.id && event.call?.participants.length === 1,
    )
    expect(bobSeesStart.call?.participants[0]?.name).toBe('Alice')

    aliceWs.send({
      type: 'call.update',
      channelId: general.id,
      muted: true,
      cameraOn: true,
      screenSharing: true,
    })
    const bobSeesUpdate = await bobWs.waitFor(
      'call.state',
      (event) =>
        event.channelId === general.id &&
        Boolean(
          event.call?.participants.find((item) => item.userId === alice.user.id)?.screenSharing,
        ),
    )
    expect(bobSeesUpdate.call?.participants[0]).toMatchObject({
      muted: true,
      cameraOn: true,
      screenSharing: true,
    })

    bobWs.send({ type: 'call.join', channelId: general.id })
    const bobJoined = await bobWs.waitFor(
      'call.joined',
      (event) => event.call.participants.length === 2,
    )
    expect(bobJoined.call.participants.map((item) => item.name)).toEqual(['Alice', 'Bob'])
    const aliceSeesBob = await aliceWs.waitFor(
      'call.state',
      (event) => event.call?.participants.length === 2,
    )
    expect(aliceSeesBob.call?.participants.map((item) => item.userId)).toContain(bob.user.id)

    const offer = { kind: 'offer' as const, sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n' }
    bobWs.send({ type: 'call.signal', channelId: general.id, to: alice.user.id, signal: offer })
    const signal = await aliceWs.waitFor('call.signal', (event) => event.from === bob.user.id)
    expect(signal.signal).toEqual(offer)
    expect(signal.channelId).toBe(general.id)

    aliceWs.send({
      type: 'call.signal',
      channelId: general.id,
      to: bob.user.id,
      signal: { kind: 'answer', sdp: 'v=0\r\n' },
    })
    const answer = await bobWs.waitFor('call.signal', (event) => event.from === alice.user.id)
    expect(answer.signal).toEqual({ kind: 'answer', sdp: 'v=0\r\n' })

    bobWs.send({
      type: 'call.signal',
      channelId: general.id,
      to: alice.user.id,
      signal: {
        kind: 'candidate',
        candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host', sdpMLineIndex: 0 },
      },
    })
    const candidate = await aliceWs.waitFor('call.signal', (event) => event.from === bob.user.id)
    expect(candidate.signal.kind).toBe('candidate')

    // Señal inválida o destinatario ajeno a la llamada.
    bobWs.send({
      type: 'call.signal',
      channelId: general.id,
      to: alice.user.id,
      signal: { kind: 'x' },
    })
    const badSignal = await bobWs.waitFor('call.error', (event) => event.code === 'bad_signal')
    expect(badSignal.channelId).toBe(general.id)
    bobWs.send({ type: 'call.signal', channelId: general.id, to: 'nadie', signal: offer })
    await bobWs.waitFor('call.error', (event) => event.code === 'bad_signal')

    // Bob sale: Alice sigue sola y recibe el estado actualizado.
    bobWs.send({ type: 'call.leave', channelId: general.id })
    const aliceAlone = await aliceWs.waitFor(
      'call.state',
      (event) => event.channelId === general.id && event.call?.participants.length === 1,
    )
    expect(aliceAlone.call?.participants[0]?.userId).toBe(alice.user.id)

    // Alice sale: termina la llamada y queda el mensaje con duración y participantes.
    aliceWs.send({ type: 'call.leave', channelId: general.id })
    const ended = await aliceWs.waitFor(
      'call.state',
      (event) => event.channelId === general.id && event.call === null,
    )
    expect(ended.call).toBeNull()
    const summaryEvent = await aliceWs.waitFor(
      'message.created',
      (event) => event.message.channelId === general.id,
    )
    expect(summaryEvent.message.content).toContain('Llamada finalizada')
    expect(summaryEvent.message.content).toContain('Participaron: Alice, Bob')

    const history = await api(app, alice, 'GET', `/api/channels/${general.id}/messages`)
    expect(history.statusCode).toBe(200)
    const messages = (history.json() as ChannelMessagesResponse).messages
    const last = messages[messages.length - 1]
    expect(last?.content).toBe(summaryEvent.message.content)
    expect(last?.author.id).toBe(alice.user.id)

    const callsNow = await api(app, alice, 'GET', '/api/calls')
    expect((callsNow.json() as CallsResponse).calls).toEqual([])

    aliceWs.close()
    bobWs.close()
  })

  it('aplica el tope de participantes y avisa al llegar al límite', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const guests: Client[] = []
    for (let index = 0; index < CALL_MAX_PARTICIPANTS; index += 1) {
      guests.push(
        await register(app, `Invitado ${index + 1}`, `guest-${index + 1}@example.com`, inviteCode),
      )
    }
    const general = generalOf(await bootstrap(app, alice))
    const wsUrl = await listen()
    const clients: WsClient[] = []
    const everyone = [alice, ...guests]

    for (const [index, client] of everyone.entries()) {
      const ws = new WsClient(wsUrl, client.cookie)
      await ws.opened
      clients.push(ws)
      ws.send({ type: 'call.join', channelId: general.id })
      if (index < CALL_MAX_PARTICIPANTS) {
        const joined = await ws.waitFor(
          'call.joined',
          (event) => event.call.channelId === general.id,
        )
        expect(joined.call.participants).toHaveLength(index + 1)
      }
    }

    const overflow = clients[CALL_MAX_PARTICIPANTS]
    overflow?.send({ type: 'call.join', channelId: general.id })
    const error = await overflow?.waitFor('call.error', (event) => event.code === 'call_full')
    expect(error?.message).toContain(`${CALL_MAX_PARTICIPANTS} participantes`)

    const listed = await api(app, alice, 'GET', '/api/calls')
    const call = (listed.json() as CallsResponse).calls[0]
    expect(call?.participants).toHaveLength(CALL_MAX_PARTICIPANTS)

    // El primer participante sale: se libera una plaza.
    clients[0]?.send({ type: 'call.leave', channelId: general.id })
    await clients[1]?.waitFor(
      'call.state',
      (event) => event.call?.participants.length === CALL_MAX_PARTICIPANTS - 1,
    )
    overflow?.send({ type: 'call.join', channelId: general.id })
    const lateJoin = await overflow?.waitFor(
      'call.joined',
      (event) => event.call.participants.length === CALL_MAX_PARTICIPANTS,
    )
    expect(lateJoin?.call.participants).toHaveLength(CALL_MAX_PARTICIPANTS)

    for (const ws of clients) ws.close()
  })

  it('avisa si ya estás en otra llamada, comprueba permisos y limpia al desconectar', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const carol = await register(app, 'Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(app, alice))
    const dmId = await createDm(alice, bob)

    const privateResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      { name: 'secreto', kind: 'private', channelType: 'chat' },
    )
    const privateChannel = privateResponse.json() as { id: string }
    const forumResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      { name: 'foro-llamadas', kind: 'public', channelType: 'forum' },
    )
    const forum = forumResponse.json() as { id: string }

    const wsUrl = await listen()
    const aliceWs = new WsClient(wsUrl, alice.cookie)
    const bobWs = new WsClient(wsUrl, bob.cookie)
    await Promise.all([aliceWs.opened, bobWs.opened])

    // Sin acceso al canal privado ni soporte en foros.
    bobWs.send({ type: 'call.join', channelId: privateChannel.id })
    await bobWs.waitFor('call.error', (event) => event.code === 'not_member')
    aliceWs.send({ type: 'call.join', channelId: forum.id })
    await aliceWs.waitFor('call.error', (event) => event.code === 'unsupported_channel')

    // Llamada de Alice en #general y de Bob en el DM.
    aliceWs.send({ type: 'call.join', channelId: general.id })
    await aliceWs.waitFor('call.joined', (event) => event.call.channelId === general.id)
    bobWs.send({ type: 'call.join', channelId: dmId })
    const bobDm = await bobWs.waitFor('call.joined', (event) => event.call.channelId === dmId)
    expect(bobDm.call.participants[0]?.userId).toBe(bob.user.id)

    // Bob intenta unirse a #general estando en el DM.
    bobWs.send({ type: 'call.join', channelId: general.id })
    const already = await bobWs.waitFor('call.error', (event) => event.code === 'already_in_call')
    expect(already.message).toContain('Ya estás en otra llamada')

    // Carol no ve llamadas de canales donde no está y la API le devuelve lista vacía.
    const carolWs = new WsClient(wsUrl, carol.cookie)
    await carolWs.opened
    const carolCalls = await api(app, carol, 'GET', '/api/calls')
    expect((carolCalls.json() as CallsResponse).calls).toEqual([])

    // Bob sale del DM (mensaje final) y se une a #general.
    bobWs.send({ type: 'call.leave', channelId: dmId })
    const dmSummary = await bobWs.waitFor(
      'message.created',
      (event) =>
        event.message.channelId === dmId && event.message.content.includes('Llamada finalizada'),
    )
    expect(dmSummary.message.content).toContain('Participó: Bob')
    await bobWs.waitFor('call.state', (event) => event.channelId === dmId && event.call === null)

    bobWs.send({ type: 'call.join', channelId: general.id })
    const joinedGeneral = await bobWs.waitFor(
      'call.joined',
      (event) => event.call.channelId === general.id && event.call.participants.length === 2,
    )
    expect(joinedGeneral.call.participants.map((item) => item.name)).toEqual(['Alice', 'Bob'])
    // Alice ve la llamada del DM (es miembro del DM) y la de #general.
    const aliceCalls = (await api(app, alice, 'GET', '/api/calls')).json() as CallsResponse
    expect(aliceCalls.calls.map((call: CallSnapshot) => call.channelId)).toContain(general.id)

    // Al cerrarse el socket de Bob, se limpia su participación sin acción suya.
    bobWs.close()
    const aliceAlone = await aliceWs.waitFor(
      'call.state',
      (event) => event.channelId === general.id && event.call?.participants.length === 1,
    )
    expect(aliceAlone.call?.participants[0]?.userId).toBe(alice.user.id)

    // Alice cierra su socket: se termina la llamada y queda el mensaje de Alice.
    aliceWs.send({ type: 'call.leave', channelId: general.id })
    const finalMessage = await aliceWs.waitFor(
      'message.created',
      (event) =>
        event.message.channelId === general.id &&
        event.message.content.includes('Llamada finalizada'),
    )
    expect(finalMessage.message.content).toContain('Participaron: Alice, Bob')
    await aliceWs.waitFor(
      'call.state',
      (event) => event.channelId === general.id && event.call === null,
    )

    carolWs.close()
    aliceWs.close()
  })

  it('expone los servidores ICE de coturn desde la configuración del entorno', async () => {
    const secondDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-calls-turn-'))
    const turnApp = await buildApp({
      config: {
        dataDir: secondDir,
        dbPath: ':memory:',
        uploadsDir: path.join(secondDir, 'uploads'),
        webDistDir: path.join(secondDir, 'missing-web'),
        logger: false,
        turnUrl: 'turn:127.0.0.1:3478?transport=udp, turn:127.0.0.1:3478?transport=tcp',
        turnUsername: 'nexo',
        turnCredential: 'secreto-local',
      },
      logger: false,
      schedulerIntervalMs: 60_000,
    })
    try {
      const response = await turnApp.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { name: 'TURNO', email: 'turno@example.com', password: 'dummy-clave-123' },
      })
      expect(response.statusCode).toBe(201)
      const header = response.headers['set-cookie']
      const rawCookie = Array.isArray(header) ? header[0] : header
      const cookie = (rawCookie ?? '').split(';')[0] ?? ''
      const configResponse = await turnApp.inject({
        method: 'GET',
        url: '/api/calls/config',
        headers: { cookie },
      })
      expect(configResponse.statusCode).toBe(200)
      const configBody = configResponse.json() as CallsConfigResponse
      expect(configBody.maxParticipants).toBe(CALL_MAX_PARTICIPANTS)
      expect(configBody.iceServers).toHaveLength(1)
      expect(configBody.iceServers[0]?.urls).toEqual([
        'turn:127.0.0.1:3478?transport=udp',
        'turn:127.0.0.1:3478?transport=tcp',
      ])
      expect(configBody.iceServers[0]?.username).toBe('nexo')
      expect(configBody.iceServers[0]?.credential).toBe('secreto-local')
    } finally {
      await turnApp.close()
      fs.rmSync(secondDir, { recursive: true, force: true })
    }
  })
})
