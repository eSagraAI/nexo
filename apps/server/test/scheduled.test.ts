import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Message, Reminder, ScheduledMessage } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { api, bootstrap, type Client, generalOf, register, sleep, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-scheduled-test-'))
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: ':memory:',
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    logger: false,
    schedulerIntervalMs: 60,
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

async function sendMessage(client: Client, channelId: string, content: string): Promise<Message> {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/messages`, {
    content,
  })
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as Message
}

describe('mensajes programados y recordatorios', () => {
  it('entrega un mensaje programado a su hora, lo marca como enviado y permite cancelar otro', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const general = generalOf(await bootstrap(app, alice))

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const aliceWs = new WsClient(wsUrl, alice.cookie)
    const bobWs = new WsClient(wsUrl, bob.cookie)
    await Promise.all([aliceWs.opened, bobWs.opened])

    const dueAt = new Date(Date.now() + 350).toISOString()
    const created = await api(app, alice, 'POST', '/api/scheduled-messages', {
      channelId: general.id,
      content: 'Mensaje programado de Alice',
      scheduledFor: dueAt,
    })
    expect(created.statusCode, created.body).toBe(201)
    const scheduled = created.json() as ScheduledMessage
    expect(scheduled.status).toBe('pending')
    expect(scheduled.channel.name).toBe('general')
    await aliceWs.waitFor('scheduled.refresh')

    const denied = await api(app, bob, 'DELETE', `/api/scheduled-messages/${scheduled.id}`)
    expect(denied.statusCode).toBe(404)

    const delivered = await bobWs.waitFor(
      'message.created',
      (event) => event.message.content === 'Mensaje programado de Alice',
      3000,
    )
    expect(delivered.message.author.id).toBe(alice.user.id)
    expect(delivered.message.channelId).toBe(general.id)

    await sleep(80)
    const list = await api(
      app,
      alice,
      'GET',
      `/api/scheduled-messages?workspaceId=${alice.workspaceId}`,
    )
    expect(list.statusCode).toBe(200)
    const items = (list.json() as { scheduled: ScheduledMessage[] }).scheduled
    const sent = items.find((item) => item.id === scheduled.id)
    expect(sent?.status).toBe('sent')
    expect(sent?.sentMessageId).toBe(delivered.message.id)
    expect(sent?.sentAt).not.toBeNull()

    // Cancelar antes de la hora evita el envío.
    const future = new Date(Date.now() + 60_000).toISOString()
    const toCancel = await api(app, alice, 'POST', '/api/scheduled-messages', {
      channelId: general.id,
      content: 'No debe enviarse',
      scheduledFor: future,
    })
    expect(toCancel.statusCode, toCancel.body).toBe(201)
    const cancelId = (toCancel.json() as ScheduledMessage).id
    const cancelled = await api(app, alice, 'DELETE', `/api/scheduled-messages/${cancelId}`)
    expect(cancelled.statusCode, cancelled.body).toBe(200)
    expect((cancelled.json() as ScheduledMessage).status).toBe('cancelled')
    const cancelAgain = await api(app, alice, 'DELETE', `/api/scheduled-messages/${cancelId}`)
    expect(cancelAgain.statusCode).toBe(400)

    const messages = await api(app, alice, 'GET', `/api/channels/${general.id}/messages`)
    const contents = (messages.json() as { messages: Message[] }).messages.map(
      (message) => message.content,
    )
    expect(contents).toContain('Mensaje programado de Alice')
    expect(contents).not.toContain('No debe enviarse')

    // Validaciones.
    const past = await api(app, alice, 'POST', '/api/scheduled-messages', {
      channelId: general.id,
      content: 'Tarde',
      scheduledFor: new Date(Date.now() - 1000).toISOString(),
    })
    expect(past.statusCode).toBe(400)
    const empty = await api(app, alice, 'POST', '/api/scheduled-messages', {
      channelId: general.id,
      content: '   ',
      scheduledFor: future,
    })
    expect(empty.statusCode).toBe(400)

    aliceWs.close()
    bobWs.close()
  })

  it('programa mensajes con nota insertada y marca como fallido si el mensaje original se borra', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))

    const noteResponse = await api(app, alice, 'POST', '/api/notes', {
      scopeType: 'channel',
      scopeId: general.id,
    })
    const note = (noteResponse.json() as { note: { id: string } }).note

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const aliceWs = new WsClient(wsUrl, alice.cookie)
    await aliceWs.opened

    const withEmbed = await api(app, alice, 'POST', '/api/scheduled-messages', {
      channelId: general.id,
      content: '',
      embed: { type: 'note', id: note.id },
      scheduledFor: new Date(Date.now() + 250).toISOString(),
    })
    expect(withEmbed.statusCode, withEmbed.body).toBe(201)
    const delivered = await aliceWs.waitFor(
      'message.created',
      (event) => event.message.embed?.type === 'note' && event.message.embed.id === note.id,
      3000,
    )
    expect(delivered.message.embed?.type).toBe('note')

    // Un programado en respuesta a un mensaje que se borra antes de la hora falla.
    const parent = await sendMessage(alice, general.id, 'Mensaje original')
    const replyScheduled = await api(app, alice, 'POST', '/api/scheduled-messages', {
      channelId: general.id,
      content: 'Respuesta programada',
      parentId: parent.id,
      scheduledFor: new Date(Date.now() + 300).toISOString(),
    })
    expect(replyScheduled.statusCode, replyScheduled.body).toBe(201)
    const replyId = (replyScheduled.json() as ScheduledMessage).id
    const deleted = await api(app, alice, 'DELETE', `/api/messages/${parent.id}`)
    expect(deleted.statusCode).toBe(200)

    await sleep(500)
    const list = await api(app, alice, 'GET', '/api/scheduled-messages')
    const failed = (list.json() as { scheduled: ScheduledMessage[] }).scheduled.find(
      (item) => item.id === replyId,
    )
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toContain('eliminado')

    aliceWs.close()
  })

  it('crea, entrega y cancela recordatorios sobre mensajes', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const general = generalOf(await bootstrap(app, alice))
    const message = await sendMessage(bob, general.id, 'Revisad el informe antes del viernes')

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const aliceWs = new WsClient(wsUrl, alice.cookie)
    await aliceWs.opened

    const created = await api(app, alice, 'POST', '/api/reminders', {
      messageId: message.id,
      remindAt: new Date(Date.now() + 300).toISOString(),
    })
    expect(created.statusCode, created.body).toBe(201)
    const reminder = created.json() as Reminder
    expect(reminder.status).toBe('pending')
    expect(reminder.message?.content).toBe('Revisad el informe antes del viernes')
    expect(reminder.message?.authorName).toBe('Bob')
    expect(reminder.channel.name).toBe('general')

    const denied = await api(app, bob, 'DELETE', `/api/reminders/${reminder.id}`)
    expect(denied.statusCode).toBe(404)

    const due = await aliceWs.waitFor(
      'reminder.due',
      (event) => event.reminder.id === reminder.id,
      3000,
    )
    expect(due.reminder.status).toBe('sent')
    expect(due.reminder.messageId).toBe(message.id)
    expect(due.reminder.message?.content).toBe('Revisad el informe antes del viernes')

    await sleep(80)
    const list = await api(app, alice, 'GET', `/api/reminders?workspaceId=${alice.workspaceId}`)
    expect(list.statusCode).toBe(200)
    const items = (list.json() as { reminders: Reminder[] }).reminders
    const sent = items.find((item) => item.id === reminder.id)
    expect(sent?.status).toBe('sent')
    expect(sent?.sentAt).not.toBeNull()

    // Cancelar un recordatorio pendiente.
    const future = new Date(Date.now() + 60_000).toISOString()
    const second = await api(app, alice, 'POST', '/api/reminders', {
      messageId: message.id,
      remindAt: future,
    })
    expect(second.statusCode, second.body).toBe(201)
    const secondId = (second.json() as Reminder).id
    const cancelled = await api(app, alice, 'DELETE', `/api/reminders/${secondId}`)
    expect(cancelled.statusCode, cancelled.body).toBe(200)
    expect((cancelled.json() as Reminder).status).toBe('cancelled')
    const cancelAgain = await api(app, alice, 'DELETE', `/api/reminders/${secondId}`)
    expect(cancelAgain.statusCode).toBe(400)

    // Validaciones: fecha pasada y mensaje eliminado.
    const past = await api(app, alice, 'POST', '/api/reminders', {
      messageId: message.id,
      remindAt: new Date(Date.now() - 1000).toISOString(),
    })
    expect(past.statusCode).toBe(400)
    const deleted = await api(app, bob, 'DELETE', `/api/messages/${message.id}`)
    expect(deleted.statusCode).toBe(200)
    const onDeleted = await api(app, alice, 'POST', '/api/reminders', {
      messageId: message.id,
      remindAt: future,
    })
    expect(onDeleted.statusCode).toBe(400)

    aliceWs.close()
  })
})
