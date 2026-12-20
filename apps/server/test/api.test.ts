import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  ActivityResponse,
  Attachment,
  AuthResponse,
  BootstrapResponse,
  ChannelMessagesResponse,
  ChannelSummary,
  InviteInfo,
  MeResponse,
  Message,
  PinnedMessagesResponse,
  SavedMessagesResponse,
  SearchResponse,
  ServerRealtimeEvent,
  ThreadResponse,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { buildApp } from '../src/app.js'

interface Client {
  cookie: string
  user: MeResponse['user']
  workspaceId: string
}

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-test-'))
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: ':memory:',
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    logger: false,
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

function cookieFrom(response: {
  headers: Record<string, string | string[] | number | undefined>
}): string {
  const header = response.headers['set-cookie']
  const raw = Array.isArray(header) ? header[0] : header
  if (typeof raw !== 'string' || !raw) {
    throw new Error('La respuesta no incluyó cookie de sesión.')
  }
  return raw.split(';')[0] ?? ''
}

async function register(name: string, email: string, inviteCode?: string): Promise<Client> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name, email, password: 'dummy-clave-123', inviteCode },
  })
  expect(response.statusCode, response.body).toBe(201)
  const body = response.json() as AuthResponse
  const workspace = body.me.workspaces[0]
  if (!workspace) throw new Error('El registro no creó un espacio.')
  return { cookie: cookieFrom(response), user: body.me.user, workspaceId: workspace.id }
}

async function bootstrap(client: Client): Promise<BootstrapResponse> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/workspaces/${client.workspaceId}/bootstrap`,
    headers: { cookie: client.cookie },
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as BootstrapResponse
}

async function sendMessage(
  client: Client,
  channelId: string,
  payload: { content?: string; parentId?: string; clientMsgId?: string; fileIds?: string[] },
): Promise<Message> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/channels/${channelId}/messages`,
    headers: { cookie: client.cookie },
    payload,
  })
  expect([200, 201], response.body).toContain(response.statusCode)
  return response.json() as Message
}

function generalOf(boot: BootstrapResponse): ChannelSummary {
  const general = boot.channels.find((channel) => channel.name === 'general')
  if (!general) throw new Error('No se encontró #general.')
  return general
}

describe('cuentas, espacios y aislamiento', () => {
  it('registra una cuenta, crea su espacio y rechaza correos duplicados', async () => {
    const alice = await register('Alice Fuentes', 'alice@example.com')
    const meResponse = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: alice.cookie },
    })
    expect(meResponse.statusCode).toBe(200)
    const me = meResponse.json() as MeResponse
    expect(me.user.email).toBe('alice@example.com')
    expect(me.workspaces).toHaveLength(1)

    const boot = await bootstrap(alice)
    expect(boot.workspace.name).toBe('Espacio de Alice')
    expect(boot.channels.map((channel) => channel.name)).toEqual(['general'])
    expect(boot.members[0]?.role).toBe('owner')

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'Otra Alice', email: 'ALICE@example.com', password: 'dummy-clave-123' },
    })
    expect(duplicate.statusCode).toBe(409)

    const weak = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'Débil', email: 'debil@example.com', password: 'corta' },
    })
    expect(weak.statusCode).toBe(400)

    const noAuth = await app.inject({ method: 'GET', url: '/api/me' })
    expect(noAuth.statusCode).toBe(401)
  })

  it('une a una persona mediante invitación y la mantiene aislada de otros espacios', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const aliceBoot = await bootstrap(alice)
    const inviteCode = aliceBoot.workspace.inviteCode

    const inviteResponse = await app.inject({ method: 'GET', url: `/api/invites/${inviteCode}` })
    expect(inviteResponse.statusCode).toBe(200)
    expect((inviteResponse.json() as InviteInfo).workspaceName).toBe(aliceBoot.workspace.name)

    const bob = await register('Bob', 'bob@example.com', inviteCode)
    expect(bob.workspaceId).toBe(alice.workspaceId)
    const bobBoot = await bootstrap(bob)
    expect(bobBoot.workspace.id).toBe(alice.workspaceId)
    expect(bobBoot.members).toHaveLength(2)
    expect(generalOf(bobBoot).isMember).toBe(true)

    const carol = await register('Carol', 'carol@example.com')
    const carolBoot = await bootstrap(carol)
    expect(carolBoot.workspace.id).not.toBe(alice.workspaceId)

    const forbidden = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/bootstrap`,
      headers: { cookie: carol.cookie },
    })
    expect(forbidden.statusCode).toBe(404)

    const invalidInvite = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Nadie',
        email: 'nadie@example.com',
        password: 'dummy-clave-123',
        inviteCode: 'NOEXISTE',
      },
    })
    expect(invalidInvite.statusCode).toBe(400)

    const wrongPassword = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'alice@example.com', password: 'dummy-mala-clave' },
    })
    expect(wrongPassword.statusCode).toBe(401)

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'alice@example.com', password: 'dummy-clave-123' },
    })
    expect(login.statusCode).toBe(200)
    expect(cookieFrom(login)).toContain('nexo_session=')
  })

  it('crea canales públicos y privados y protege los privados', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )

    const publicResponse = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/channels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'Diseño de Producto', description: 'Ideas y prototipos' },
    })
    expect(publicResponse.statusCode, publicResponse.body).toBe(201)
    const publicChannel = publicResponse.json() as ChannelSummary
    expect(publicChannel.name).toBe('diseno-de-producto')

    const duplicate = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/channels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'diseno de producto' },
    })
    expect(duplicate.statusCode).toBe(409)

    const privateResponse = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/channels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'secreto', kind: 'private' },
    })
    expect(privateResponse.statusCode).toBe(201)
    const privateChannel = privateResponse.json() as ChannelSummary

    const bobBoot = await bootstrap(bob)
    expect(bobBoot.channels.map((channel) => channel.id)).not.toContain(privateChannel.id)
    expect(bobBoot.discover.map((channel) => channel.id)).toContain(publicChannel.id)
    expect(bobBoot.discover.map((channel) => channel.id)).not.toContain(privateChannel.id)

    const bobPrivateRead = await app.inject({
      method: 'GET',
      url: `/api/channels/${privateChannel.id}/messages`,
      headers: { cookie: bob.cookie },
    })
    expect(bobPrivateRead.statusCode).toBe(404)

    const bobPrivatePost = await app.inject({
      method: 'POST',
      url: `/api/channels/${privateChannel.id}/messages`,
      headers: { cookie: bob.cookie },
      payload: { content: 'No debería entrar' },
    })
    expect(bobPrivatePost.statusCode).toBe(404)

    const join = await app.inject({
      method: 'POST',
      url: `/api/channels/${publicChannel.id}/join`,
      headers: { cookie: bob.cookie },
    })
    expect(join.statusCode).toBe(200)
    expect((join.json() as ChannelSummary).isMember).toBe(true)

    const addBob = await app.inject({
      method: 'POST',
      url: `/api/channels/${privateChannel.id}/members`,
      headers: { cookie: alice.cookie },
      payload: { userId: bob.user.id },
    })
    expect(addBob.statusCode).toBe(200)
    const afterAdd = await bootstrap(bob)
    expect(afterAdd.channels.map((channel) => channel.id)).toContain(privateChannel.id)
  })
})

describe('mensajería, hilos, reacciones y búsqueda', () => {
  it('envía mensajes sin duplicados, gestiona reacciones, hilos y no leídos', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const aliceBoot = await bootstrap(alice)
    const general = generalOf(aliceBoot)

    const first = await sendMessage(alice, general.id, {
      content: 'Primer mensaje del equipo',
      clientMsgId: 'client-1',
    })
    const duplicate = await sendMessage(alice, general.id, {
      content: 'Primer mensaje del equipo',
      clientMsgId: 'client-1',
    })
    expect(duplicate.id).toBe(first.id)
    expect(first.seq).toBe(1)

    const bobBoot = await bootstrap(bob)
    expect(generalOf(bobBoot).unreadCount).toBe(1)

    const reaction = await app.inject({
      method: 'POST',
      url: `/api/messages/${first.id}/reactions`,
      headers: { cookie: bob.cookie },
      payload: { emoji: '👍' },
    })
    expect(reaction.statusCode).toBe(200)

    const aliceView = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/messages`,
      headers: { cookie: alice.cookie },
    })
    const aliceMessages = (aliceView.json() as ChannelMessagesResponse).messages
    expect(aliceMessages[0]?.reactions[0]).toMatchObject({ emoji: '👍', count: 1, reacted: false })

    const reply = await sendMessage(bob, general.id, {
      content: 'Respondo en hilo',
      parentId: first.id,
    })
    expect(reply.parentId).toBe(first.id)

    const threadResponse = await app.inject({
      method: 'GET',
      url: `/api/messages/${first.id}/thread`,
      headers: { cookie: alice.cookie },
    })
    expect(threadResponse.statusCode).toBe(200)
    const thread = threadResponse.json() as ThreadResponse
    expect(thread.replies).toHaveLength(1)
    expect(thread.parent.replyCount).toBe(1)

    const listAfterReply = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/messages`,
      headers: { cookie: alice.cookie },
    })
    const topLevel = (listAfterReply.json() as ChannelMessagesResponse).messages
    expect(topLevel).toHaveLength(1)
    expect(topLevel[0]?.replyCount).toBe(1)

    const bobAfterReplies = await bootstrap(bob)
    expect(generalOf(bobAfterReplies).unreadCount).toBe(0)

    await sendMessage(alice, general.id, { content: '¿Llega bien por ahí?' })
    const bobWithNewMessage = await bootstrap(bob)
    expect(generalOf(bobWithNewMessage).unreadCount).toBe(1)

    const markRead = await app.inject({
      method: 'POST',
      url: `/api/channels/${general.id}/read`,
      headers: { cookie: bob.cookie },
      payload: { seq: 3 },
    })
    expect(markRead.statusCode).toBe(200)
    expect((markRead.json() as { lastReadSeq: number }).lastReadSeq).toBe(3)
    const bobAfterRead = await bootstrap(bob)
    expect(generalOf(bobAfterRead).unreadCount).toBe(0)

    const toggleOff = await app.inject({
      method: 'POST',
      url: `/api/messages/${first.id}/reactions`,
      headers: { cookie: bob.cookie },
      payload: { emoji: '👍' },
    })
    expect(toggleOff.statusCode).toBe(200)
    const threadAfterToggle = await app.inject({
      method: 'GET',
      url: `/api/messages/${first.id}/thread`,
      headers: { cookie: alice.cookie },
    })
    expect((threadAfterToggle.json() as ThreadResponse).parent.reactions).toHaveLength(0)

    const badEmoji = await app.inject({
      method: 'POST',
      url: `/api/messages/${first.id}/reactions`,
      headers: { cookie: bob.cookie },
      payload: { emoji: '🦄' },
    })
    expect(badEmoji.statusCode).toBe(400)
  })

  it('solo permite editar al autor y permite moderar a los propietarios', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const general = generalOf(await bootstrap(alice))

    const message = await sendMessage(alice, general.id, { content: 'Texto original' })
    const bobEdit = await app.inject({
      method: 'PATCH',
      url: `/api/messages/${message.id}`,
      headers: { cookie: bob.cookie },
      payload: { content: 'Secuestrado' },
    })
    expect(bobEdit.statusCode).toBe(403)

    const ownEdit = await app.inject({
      method: 'PATCH',
      url: `/api/messages/${message.id}`,
      headers: { cookie: alice.cookie },
      payload: { content: 'Texto corregido' },
    })
    expect(ownEdit.statusCode).toBe(200)
    const edited = ownEdit.json() as Message
    expect(edited.content).toBe('Texto corregido')
    expect(edited.editedAt).not.toBeNull()

    const bobDelete = await app.inject({
      method: 'DELETE',
      url: `/api/messages/${message.id}`,
      headers: { cookie: bob.cookie },
    })
    expect(bobDelete.statusCode).toBe(403)

    const ownerDelete = await app.inject({
      method: 'DELETE',
      url: `/api/messages/${message.id}`,
      headers: { cookie: alice.cookie },
    })
    expect(ownerDelete.statusCode).toBe(200)

    const afterDelete = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/messages`,
      headers: { cookie: alice.cookie },
    })
    expect((afterDelete.json() as ChannelMessagesResponse).messages).toHaveLength(0)
  })

  it('busca solo en canales a los que pertenece la persona', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const general = generalOf(await bootstrap(alice))

    await sendMessage(alice, general.id, { content: 'Hablemos de la constelación de ideas' })
    const privateResponse = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/channels`,
      headers: { cookie: alice.cookie },
      payload: { name: 'privado', kind: 'private' },
    })
    const privateChannel = privateResponse.json() as ChannelSummary
    await sendMessage(alice, privateChannel.id, { content: 'Plan secreto de la constelación' })

    const bobSearch = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/search?q=constelación`,
      headers: { cookie: bob.cookie },
    })
    expect(bobSearch.statusCode).toBe(200)
    const bobResults = (bobSearch.json() as SearchResponse).results
    expect(bobResults).toHaveLength(1)
    expect(bobResults[0]?.channel?.id).toBe(general.id)

    const aliceSearch = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/search?q=constelación`,
      headers: { cookie: alice.cookie },
    })
    expect((aliceSearch.json() as SearchResponse).results).toHaveLength(2)

    const shortQuery = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/search?q=c`,
      headers: { cookie: alice.cookie },
    })
    expect(shortQuery.statusCode).toBe(400)
  })

  it('abre mensajes directos una sola vez y los mantiene privados', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(alice)).workspace.inviteCode
    const bob = await register('Bob', 'bob@example.com', inviteCode)
    const carol = await register('Carol', 'carol@example.com', inviteCode)

    const dmResponse = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/dms`,
      headers: { cookie: alice.cookie },
      payload: { userId: bob.user.id },
    })
    expect(dmResponse.statusCode, dmResponse.body).toBe(201)
    const { channelId } = dmResponse.json() as { channelId: string }

    const again = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/dms`,
      headers: { cookie: bob.cookie },
      payload: { userId: alice.user.id },
    })
    expect(again.statusCode).toBe(200)
    expect((again.json() as { channelId: string }).channelId).toBe(channelId)

    const bobBoot = await bootstrap(bob)
    expect(bobBoot.dms).toHaveLength(1)
    expect(bobBoot.dms[0]?.dmUser?.id).toBe(alice.user.id)
    expect(bobBoot.dms[0]?.name).toBe('Alice')

    await sendMessage(alice, channelId, { content: 'Solo para ti' })
    const carolRead = await app.inject({
      method: 'GET',
      url: `/api/channels/${channelId}/messages`,
      headers: { cookie: carol.cookie },
    })
    expect(carolRead.statusCode).toBe(404)
  })

  it('sube archivos, los adjunta y solo los muestra a quien tiene acceso', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const carol = await register('Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(alice))

    const boundary = '----nexoTestBoundary'
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="nota.txt"',
      'Content-Type: text/plain',
      '',
      'contenido de prueba',
      `--${boundary}--`,
      '',
    ].join('\r\n')
    const upload = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/files`,
      headers: {
        cookie: alice.cookie,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    })
    expect(upload.statusCode, upload.body).toBe(201)
    const attachment = upload.json() as Attachment
    expect(attachment.name).toBe('nota.txt')
    expect(attachment.size).toBeGreaterThan(0)

    const beforeAttachCarol = await app.inject({
      method: 'GET',
      url: attachment.url,
      headers: { cookie: carol.cookie },
    })
    expect(beforeAttachCarol.statusCode).toBe(404)

    const message = await sendMessage(alice, general.id, { fileIds: [attachment.id] })
    expect(message.attachments).toHaveLength(1)
    expect(message.attachments[0]?.name).toBe('nota.txt')

    const downloadBob = await app.inject({
      method: 'GET',
      url: attachment.url,
      headers: { cookie: bob.cookie },
    })
    expect(downloadBob.statusCode).toBe(200)
    expect(downloadBob.body).toBe('contenido de prueba')

    const downloadCarol = await app.inject({
      method: 'GET',
      url: attachment.url,
      headers: { cookie: carol.cookie },
    })
    expect(downloadCarol.statusCode).toBe(404)

    const reuse = await app.inject({
      method: 'POST',
      url: `/api/channels/${general.id}/messages`,
      headers: { cookie: alice.cookie },
      payload: { content: 'Reutilizo archivo', fileIds: [attachment.id] },
    })
    expect(reuse.statusCode).toBe(400)
  })
})

describe('vistas previas de archivos', () => {
  async function upload(
    client: Client,
    name: string,
    mime: string,
    content: string | Buffer,
  ): Promise<Attachment> {
    const boundary = '----nexoPreviewBoundary'
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`,
    )
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
    const data = typeof content === 'string' ? Buffer.from(content) : content
    const response = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${client.workspaceId}/files`,
      headers: {
        cookie: client.cookie,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat([head, data, tail]),
    })
    expect(response.statusCode, response.body).toBe(201)
    return response.json() as Attachment
  }

  it('sirve rangos HTTP para audio y vídeo con permisos de canal', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const carol = await register('Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(alice))
    const clip = await upload(alice, 'clip.mp3', 'audio/mpeg', '0123456789')

    const message = await sendMessage(alice, general.id, { fileIds: [clip.id] })
    expect(message.attachments[0]?.id).toBe(clip.id)

    const full = await app.inject({
      method: 'GET',
      url: clip.url,
      headers: { cookie: bob.cookie },
    })
    expect(full.statusCode).toBe(200)
    expect(full.body).toBe('0123456789')
    expect(full.headers['accept-ranges']).toBe('bytes')
    expect(full.headers['content-length']).toBe('10')
    expect(full.headers['content-type']).toBe('audio/mpeg')
    expect(full.headers['content-disposition']).toContain('inline')

    const middle = await app.inject({
      method: 'GET',
      url: clip.url,
      headers: { cookie: bob.cookie, range: 'bytes=2-5' },
    })
    expect(middle.statusCode).toBe(206)
    expect(middle.body).toBe('2345')
    expect(middle.headers['content-range']).toBe('bytes 2-5/10')
    expect(middle.headers['content-length']).toBe('4')
    expect(middle.headers['accept-ranges']).toBe('bytes')

    const open = await app.inject({
      method: 'GET',
      url: clip.url,
      headers: { cookie: bob.cookie, range: 'bytes=7-' },
    })
    expect(open.statusCode).toBe(206)
    expect(open.body).toBe('789')
    expect(open.headers['content-range']).toBe('bytes 7-9/10')

    const suffix = await app.inject({
      method: 'GET',
      url: clip.url,
      headers: { cookie: bob.cookie, range: 'bytes=-3' },
    })
    expect(suffix.statusCode).toBe(206)
    expect(suffix.body).toBe('789')
    expect(suffix.headers['content-range']).toBe('bytes 7-9/10')

    const clamped = await app.inject({
      method: 'GET',
      url: clip.url,
      headers: { cookie: bob.cookie, range: 'bytes=8-999' },
    })
    expect(clamped.statusCode).toBe(206)
    expect(clamped.body).toBe('89')
    expect(clamped.headers['content-range']).toBe('bytes 8-9/10')

    for (const range of ['bytes=10-', 'bytes=5-2', 'bytes=0-1,3-4', 'bytes=abc-def']) {
      const invalid = await app.inject({
        method: 'GET',
        url: clip.url,
        headers: { cookie: bob.cookie, range },
      })
      expect(invalid.statusCode, range).toBe(416)
      expect(invalid.headers['content-range']).toBe('bytes */10')
      expect(invalid.headers['accept-ranges']).toBe('bytes')
    }

    const carolRange = await app.inject({
      method: 'GET',
      url: clip.url,
      headers: { cookie: carol.cookie, range: 'bytes=0-3' },
    })
    expect(carolRange.statusCode).toBe(404)

    const anonymous = await app.inject({
      method: 'GET',
      url: clip.url,
      headers: { range: 'bytes=0-3' },
    })
    expect(anonymous.statusCode).toBe(401)
  })

  it('sirve MIME seguros inline y deja como descarga lo no soportado o demasiado grande', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const cases: Array<{
      name: string
      mime: string
      content: string
      status: number
      contentType: string
      disposition: 'inline' | 'attachment'
    }> = [
      {
        name: 'foto.png',
        mime: 'image/png',
        content: 'png-bytes',
        status: 200,
        contentType: 'image/png',
        disposition: 'inline',
      },
      {
        name: 'informe.pdf',
        mime: 'application/pdf',
        content: '%PDF-1.4 vista',
        status: 200,
        contentType: 'application/pdf',
        disposition: 'inline',
      },
      {
        name: 'nota.md',
        mime: 'text/markdown',
        content: '# Hola',
        status: 200,
        contentType: 'text/plain; charset=utf-8',
        disposition: 'inline',
      },
      {
        name: 'datos.csv',
        mime: 'text/csv',
        content: 'a,b\n1,2',
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        disposition: 'inline',
      },
      {
        name: 'video.mp4',
        mime: 'video/mp4',
        content: 'mp4-bytes',
        status: 200,
        contentType: 'video/mp4',
        disposition: 'inline',
      },
      {
        name: 'pagina.html',
        mime: 'text/html',
        content: '<script>alert(1)</script>',
        status: 200,
        contentType: 'application/octet-stream',
        disposition: 'attachment',
      },
      {
        name: 'icono.svg',
        mime: 'image/svg+xml',
        content: '<svg onload="alert(1)"></svg>',
        status: 200,
        contentType: 'application/octet-stream',
        disposition: 'attachment',
      },
    ]
    for (const item of cases) {
      const attachment = await upload(alice, item.name, item.mime, item.content)
      const response = await app.inject({
        method: 'GET',
        url: attachment.url,
        headers: { cookie: alice.cookie },
      })
      expect(response.statusCode, item.name).toBe(item.status)
      expect(response.headers['content-type'], item.name).toBe(item.contentType)
      expect(response.headers['content-disposition'], item.name).toContain(item.disposition)
      expect(response.headers['x-content-type-options'], item.name).toBe('nosniff')
      expect(response.headers['x-frame-options'], item.name).toBe('SAMEORIGIN')
      expect(response.headers['accept-ranges'], item.name).toBe('bytes')
      expect(response.body, item.name).toBe(item.content)
    }

    const bigText = 'x'.repeat(300 * 1024)
    const large = await upload(alice, 'grande.txt', 'text/plain', bigText)
    const largeResponse = await app.inject({
      method: 'GET',
      url: large.url,
      headers: { cookie: alice.cookie },
    })
    expect(largeResponse.statusCode).toBe(200)
    expect(largeResponse.headers['content-type']).toBe('application/octet-stream')
    expect(largeResponse.headers['content-disposition']).toContain('attachment')
    expect(largeResponse.headers['content-length']).toBe(String(300 * 1024))
  })
})

class WsClient {
  private readonly socket: WebSocket
  private readonly queue: ServerRealtimeEvent[] = []
  private readonly waiters: Array<{
    predicate: (event: ServerRealtimeEvent) => boolean
    resolve: (event: ServerRealtimeEvent) => void
    reject: (error: Error) => void
    timer: NodeJS.Timeout
  }> = []
  readonly closed: Promise<{ code: number }>

  constructor(url: string, cookie?: string) {
    this.socket = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : undefined)
    this.socket.on('message', (raw) =>
      this.handle(JSON.parse(raw.toString()) as ServerRealtimeEvent),
    )
    this.closed = new Promise((resolve) => {
      this.socket.on('close', (code) => resolve({ code }))
    })
  }

  private handle(event: ServerRealtimeEvent): void {
    const index = this.waiters.findIndex((waiter) => waiter.predicate(event))
    if (index >= 0) {
      const [waiter] = this.waiters.splice(index, 1)
      if (waiter) {
        clearTimeout(waiter.timer)
        waiter.resolve(event)
      }
      return
    }
    this.queue.push(event)
  }

  waitFor<T extends ServerRealtimeEvent['type']>(
    type: T,
    predicate: (event: Extract<ServerRealtimeEvent, { type: T }>) => boolean = () => true,
    timeoutMs = 3000,
  ): Promise<Extract<ServerRealtimeEvent, { type: T }>> {
    const matches = (
      event: ServerRealtimeEvent,
    ): event is Extract<ServerRealtimeEvent, { type: T }> =>
      event.type === type && predicate(event as Extract<ServerRealtimeEvent, { type: T }>)
    const queuedIndex = this.queue.findIndex(matches)
    if (queuedIndex >= 0) {
      const [event] = this.queue.splice(queuedIndex, 1)
      return Promise.resolve(event as Extract<ServerRealtimeEvent, { type: T }>)
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.timer === timer)
        if (index >= 0) this.waiters.splice(index, 1)
        reject(new Error(`Tiempo agotado esperando el evento ${type}.`))
      }, timeoutMs)
      this.waiters.push({
        predicate: matches,
        resolve: (event) => resolve(event as Extract<ServerRealtimeEvent, { type: T }>),
        reject,
        timer,
      })
    })
  }

  send(event: unknown): void {
    this.socket.send(JSON.stringify(event))
  }

  close(): void {
    this.socket.close()
  }
}

describe('tiempo real', () => {
  it('entrega mensajes, reacciones, presencia y escritura por WebSocket', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const general = generalOf(await bootstrap(alice))

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`

    const unauthorized = new WsClient(wsUrl)
    const unauthorizedClose = await unauthorized.closed
    expect(unauthorizedClose.code).toBe(4401)

    const aliceWs = new WsClient(wsUrl, alice.cookie)
    const hello = await aliceWs.waitFor('hello')
    expect(hello.onlineUserIds).toContain(alice.user.id)

    const bobWs = new WsClient(wsUrl, bob.cookie)
    const bobHello = await bobWs.waitFor('hello')
    expect(bobHello.onlineUserIds).toContain(bob.user.id)
    const presence = await aliceWs.waitFor('presence.changed')
    expect(presence).toMatchObject({ userId: bob.user.id, online: true })

    const message = await sendMessage(alice, general.id, { content: 'Mensaje en directo' })
    const incoming = await bobWs.waitFor('message.created')
    expect(incoming.message.id).toBe(message.id)
    expect(incoming.message.content).toBe('Mensaje en directo')

    bobWs.send({ type: 'typing', channelId: general.id })
    const typing = await aliceWs.waitFor('typing.started')
    expect(typing).toMatchObject({ channelId: general.id, userId: bob.user.id })

    const reaction = await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/reactions`,
      headers: { cookie: bob.cookie },
      payload: { emoji: '🎉' },
    })
    expect(reaction.statusCode).toBe(200)
    const reactionEvent = await aliceWs.waitFor('message.reactions')
    expect(reactionEvent.messageId).toBe(message.id)
    expect(reactionEvent.reactions[0]).toMatchObject({ emoji: '🎉', count: 1 })

    bobWs.close()
    const offline = await aliceWs.waitFor(
      'presence.changed',
      (event) => event.userId === bob.user.id && !event.online,
    )
    expect(offline.online).toBe(false)

    aliceWs.close()
  })

  it('emite eventos al fijar un mensaje', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const general = generalOf(await bootstrap(alice))
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`

    const bobWs = new WsClient(wsUrl, bob.cookie)
    await bobWs.waitFor('hello')

    const message = await sendMessage(alice, general.id, { content: 'Mensaje para fijar' })
    await bobWs.waitFor('message.created')

    const pin = await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/pin`,
      headers: { cookie: alice.cookie },
      payload: { pinned: true },
    })
    expect(pin.statusCode).toBe(200)
    const pinnedEvent = await bobWs.waitFor('message.pinned')
    expect(pinnedEvent).toMatchObject({
      messageId: message.id,
      channelId: general.id,
      pinned: true,
      pinnedCount: 1,
    })
    bobWs.close()
  })
})

describe('fijados, guardados y actividad', () => {
  it('fija mensajes en el canal y los guarda por persona respetando permisos', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const carol = await register('Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(alice))
    const message = await sendMessage(alice, general.id, {
      content: 'Decisión: publicamos el viernes',
    })

    const pin = await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/pin`,
      headers: { cookie: bob.cookie },
      payload: { pinned: true },
    })
    expect(pin.statusCode, pin.body).toBe(200)
    expect(pin.json()).toEqual({ pinned: true, pinnedCount: 1 })

    const bobBoot = await bootstrap(bob)
    expect(generalOf(bobBoot).pinnedCount).toBe(1)
    const persisted = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/messages`,
      headers: { cookie: alice.cookie },
    })
    const listed = persisted.json() as ChannelMessagesResponse
    expect(listed.messages[0]?.pinned).toBe(true)
    expect(listed.messages[0]?.saved).toBe(false)

    const pinnedList = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/pinned`,
      headers: { cookie: alice.cookie },
    })
    expect(pinnedList.statusCode).toBe(200)
    expect((pinnedList.json() as PinnedMessagesResponse).messages.map((item) => item.id)).toEqual([
      message.id,
    ])

    // Aislamiento: alguien de otro espacio no puede ver ni tocar el canal.
    const outsiderPin = await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/pin`,
      headers: { cookie: carol.cookie },
      payload: { pinned: true },
    })
    expect(outsiderPin.statusCode).toBe(404)
    const outsiderPinned = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/pinned`,
      headers: { cookie: carol.cookie },
    })
    expect(outsiderPinned.statusCode).toBe(404)
    const outsiderSaved = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/saved`,
      headers: { cookie: carol.cookie },
    })
    expect(outsiderSaved.statusCode).toBe(404)

    // Guardados: personales y persistentes.
    const save = await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/save`,
      headers: { cookie: alice.cookie },
      payload: { saved: true },
    })
    expect(save.statusCode).toBe(200)
    expect(save.json()).toEqual({ saved: true, tag: '', note: '' })
    const aliceSaved = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/saved`,
      headers: { cookie: alice.cookie },
    })
    const savedBody = aliceSaved.json() as SavedMessagesResponse
    expect(savedBody.items).toHaveLength(1)
    expect(savedBody.items[0]?.message.id).toBe(message.id)
    expect(savedBody.items[0]?.message.saved).toBe(true)
    expect(savedBody.items[0]?.channel.id).toBe(general.id)
    const bobSaved = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${bob.workspaceId}/saved`,
      headers: { cookie: bob.cookie },
    })
    expect((bobSaved.json() as SavedMessagesResponse).items).toHaveLength(0)

    // Quitar fijado y guardado.
    const unpin = await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/pin`,
      headers: { cookie: alice.cookie },
      payload: {},
    })
    expect(unpin.json()).toEqual({ pinned: false, pinnedCount: 0 })
    const unsave = await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/save`,
      headers: { cookie: alice.cookie },
      payload: { saved: false },
    })
    expect(unsave.json()).toEqual({ saved: false, tag: '', note: '' })
    const emptyPinned = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/pinned`,
      headers: { cookie: alice.cookie },
    })
    expect((emptyPinned.json() as PinnedMessagesResponse).messages).toHaveLength(0)

    // Un mensaje fijado que se elimina desaparece de la lista.
    await app.inject({
      method: 'POST',
      url: `/api/messages/${message.id}/pin`,
      headers: { cookie: alice.cookie },
      payload: { pinned: true },
    })
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/messages/${message.id}`,
      headers: { cookie: alice.cookie },
    })
    expect(removed.statusCode).toBe(200)
    const afterDelete = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/pinned`,
      headers: { cookie: alice.cookie },
    })
    expect((afterDelete.json() as PinnedMessagesResponse).messages).toHaveLength(0)
  })

  it('reúne menciones, hilos y no leídos en la bandeja de actividad', async () => {
    const alice = await register('Alice', 'alice@example.com')
    const bob = await register(
      'Bob',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const carol = await register('Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(alice))

    const root = await sendMessage(alice, general.id, { content: 'Abro hilo sobre el diseño' })
    const reply = await sendMessage(bob, general.id, {
      content: 'Yo me apunto al hilo',
      parentId: root.id,
    })
    await sendMessage(alice, general.id, { content: 'Hola @Bob, ¿puedes revisar las cifras?' })

    const aliceActivity = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/activity`,
      headers: { cookie: alice.cookie },
    })
    expect(aliceActivity.statusCode).toBe(200)
    const aliceBody = aliceActivity.json() as ActivityResponse
    expect(
      aliceBody.items.some(
        (item) =>
          item.kind === 'thread' && item.parent?.id === root.id && item.message.id === reply.id,
      ),
    ).toBe(true)
    expect(aliceBody.counts.threads).toBeGreaterThanOrEqual(1)

    const bobActivity = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${bob.workspaceId}/activity`,
      headers: { cookie: bob.cookie },
    })
    expect(bobActivity.statusCode).toBe(200)
    const bobBody = bobActivity.json() as ActivityResponse
    const mention = bobBody.items.find((item) => item.kind === 'mention')
    expect(mention?.message.content).toContain('@Bob')
    expect(mention?.channel.id).toBe(general.id)
    expect(bobBody.counts.mentions).toBe(1)
    expect(bobBody.counts.unread).toBeGreaterThanOrEqual(1)
    expect(bobBody.items.some((item) => item.kind === 'unread')).toBe(true)

    // Bob marca el canal como leído: desaparecen los no leídos y la mención queda leída.
    const listed = await app.inject({
      method: 'GET',
      url: `/api/channels/${general.id}/messages`,
      headers: { cookie: bob.cookie },
    })
    const maxSeq = Math.max(
      ...(listed.json() as ChannelMessagesResponse).messages.map((item) => item.seq),
    )
    const read = await app.inject({
      method: 'POST',
      url: `/api/channels/${general.id}/read`,
      headers: { cookie: bob.cookie },
      payload: { seq: maxSeq },
    })
    expect(read.statusCode).toBe(200)
    const afterRead = (
      await app.inject({
        method: 'GET',
        url: `/api/workspaces/${bob.workspaceId}/activity`,
        headers: { cookie: bob.cookie },
      })
    ).json() as ActivityResponse
    expect(afterRead.counts.unread).toBe(0)
    expect(afterRead.items.find((item) => item.kind === 'mention')?.read).toBe(true)

    const outsider = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/activity`,
      headers: { cookie: carol.cookie },
    })
    expect(outsider.statusCode).toBe(404)
  })
})
