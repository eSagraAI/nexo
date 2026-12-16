import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  AcpAgent,
  AcpPeer,
  type AgentTurnContext,
  type PermissionOption,
  type StopReason,
} from '@nexo/acp'
import type {
  AgentApproval,
  AgentCredentialsResponse,
  AgentSummary,
  Attachment,
  AuthResponse,
  BootstrapResponse,
  ChannelSummary,
  ForumAuditEntry,
  ForumPostPermission,
  ForumTopicDetailResponse,
  ForumTopicsResponse,
  MeResponse,
  Message,
  ServerRealtimeEvent,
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-forums-test-'))
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: ':memory:',
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    logger: false,
    agents: {
      agentCwd: tempDir,
      connectWaitMs: 300,
      cancelGraceMs: 220,
      typingIntervalMs: 120,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    },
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
  if (typeof raw !== 'string' || !raw) throw new Error('Sin cookie de sesión.')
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
  if (!workspace) throw new Error('Sin espacio.')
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

async function channelRequest(
  client: Client,
  name: string,
  options: {
    kind?: 'public' | 'private'
    channelType?: 'chat' | 'forum'
    postPermission?: ForumPostPermission
  } = {},
): Promise<{ statusCode: number; channel: ChannelSummary | null; error?: string }> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${client.workspaceId}/channels`,
    headers: { cookie: client.cookie },
    payload: {
      name,
      kind: options.kind ?? 'public',
      channelType: options.channelType ?? 'forum',
      postPermission: options.postPermission,
    },
  })
  return {
    statusCode: response.statusCode,
    channel: response.statusCode === 201 ? (response.json() as ChannelSummary) : null,
    error: response.statusCode === 201 ? undefined : (response.json() as { error: string }).error,
  }
}

async function createForum(
  client: Client,
  name: string,
  options: { kind?: 'public' | 'private'; postPermission?: ForumPostPermission } = {},
): Promise<ChannelSummary> {
  const result = await channelRequest(client, name, { ...options, channelType: 'forum' })
  expect(result.statusCode, result.error).toBe(201)
  if (!result.channel) throw new Error('No se creó el foro.')
  return result.channel
}

async function joinChannel(client: Client, channelId: string): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/channels/${channelId}/join`,
    headers: { cookie: client.cookie },
  })
  expect(response.statusCode, response.body).toBe(200)
}

async function createTopic(
  client: Client,
  channelId: string,
  input: { title: string; content?: string; tags?: string[]; fileIds?: string[] },
): Promise<{ statusCode: number; detail: ForumTopicDetailResponse | null; error?: string }> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/channels/${channelId}/forum/topics`,
    headers: { cookie: client.cookie },
    payload: input,
  })
  if (response.statusCode !== 201) {
    return {
      statusCode: response.statusCode,
      detail: null,
      error: (response.json() as { error?: string }).error,
    }
  }
  return { statusCode: 201, detail: response.json() as ForumTopicDetailResponse }
}

async function newTopic(
  client: Client,
  channelId: string,
  input: { title: string; content?: string; tags?: string[]; fileIds?: string[] },
): Promise<ForumTopicDetailResponse> {
  const result = await createTopic(client, channelId, input)
  expect(result.statusCode, result.error).toBe(201)
  if (!result.detail) throw new Error('No se creó el tema.')
  return result.detail
}

async function sendReply(
  client: Client,
  channelId: string,
  parentId: string,
  payload: { content?: string; fileIds?: string[]; quoteMessageId?: string },
): Promise<{ statusCode: number; message: Message | null; error?: string }> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/channels/${channelId}/messages`,
    headers: { cookie: client.cookie },
    payload: { ...payload, parentId },
  })
  if (response.statusCode !== 201) {
    return {
      statusCode: response.statusCode,
      message: null,
      error: (response.json() as { error?: string }).error,
    }
  }
  return { statusCode: 201, message: response.json() as Message }
}

async function reply(
  client: Client,
  channelId: string,
  parentId: string,
  payload: { content?: string; fileIds?: string[]; quoteMessageId?: string },
): Promise<Message> {
  const result = await sendReply(client, channelId, parentId, payload)
  expect(result.statusCode, result.error).toBe(201)
  if (!result.message) throw new Error('No se creó la respuesta.')
  return result.message
}

async function listTopics(
  client: Client,
  channelId: string,
  query = '',
): Promise<ForumTopicsResponse> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/channels/${channelId}/forum/topics${query}`,
    headers: { cookie: client.cookie },
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as ForumTopicsResponse
}

async function getTopic(
  client: Client,
  topicId: string,
): Promise<{ statusCode: number; detail: ForumTopicDetailResponse | null }> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/forum/topics/${topicId}`,
    headers: { cookie: client.cookie },
  })
  return {
    statusCode: response.statusCode,
    detail: response.statusCode === 200 ? (response.json() as ForumTopicDetailResponse) : null,
  }
}

async function audit(client: Client, channelId: string): Promise<ForumAuditEntry[]> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/channels/${channelId}/forum/audit`,
    headers: { cookie: client.cookie },
  })
  expect(response.statusCode, response.body).toBe(200)
  return (response.json() as { entries: ForumAuditEntry[] }).entries
}

async function uploadText(client: Client, name: string, content: string): Promise<Attachment> {
  const boundary = '----nexoForumBoundary'
  const body = [
    `--${boundary}`,
    `Content-Disposition: form-data; name="file"; filename="${name}"`,
    'Content-Type: text/plain',
    '',
    content,
    `--${boundary}--`,
    '',
  ].join('\r\n')
  const response = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${client.workspaceId}/files`,
    headers: {
      cookie: client.cookie,
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: body,
  })
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as Attachment
}

describe('foros: canales, listado, filtros, orden y búsqueda', () => {
  it('crea canales de tipo foro y lista temas con filtros, orden y búsqueda', async () => {
    const alice = await register('Alice Fuentes', 'alice@example.com')
    const bob = await register(
      'Bob Molina',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const chat = await channelRequest(alice, 'cafeteria', { channelType: 'chat' })
    expect(chat.statusCode, chat.error).toBe(201)
    expect(chat.channel).toMatchObject({ channelType: 'chat', postPermission: 'everyone' })

    const forum = await createForum(alice, 'dudas')
    expect(forum).toMatchObject({
      kind: 'public',
      channelType: 'forum',
      postPermission: 'everyone',
    })

    const bootBob = await bootstrap(bob)
    expect(bootBob.discover.some((channel) => channel.id === forum.id)).toBe(true)
    expect(bootBob.channels.some((channel) => channel.id === forum.id)).toBe(false)
    await joinChannel(bob, forum.id)
    const bootAfterJoin = await bootstrap(bob)
    expect(bootAfterJoin.channels.find((channel) => channel.id === forum.id)?.channelType).toBe(
      'forum',
    )

    // En un foro no se publican mensajes sueltos, y el foro no acepta temas en canales de chat.
    const loose = await app.inject({
      method: 'POST',
      url: `/api/channels/${forum.id}/messages`,
      headers: { cookie: alice.cookie },
      payload: { content: 'Mensaje suelto' },
    })
    expect(loose.statusCode).toBe(400)
    const wrongChannel = await createTopic(alice, chat.channel?.id ?? '', {
      title: 'No va aquí',
      content: 'Texto',
    })
    expect(wrongChannel.statusCode).toBe(400)

    const topic1 = await newTopic(alice, forum.id, {
      title: '¿Cómo configuro el proxy?',
      content: 'Necesito ayuda con la configuración del proxy.',
      tags: ['ayuda', 'red'],
    })
    await sleep(5)
    const topic2 = await newTopic(alice, forum.id, {
      title: 'Ideas para la portada',
      content: 'Colores y tipografías para la portada.',
      tags: ['diseño'],
    })
    await sleep(5)
    const topic3 = await newTopic(bob, forum.id, {
      title: 'Error al exportar PDF',
      content: 'Al exportar un PDF grande falla.',
      tags: ['ayuda'],
    })
    expect(topic1.topic).toMatchObject({
      title: '¿Cómo configuro el proxy?',
      state: 'open',
      tags: ['ayuda', 'red'],
      author: { id: alice.user.id, name: 'Alice Fuentes' },
      replyCount: 0,
      subscription: 'subscribed',
    })
    expect(topic1.topic.excerpt).toContain('configuración del proxy')

    await sleep(5)
    const firstReply = await reply(alice, forum.id, topic1.post.id, {
      content: 'Respuesta útil sobre el proxy',
    })
    expect(firstReply.parentId).toBe(topic1.post.id)

    const byActivity = await listTopics(bob, forum.id)
    expect(byActivity.total).toBe(3)
    expect(byActivity.topics.map((topic) => topic.id)).toEqual([
      topic1.topic.id,
      topic3.topic.id,
      topic2.topic.id,
    ])
    expect(byActivity.topics[0]).toMatchObject({ replyCount: 1, state: 'open' })
    expect(byActivity.tags).toEqual(expect.arrayContaining(['ayuda', 'red', 'diseño']))

    const byNewest = await listTopics(bob, forum.id, '?sort=newest')
    expect(byNewest.topics.map((topic) => topic.id)).toEqual([
      topic3.topic.id,
      topic2.topic.id,
      topic1.topic.id,
    ])

    const byTag = await listTopics(bob, forum.id, `?tag=${encodeURIComponent('ayuda')}`)
    expect(byTag.topics.map((topic) => topic.id).sort()).toEqual(
      [topic1.topic.id, topic3.topic.id].sort(),
    )

    const byState = await listTopics(bob, forum.id, '?state=open')
    expect(byState.total).toBe(3)
    const noneClosed = await listTopics(bob, forum.id, '?state=closed')
    expect(noneClosed.topics).toHaveLength(0)

    const byAuthor = await listTopics(bob, forum.id, `?authorId=${bob.user.id}`)
    expect(byAuthor.topics.map((topic) => topic.id)).toEqual([topic3.topic.id])

    const byTitle = await listTopics(bob, forum.id, '?q=proxy')
    expect(byTitle.topics.map((topic) => topic.id)).toEqual([topic1.topic.id])
    const byReply = await listTopics(bob, forum.id, `?q=${encodeURIComponent('Respuesta útil')}`)
    expect(byReply.topics.map((topic) => topic.id)).toEqual([topic1.topic.id])
    const byTagSearch = await listTopics(bob, forum.id, '?q=diseño')
    expect(byTagSearch.topics.map((topic) => topic.id)).toEqual([topic2.topic.id])
    const noMatches = await listTopics(bob, forum.id, '?q=inexistente-xyz')
    expect(noMatches.topics).toHaveLength(0)

    // Validaciones de creación.
    const emptyTitle = await createTopic(alice, forum.id, { title: '   ', content: 'Algo' })
    expect(emptyTitle.statusCode).toBe(400)
    const tooManyTags = await createTopic(alice, forum.id, {
      title: 'Muchas etiquetas',
      content: 'Texto',
      tags: ['a', 'b', 'c', 'd', 'e', 'f'],
    })
    expect(tooManyTags.statusCode).toBe(400)
    const longTag = await createTopic(alice, forum.id, {
      title: 'Etiqueta larga',
      content: 'Texto',
      tags: ['x'.repeat(25)],
    })
    expect(longTag.statusCode).toBe(400)
    const emptyBody = await createTopic(alice, forum.id, { title: 'Sin cuerpo' })
    expect(emptyBody.statusCode).toBe(400)

    // Foro privado: no aparece en explorar, no permite unirse por cuenta propia y aisla el acceso.
    const privado = await createForum(alice, 'privado', { kind: 'private' })
    const bootBobPrivate = await bootstrap(bob)
    expect(bootBobPrivate.discover.some((channel) => channel.id === privado.id)).toBe(false)
    const selfJoin = await app.inject({
      method: 'POST',
      url: `/api/channels/${privado.id}/join`,
      headers: { cookie: bob.cookie },
    })
    expect(selfJoin.statusCode).toBe(403)
    const forbiddenList = await app.inject({
      method: 'GET',
      url: `/api/channels/${privado.id}/forum/topics`,
      headers: { cookie: bob.cookie },
    })
    expect(forbiddenList.statusCode).toBe(404)
    const privTopic = await newTopic(alice, privado.id, { title: 'Secreto', content: 'Solo Alice' })
    const forbiddenTopic = await getTopic(bob, privTopic.topic.id)
    expect(forbiddenTopic.statusCode).toBe(404)
  })
})

describe('foros: dentro de un tema', () => {
  it('permite respuestas, citas, reacciones, edición, adjuntos, solución, fijado y suscripción', async () => {
    const alice = await register('Alice Fuentes', 'alice@example.com')
    const bob = await register(
      'Bob Molina',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const forum = await createForum(alice, 'ayuda')
    await joinChannel(bob, forum.id)

    const created = await newTopic(alice, forum.id, {
      title: '¿Cómo respaldo la base?',
      content: 'Quiero hacer copias de seguridad seguras.',
      tags: ['copias', 'ayuda'],
    })
    const topicId = created.topic.id
    const rootId = created.post.id
    expect(created.permissions).toEqual({
      canPost: true,
      canModerate: true,
      canAnswer: true,
      canDelete: true,
    })

    const attachment = await uploadText(bob, 'notas.txt', 'contenido de la respuesta')
    const bobReply = await reply(bob, forum.id, rootId, {
      content: 'Primera respuesta de Bob',
      fileIds: [attachment.id],
    })
    expect(bobReply.attachments.map((file) => file.name)).toEqual(['notas.txt'])

    const aliceReply = await reply(alice, forum.id, rootId, {
      content: 'Cito a Bob',
      quoteMessageId: bobReply.id,
    })

    const other = await newTopic(alice, forum.id, {
      title: 'Otro tema',
      content: 'Contenido de otro tema',
    })
    const foreignReply = await reply(alice, forum.id, other.post.id, {
      content: 'Respuesta de otro tema',
    })
    const badQuote = await sendReply(alice, forum.id, rootId, {
      content: 'Cita inválida',
      quoteMessageId: foreignReply.id,
    })
    expect(badQuote.statusCode).toBe(400)
    const rootQuote = await sendReply(alice, forum.id, rootId, {
      content: 'Cita a la pregunta',
      quoteMessageId: rootId,
    })
    expect(rootQuote.statusCode).toBe(400)

    let detail = (await getTopic(bob, topicId)).detail
    expect(detail).not.toBeNull()
    if (!detail) throw new Error('Sin detalle.')
    expect(detail.replies).toHaveLength(2)
    expect(detail.replies[0]?.message.id).toBe(bobReply.id)
    expect(detail.replies[0]?.message.attachments[0]?.name).toBe('notas.txt')
    expect(detail.replies[1]).toMatchObject({
      accepted: false,
      pinned: false,
      quote: {
        messageId: bobReply.id,
        authorName: 'Bob Molina',
        content: 'Primera respuesta de Bob',
      },
    })
    expect(detail.topic.replyCount).toBe(2)
    // Bob participa en el tema: queda suscrito automáticamente.
    expect(detail.topic.subscription).toBe('subscribed')

    // Reacciones y edición con las funciones del chat.
    const reaction = await app.inject({
      method: 'POST',
      url: `/api/messages/${bobReply.id}/reactions`,
      headers: { cookie: alice.cookie },
      payload: { emoji: '👍' },
    })
    expect(reaction.statusCode, reaction.body).toBe(200)
    const edit = await app.inject({
      method: 'PATCH',
      url: `/api/messages/${bobReply.id}`,
      headers: { cookie: bob.cookie },
      payload: { content: 'Respuesta editada de Bob' },
    })
    expect(edit.statusCode, edit.body).toBe(200)
    const foreignEdit = await app.inject({
      method: 'PATCH',
      url: `/api/messages/${bobReply.id}`,
      headers: { cookie: alice.cookie },
      payload: { content: 'No debería' },
    })
    expect(foreignEdit.statusCode).toBe(403)
    detail = (await getTopic(alice, topicId)).detail
    expect(detail?.replies[0]?.message).toMatchObject({
      content: 'Respuesta editada de Bob',
      reactions: [{ emoji: '👍', count: 1, reacted: true }],
    })
    expect(detail?.replies[0]?.message.editedAt).not.toBeNull()
    expect(aliceReply.id).toBeTruthy()

    // Suscripción y silencio.
    const mute = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/subscription`,
      headers: { cookie: bob.cookie },
      payload: { mode: 'muted' },
    })
    expect(mute.statusCode, mute.body).toBe(200)
    expect((mute.json() as ForumTopicDetailResponse).topic.subscription).toBe('muted')
    const subscribe = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/subscription`,
      headers: { cookie: bob.cookie },
      payload: { mode: 'subscribed' },
    })
    expect((subscribe.json() as ForumTopicDetailResponse).topic.subscription).toBe('subscribed')
    const invalidMode = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/subscription`,
      headers: { cookie: bob.cookie },
      payload: { mode: 'otro' },
    })
    expect(invalidMode.statusCode).toBe(400)

    // Marcar solución: solo autor o moderador; resuelve el tema.
    expect((await getTopic(bob, topicId)).detail?.permissions).toMatchObject({
      canModerate: false,
      canAnswer: false,
      canDelete: false,
    })
    const bobAccept = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${bobReply.id}/accept`,
      headers: { cookie: bob.cookie },
    })
    expect(bobAccept.statusCode).toBe(403)
    const accept = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${bobReply.id}/accept`,
      headers: { cookie: alice.cookie },
      payload: { accepted: true },
    })
    expect(accept.statusCode, accept.body).toBe(200)
    const accepted = accept.json() as ForumTopicDetailResponse
    expect(accepted.topic).toMatchObject({
      state: 'resolved',
      acceptedReplyId: bobReply.id,
    })
    expect(accepted.replies[0]?.accepted).toBe(true)
    // Un tema resuelto sigue admitiendo respuestas.
    const afterSolution = await reply(bob, forum.id, rootId, { content: 'Gracias por marcarlo' })
    expect(afterSolution.id).toBeTruthy()
    const unaccept = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${bobReply.id}/accept`,
      headers: { cookie: alice.cookie },
      payload: { accepted: false },
    })
    expect((unaccept.json() as ForumTopicDetailResponse).topic).toMatchObject({
      state: 'open',
      acceptedReplyId: null,
    })

    // Fijar respuesta: solo autor o moderador, y solo una fijada a la vez.
    const bobPin = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${bobReply.id}/pin`,
      headers: { cookie: bob.cookie },
    })
    expect(bobPin.statusCode).toBe(403)
    const pin = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${bobReply.id}/pin`,
      headers: { cookie: alice.cookie },
    })
    expect(pin.statusCode, pin.body).toBe(200)
    expect((pin.json() as ForumTopicDetailResponse).topic.pinnedReplyId).toBe(bobReply.id)
    const pinAlice = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${aliceReply.id}/pin`,
      headers: { cookie: alice.cookie },
    })
    const pinnedDetail = pinAlice.json() as ForumTopicDetailResponse
    expect(pinnedDetail.topic.pinnedReplyId).toBe(aliceReply.id)
    expect(pinnedDetail.replies.find((item) => item.message.id === bobReply.id)?.pinned).toBe(false)
    expect(pinnedDetail.replies.find((item) => item.message.id === aliceReply.id)?.pinned).toBe(
      true,
    )
    const unpin = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${aliceReply.id}/pin`,
      headers: { cookie: alice.cookie },
      payload: { pinned: false },
    })
    expect((unpin.json() as ForumTopicDetailResponse).topic.pinnedReplyId).toBeNull()

    // Cerrar y reabrir: bloquea respuestas, no la lectura.
    const bobClose = await app.inject({
      method: 'PATCH',
      url: `/api/forum/topics/${topicId}/state`,
      headers: { cookie: bob.cookie },
      payload: { state: 'closed' },
    })
    expect(bobClose.statusCode).toBe(403)
    const close = await app.inject({
      method: 'PATCH',
      url: `/api/forum/topics/${topicId}/state`,
      headers: { cookie: alice.cookie },
      payload: { state: 'closed' },
    })
    expect(close.statusCode, close.body).toBe(200)
    expect((close.json() as ForumTopicDetailResponse).topic.state).toBe('closed')
    const closedReply = await sendReply(bob, forum.id, rootId, { content: 'No debería entrar' })
    expect(closedReply.statusCode).toBe(403)
    expect((await getTopic(bob, topicId)).statusCode).toBe(200)
    const reopen = await app.inject({
      method: 'PATCH',
      url: `/api/forum/topics/${topicId}/state`,
      headers: { cookie: alice.cookie },
      payload: { state: 'open' },
    })
    expect((reopen.json() as ForumTopicDetailResponse).topic.state).toBe('open')
    const reopenedReply = await sendReply(bob, forum.id, rootId, {
      content: 'Ya se puede responder',
    })
    expect(reopenedReply.statusCode).toBe(201)

    // Editar título y etiquetas del tema.
    const bobEditTopic = await app.inject({
      method: 'PATCH',
      url: `/api/forum/topics/${topicId}`,
      headers: { cookie: bob.cookie },
      payload: { title: 'Secuestrado' },
    })
    expect(bobEditTopic.statusCode).toBe(403)
    const editTopic = await app.inject({
      method: 'PATCH',
      url: `/api/forum/topics/${topicId}`,
      headers: { cookie: alice.cookie },
      payload: { title: '¿Cómo respaldo la base de datos?', tags: ['copias', 'seguridad'] },
    })
    expect(editTopic.statusCode, editTopic.body).toBe(200)
    expect((editTopic.json() as ForumTopicDetailResponse).topic).toMatchObject({
      title: '¿Cómo respaldo la base de datos?',
      tags: ['copias', 'seguridad'],
    })

    // Eliminar la respuesta aceptada retira la solución automáticamente.
    await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topicId}/replies/${bobReply.id}/accept`,
      headers: { cookie: alice.cookie },
      payload: { accepted: true },
    })
    const deleteReply = await app.inject({
      method: 'DELETE',
      url: `/api/messages/${bobReply.id}`,
      headers: { cookie: bob.cookie },
    })
    expect(deleteReply.statusCode, deleteReply.body).toBe(200)
    detail = (await getTopic(alice, topicId)).detail
    expect(detail?.topic).toMatchObject({ state: 'open', acceptedReplyId: null })
    expect(detail?.replies.some((item) => item.message.id === bobReply.id)).toBe(false)

    // Auditoría de las acciones del tema.
    const entries = await audit(alice, forum.id)
    const types = entries.map((entry) => entry.type)
    expect(types).toEqual(
      expect.arrayContaining([
        'channel.created',
        'topic.created',
        'topic.subscription',
        'topic.accepted',
        'topic.pinned_reply',
        'topic.state',
        'topic.updated',
      ]),
    )
    expect(entries.some((entry) => entry.summary.includes('Solución retirada'))).toBe(true)
    expect(entries.find((entry) => entry.type === 'topic.created')?.actorName).toBe('Alice Fuentes')
  })
})

describe('foros: permisos, administración, mover, borrar y auditoría', () => {
  it('restringe la publicación, mueve temas entre foros y borra con auditoría', async () => {
    const alice = await register('Alice Fuentes', 'alice@example.com')
    const bob = await register(
      'Bob Molina',
      'bob@example.com',
      (await bootstrap(alice)).workspace.inviteCode,
    )
    const soporte = await createForum(alice, 'soporte')
    const destino = await createForum(alice, 'destino')
    await joinChannel(bob, soporte.id)
    await joinChannel(bob, destino.id)

    const bobPrivate = await channelRequest(bob, 'de-bob', {
      kind: 'private',
      channelType: 'forum',
    })
    expect(bobPrivate.statusCode).toBe(201)
    const bobForumId = bobPrivate.channel?.id ?? ''
    // Alice no pertenece al foro privado de Bob.
    const notMember = await createTopic(alice, bobForumId, { title: 'Intrusión', content: 'No' })
    expect(notMember.statusCode).toBe(404)

    const topic = await newTopic(alice, soporte.id, {
      title: 'No arranca el servidor',
      content: 'Muestra un error al iniciar.',
      tags: ['servidor'],
    })
    const bobReply = await reply(bob, soporte.id, topic.post.id, { content: 'Revisa el puerto' })

    // Solo moderadores pueden publicar: el resto queda en solo lectura.
    const restrict = await app.inject({
      method: 'PATCH',
      url: `/api/channels/${soporte.id}/forum`,
      headers: { cookie: alice.cookie },
      payload: { postPermission: 'moderators' },
    })
    expect(restrict.statusCode, restrict.body).toBe(200)
    expect((restrict.json() as ChannelSummary).postPermission).toBe('moderators')
    const bobRestrict = await app.inject({
      method: 'PATCH',
      url: `/api/channels/${soporte.id}/forum`,
      headers: { cookie: bob.cookie },
      payload: { postPermission: 'everyone' },
    })
    expect(bobRestrict.statusCode).toBe(403)
    const boot = await bootstrap(alice)
    expect(boot.channels.find((channel) => channel.id === soporte.id)?.postPermission).toBe(
      'moderators',
    )
    const bobTopicDenied = await createTopic(bob, soporte.id, {
      title: 'No puedo publicar',
      content: 'Texto',
    })
    expect(bobTopicDenied.statusCode).toBe(403)
    const bobReplyDenied = await sendReply(bob, soporte.id, topic.post.id, {
      content: 'Tampoco puedo responder',
    })
    expect(bobReplyDenied.statusCode).toBe(403)
    const bobCanRead = await getTopic(bob, topic.topic.id)
    expect(bobCanRead.statusCode).toBe(200)
    expect(bobCanRead.detail?.permissions).toMatchObject({ canPost: false, canModerate: false })
    const aliceTopicAllowed = await newTopic(alice, soporte.id, {
      title: 'Aviso de mantenimiento',
      content: 'El viernes hay parada programada.',
    })
    const aliceReplyAllowed = await reply(alice, soporte.id, aliceTopicAllowed.post.id, {
      content: 'Confirmado',
    })
    expect(aliceReplyAllowed.id).toBeTruthy()
    const reopenPosting = await app.inject({
      method: 'PATCH',
      url: `/api/channels/${soporte.id}/forum`,
      headers: { cookie: alice.cookie },
      payload: { postPermission: 'everyone' },
    })
    expect((reopenPosting.json() as ChannelSummary).postPermission).toBe('everyone')
    const bobCanPostAgain = await sendReply(bob, soporte.id, topic.post.id, {
      content: 'Ya puedo responder',
    })
    expect(bobCanPostAgain.statusCode).toBe(201)

    // Mover tema: solo moderadores del foro origen y con acceso al destino.
    const bobMove = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topic.topic.id}/move`,
      headers: { cookie: bob.cookie },
      payload: { channelId: destino.id },
    })
    expect(bobMove.statusCode).toBe(403)
    const moveToForeign = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topic.topic.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { channelId: bobForumId },
    })
    expect(moveToForeign.statusCode).toBe(404)
    const moveToSame = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topic.topic.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { channelId: soporte.id },
    })
    expect(moveToSame.statusCode).toBe(400)
    const move = await app.inject({
      method: 'POST',
      url: `/api/forum/topics/${topic.topic.id}/move`,
      headers: { cookie: alice.cookie },
      payload: { channelId: destino.id },
    })
    expect(move.statusCode, move.body).toBe(200)
    const moved = move.json() as ForumTopicDetailResponse
    expect(moved.topic.channelId).toBe(destino.id)
    expect(moved.replies.map((item) => item.message.content)).toEqual(
      expect.arrayContaining(['Revisa el puerto', 'Ya puedo responder']),
    )
    expect(moved.replies.find((item) => item.message.id === bobReply.id)).toBeTruthy()
    const sourceList = await listTopics(alice, soporte.id)
    expect(sourceList.topics.some((item) => item.id === topic.topic.id)).toBe(false)
    const destList = await listTopics(bob, destino.id)
    const listed = destList.topics.find((item) => item.id === topic.topic.id)
    expect(listed).toMatchObject({ replyCount: 2, channelId: destino.id })
    // Bob sigue viendo el tema movido porque es miembro del foro destino.
    expect((await getTopic(bob, topic.topic.id)).statusCode).toBe(200)
    const movedReply = await sendReply(alice, destino.id, topic.post.id, {
      content: 'Respuesta en el foro destino',
    })
    expect(movedReply.statusCode, movedReply.error).toBe(201)
    // En el foro origen ya no se puede responder al tema movido.
    const replyInSource = await sendReply(alice, soporte.id, topic.post.id, { content: 'Tarde' })
    expect(replyInSource.statusCode).toBe(400)

    // Borrar temas: autor o moderador; confirmación en la interfaz, API directa.
    const bobDeleteForeign = await app.inject({
      method: 'DELETE',
      url: `/api/forum/topics/${aliceTopicAllowed.topic.id}`,
      headers: { cookie: bob.cookie },
    })
    expect(bobDeleteForeign.statusCode).toBe(403)
    const bobOwnTopic = await newTopic(bob, soporte.id, {
      title: 'Tema de Bob',
      content: 'Lo borro yo mismo',
    })
    const bobDeleteOwn = await app.inject({
      method: 'DELETE',
      url: `/api/forum/topics/${bobOwnTopic.topic.id}`,
      headers: { cookie: bob.cookie },
    })
    expect(bobDeleteOwn.statusCode).toBe(200)
    expect((await getTopic(bob, bobOwnTopic.topic.id)).statusCode).toBe(404)
    const deleteForeign = await app.inject({
      method: 'DELETE',
      url: `/api/forum/topics/${aliceTopicAllowed.topic.id}`,
      headers: { cookie: alice.cookie },
    })
    expect(deleteForeign.statusCode).toBe(200)
    expect((await getTopic(alice, aliceTopicAllowed.topic.id)).statusCode).toBe(404)
    // Borrar el mensaje raíz desde la ruta de mensajes también elimina el tema.
    const viaMessage = await newTopic(bob, soporte.id, {
      title: 'Borrado por raíz',
      content: 'Se borra con el mensaje inicial',
    })
    const deleteRoot = await app.inject({
      method: 'DELETE',
      url: `/api/messages/${viaMessage.post.id}`,
      headers: { cookie: bob.cookie },
    })
    expect(deleteRoot.statusCode).toBe(200)
    expect((await getTopic(alice, viaMessage.topic.id)).statusCode).toBe(404)

    // Auditoría por foro, visible solo para miembros del canal.
    const sourceAudit = await audit(bob, soporte.id)
    expect(sourceAudit.map((entry) => entry.type)).toEqual(
      expect.arrayContaining([
        'channel.created',
        'channel.post_permission',
        'topic.created',
        'topic.moved',
        'topic.deleted',
      ]),
    )
    expect(sourceAudit.some((entry) => entry.summary.includes('movido a #destino'))).toBe(true)
    const destAudit = await audit(bob, destino.id)
    expect(destAudit.some((entry) => entry.summary.includes('recibido desde #soporte'))).toBe(true)
    const movedEntry = sourceAudit.find((entry) => entry.type === 'topic.moved')
    expect(movedEntry?.data).toMatchObject({
      direction: 'out',
      fromChannelId: soporte.id,
      toChannelId: destino.id,
    })
    expect(movedEntry?.actorName).toBe('Alice Fuentes')
    const carol = await register('Carol Ruiz', 'carol@example.com')
    const forbiddenAudit = await app.inject({
      method: 'GET',
      url: `/api/channels/${soporte.id}/forum/audit`,
      headers: { cookie: carol.cookie },
    })
    expect(forbiddenAudit.statusCode).toBe(404)
  })
})

describe('foros: agentes como miembros', () => {
  it('responde con streaming y aprobaciones cuando lo mencionan en un tema', async () => {
    const alice = await register('Alice Fuentes', 'alice@example.com')
    const invite = (await bootstrap(alice)).workspace.inviteCode
    const bob = await register('Bob Molina', 'bob@example.com', invite)
    const forum = await createForum(alice, 'agentes')
    await joinChannel(bob, forum.id)

    const agentResponse = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/agents`,
      headers: { cookie: alice.cookie },
      payload: {
        name: 'Demo',
        title: 'Agente de apoyo',
        description: 'Ayuda en el foro.',
        channelIds: [forum.id],
      },
    })
    expect(agentResponse.statusCode, agentResponse.body).toBe(201)
    const created = agentResponse.json() as AgentCredentialsResponse

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsBaseUrl = address.replace('http', 'ws')
    const prompts: string[] = []
    const permissionOptions: PermissionOption[] = [
      { optionId: 'permitir', name: 'Permitir una vez', kind: 'allow_once' },
      { optionId: 'rechazar', name: 'Rechazar', kind: 'reject_once' },
    ]
    const connectFakeAgent = (
      token: string,
      onPrompt: (context: AgentTurnContext, text: string) => Promise<StopReason | void>,
    ) => {
      const socket = new WebSocket(`${wsBaseUrl}/acp`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      socket.on('open', () => {
        const peer = new AcpPeer({
          send: (raw) => {
            if (socket.readyState === WebSocket.OPEN) socket.send(raw)
          },
        })
        socket.on('message', (raw) => peer.receive(raw.toString()))
        socket.on('close', () => peer.close('Conexión cerrada por el servidor'))
        new AcpAgent(peer, {
          agentInfo: { name: 'fake-acp', version: '0.2.0' },
          onPrompt: (context, blocks) => {
            const text = AcpAgent.textOf(blocks)
            prompts.push(text)
            return onPrompt(context, text)
          },
        })
      })
      return { close: () => socket.close(1000) }
    }

    const fake = connectFakeAgent(created.token, async (context, text) => {
      if (text.includes('abre un tema')) {
        context.sessionUpdate({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'Tema ' },
        })
        context.sessionUpdate({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'atendido' },
        })
        return 'end_turn'
      }
      context.sessionUpdate({
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Hola' },
      })
      context.sessionUpdate({
        sessionUpdate: 'tool_call',
        toolCallId: 'foro-1',
        title: 'Consultar documentación',
        kind: 'read',
        status: 'pending',
        rawInput: { tema: 'proxy' },
      })
      const decision = await context.requestPermission({
        toolCall: {
          toolCallId: 'foro-1',
          title: 'Consultar documentación',
          kind: 'read',
          status: 'pending',
          rawInput: { tema: 'proxy' },
        },
        options: permissionOptions,
      })
      const allowed =
        decision.outcome.outcome === 'selected' && decision.outcome.optionId === 'permitir'
      context.sessionUpdate({
        sessionUpdate: 'tool_call_update',
        toolCallId: 'foro-1',
        status: allowed ? 'completed' : 'failed',
      })
      context.sessionUpdate({
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: ' desde el foro' },
      })
      return 'end_turn'
    })

    const agentsResponse = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${alice.workspaceId}/agents`,
      headers: { cookie: alice.cookie },
    })
    const agents = (agentsResponse.json() as { agents: AgentSummary[] }).agents
    const waitStarted = Date.now()
    while (!agents.some((item) => item.id === created.agent.id && item.online)) {
      if (Date.now() - waitStarted > 4000) throw new Error('El agente no se conectó a tiempo.')
      await sleep(20)
      const next = await app.inject({
        method: 'GET',
        url: `/api/workspaces/${alice.workspaceId}/agents`,
        headers: { cookie: alice.cookie },
      })
      const nextAgents = (next.json() as { agents: AgentSummary[] }).agents
      if (nextAgents.some((item) => item.id === created.agent.id && item.online)) break
    }

    const events: ServerRealtimeEvent[] = []
    const waiters: Array<{
      predicate: (event: ServerRealtimeEvent) => boolean
      resolve: (event: ServerRealtimeEvent) => void
    }> = []
    const ws = new WebSocket(`${wsBaseUrl}/ws`, { headers: { Cookie: alice.cookie } })
    ws.on('message', (raw) => {
      const event = JSON.parse(raw.toString()) as ServerRealtimeEvent
      const index = waiters.findIndex((waiter) => waiter.predicate(event))
      if (index >= 0) {
        const [waiter] = waiters.splice(index, 1)
        waiter?.resolve(event)
      } else {
        events.push(event)
      }
    })
    const waitFor = <T extends ServerRealtimeEvent['type']>(
      type: T,
      predicate: (event: Extract<ServerRealtimeEvent, { type: T }>) => boolean = () => true,
      timeoutMs = 4000,
    ): Promise<Extract<ServerRealtimeEvent, { type: T }>> => {
      const matches = (event: ServerRealtimeEvent) =>
        event.type === type && predicate(event as Extract<ServerRealtimeEvent, { type: T }>)
      const existing = events.find(matches)
      if (existing) {
        events.splice(events.indexOf(existing), 1)
        return Promise.resolve(existing as Extract<ServerRealtimeEvent, { type: T }>)
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Tiempo agotado esperando ${type}`)),
          timeoutMs,
        )
        waiters.push({
          predicate: matches,
          resolve: (event) => {
            clearTimeout(timer)
            resolve(event as Extract<ServerRealtimeEvent, { type: T }>)
          },
        })
      })
    }
    await waitFor('hello')

    const topic = await newTopic(alice, forum.id, {
      title: 'Duda del proxy',
      content: '¿Alguien sabe del proxy?',
    })
    // Sin mención, el agente no se activa.
    await sleep(120)
    expect(prompts).toHaveLength(0)
    expect((await getTopic(alice, topic.topic.id)).detail?.replies).toHaveLength(0)

    // Mención en una respuesta: turno dentro del tema, con streaming y aprobación.
    const bobReply = await reply(bob, forum.id, topic.post.id, {
      content: '@Demo necesito ayuda con el proxy',
    })
    const approvalEvent = await waitFor(
      'agent.approval',
      (event) => event.approval.channelId === forum.id && event.approval.status === 'pending',
    )
    const approval = approvalEvent.approval as AgentApproval
    expect(approval).toMatchObject({
      channelId: forum.id,
      agentId: created.agent.id,
      title: 'Consultar documentación',
      kind: 'read',
      status: 'pending',
    })
    const waiting = await waitFor(
      'agent.turn',
      (event) =>
        event.turn.id === approval.turnId &&
        event.turn.status === 'waiting_approval' &&
        event.turn.parentId === topic.post.id,
    )
    expect(waiting.turn.parentId).toBe(topic.post.id)
    const delta = await waitFor(
      'agent.turn.delta',
      (event) =>
        event.agentId === created.agent.id &&
        event.channelId === forum.id &&
        event.parentId === topic.post.id &&
        event.delta === 'Hola',
    )
    expect(delta.parentId).toBe(topic.post.id)
    // Mientras espera aprobación no hay respuesta final persistida.
    expect((await getTopic(alice, topic.topic.id)).detail?.replies).toHaveLength(1)

    const decide = await app.inject({
      method: 'POST',
      url: `/api/approvals/${approval.id}/decide`,
      headers: { cookie: alice.cookie },
      payload: { optionId: 'permitir' },
    })
    expect(decide.statusCode, decide.body).toBe(200)
    await waitFor('agent.turn.finished', (event) => event.turnId === approval.turnId)
    const agentMessage = await waitFor(
      'message.created',
      (event) =>
        event.message.author.id === created.agent.id &&
        event.message.channelId === forum.id &&
        event.message.parentId === topic.post.id &&
        event.message.content === 'Hola desde el foro',
    )
    expect(agentMessage.message.parentId).toBe(topic.post.id)
    expect(agentMessage.message.author.isAgent).toBe(true)

    const detail = (await getTopic(bob, topic.topic.id)).detail
    expect(detail?.replies.map((item) => item.message.id)).toEqual(
      expect.arrayContaining([bobReply.id, agentMessage.message.id]),
    )
    expect(detail?.topic.replyCount).toBe(2)
    const agentReply = detail?.replies.find((item) => item.message.id === agentMessage.message.id)
    expect(agentReply?.message).toMatchObject({
      content: 'Hola desde el foro',
      author: { id: created.agent.id, isAgent: true },
    })
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('Foro #agentes')
    expect(prompts[0]).toContain('Duda del proxy')
    expect(prompts[0]).toContain('¿Alguien sabe del proxy?')
    expect(prompts[0]).toContain('@Demo necesito ayuda con el proxy')

    // Mención en el mensaje inicial de un tema nuevo: el agente responde dentro del tema.
    await sleep(20)
    const mentionedTopic = await newTopic(alice, forum.id, {
      title: 'Tema con mención inicial',
      content: '@Demo abre un tema sobre el proxy',
    })
    const initialAgentMessage = await waitFor(
      'message.created',
      (event) =>
        event.message.author.id === created.agent.id &&
        event.message.channelId === forum.id &&
        event.message.parentId === mentionedTopic.post.id &&
        event.message.content === 'Tema atendido',
    )
    expect(initialAgentMessage.message.parentId).toBe(mentionedTopic.post.id)
    const mentionedDetail = (await getTopic(alice, mentionedTopic.topic.id)).detail
    expect(mentionedDetail?.replies.map((item) => item.message.content)).toEqual(['Tema atendido'])
    expect(mentionedDetail?.topic.replyCount).toBe(1)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('Tema con mención inicial')
    expect(prompts[1]).toContain('@Demo abre un tema sobre el proxy')

    // Un mensaje suelto en el foro sigue estando prohibido para el agente y para personas.
    const forbidden = await app.inject({
      method: 'POST',
      url: `/api/channels/${forum.id}/messages`,
      headers: { cookie: alice.cookie },
      payload: { content: 'Sin tema' },
    })
    expect(forbidden.statusCode).toBe(400)

    ws.close()
    fake.close()
  })
})
