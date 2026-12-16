import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  ChannelMessagesResponse,
  ChannelSummary,
  ForumTopicDetailResponse,
  ListDetail,
  Message,
  MessageDetailResponse,
  Note,
  SavedMessagesResponse,
  SearchResponse,
  SearchResult,
  ThreadResponse,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { api, bootstrap, type Client, generalOf, register, sleep, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-search-test-'))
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

async function send(client: Client, channelId: string, payload: Record<string, unknown>) {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/messages`, payload)
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as Message
}

async function createChannel(
  client: Client,
  input: { name: string; kind?: 'public' | 'private'; channelType?: 'chat' | 'forum' },
): Promise<ChannelSummary> {
  const response = await api(
    app,
    client,
    'POST',
    `/api/workspaces/${client.workspaceId}/channels`,
    {
      kind: 'public',
      ...input,
    },
  )
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as ChannelSummary
}

async function joinChannel(client: Client, channelId: string): Promise<void> {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/join`)
  expect([200, 201], response.body).toContain(response.statusCode)
}

async function search(client: Client, params: Record<string, string>): Promise<SearchResponse> {
  const query = new URLSearchParams(params).toString()
  const response = await api(
    app,
    client,
    'GET',
    `/api/workspaces/${client.workspaceId}/search?${query}`,
  )
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as SearchResponse
}

function resultHasHighlight(result: SearchResult): boolean {
  return (
    result.titleParts.some((part) => part.match) || result.snippetParts.some((part) => part.match)
  )
}

describe('búsqueda global FTS5', () => {
  it('busca a la vez en mensajes, temas, notas, listas y personas con filtros y permisos', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const carol = await register(app, 'Carol', 'carol@example.com')
    const aliceBoot = await bootstrap(app, alice)
    const general = generalOf(aliceBoot)

    const proyecto = await createChannel(alice, { name: 'proyecto', kind: 'public' })
    const foro = await createChannel(alice, {
      name: 'foro',
      kind: 'public',
      channelType: 'forum',
    })
    const secreto = await createChannel(alice, { name: 'secreto', kind: 'private' })
    await joinChannel(bob, proyecto.id)
    await joinChannel(bob, foro.id)

    const profile = await api(app, bob, 'PATCH', '/api/me', {
      title: 'Explorador de la constelación',
    })
    expect(profile.statusCode, profile.body).toBe(200)

    const generalMessage = await send(alice, general.id, {
      content: 'La constelación de ideas brilló en la reunión del equipo.',
    })
    const bobMessage = await send(bob, general.id, {
      content: 'Constelación de tareas para la nueva demo.',
    })
    await send(bob, proyecto.id, { content: 'Constelación en el canal proyecto.' })
    const secretMessage = await send(alice, secreto.id, {
      content: 'Constelación secreta solo para Alice.',
    })

    const topicResponse = await api(app, alice, 'POST', `/api/channels/${foro.id}/forum/topics`, {
      title: 'Constelación en el foro',
      content: 'Debate sobre la constelación estelar y sus ideas.',
      tags: ['ideas', 'estrellas'],
    })
    expect(topicResponse.statusCode, topicResponse.body).toBe(201)
    const topicDetail = topicResponse.json() as ForumTopicDetailResponse
    expect(topicDetail.topic.title).toBe('Constelación en el foro')

    const noteResponse = await api(app, alice, 'POST', '/api/notes', {
      scopeType: 'channel',
      scopeId: general.id,
    })
    expect(noteResponse.statusCode, noteResponse.body).toBe(201)
    const note = (noteResponse.json() as { note: Note }).note
    const updateNote = await api(app, alice, 'PATCH', `/api/notes/${note.id}`, {
      title: 'Constelación de notas',
      document: {
        blocks: [
          { id: 'b1', type: 'paragraph', text: 'Apuntes sobre la constelación y el diseño.' },
          { id: 'b2', type: 'table', text: '', rows: [['Célula constelación', 'Revisar']] },
        ],
      },
    })
    expect(updateNote.statusCode, updateNote.body).toBe(200)

    const listResponse = await api(app, alice, 'POST', `/api/channels/${general.id}/lists`, {
      title: 'Constelación de tareas',
      description: 'Lista de la constelación',
      template: 'blank',
    })
    expect(listResponse.statusCode, listResponse.body).toBe(201)
    const list = listResponse.json() as ListDetail
    const listColumn = list.columns[0]
    if (!listColumn) throw new Error('La lista no tiene columnas.')
    const addRow = await api(app, alice, 'POST', `/api/lists/${list.list.id}/rows`, {
      cells: { [listColumn.id]: 'Revisar la constelación' },
    })
    expect(addRow.statusCode, addRow.body).toBe(201)

    const bobSearch = await search(bob, { q: 'constelacion' })
    expect(bobSearch.total).toBe(bobSearch.results.length)
    expect(Object.values(bobSearch.counts).reduce((sum, value) => sum + value, 0)).toBe(
      bobSearch.total,
    )
    expect(bobSearch.tookMs).toBeGreaterThanOrEqual(0)
    const types = new Set(bobSearch.results.map((result) => result.type))
    expect(types).toEqual(new Set(['message', 'topic', 'note', 'list', 'person']))
    expect(bobSearch.counts.message).toBe(3)
    expect(
      bobSearch.results.some((result) => result.type === 'person' && result.userId === bob.user.id),
    ).toBe(true)
    for (const result of bobSearch.results) {
      expect(resultHasHighlight(result), result.id).toBe(true)
      expect(result.titleParts.map((part) => part.text).join('')).toBe(result.title)
      expect(result.snippetParts.map((part) => part.text).join('')).toBe(result.snippet)
    }
    expect(
      bobSearch.results.some(
        (result) => result.type === 'message' && result.messageId === secretMessage.id,
      ),
    ).toBe(false)
    // Orden agrupado por tipo.
    const order = ['message', 'topic', 'note', 'list', 'person']
    const indexes = bobSearch.results.map((result) => order.indexOf(result.type))
    expect(indexes).toEqual([...indexes].sort((left, right) => left - right))

    // Acentos: la consulta sin tilde encuentra el texto con tilde y viceversa.
    const accented = await search(bob, { q: 'constelación' })
    expect(accented.total).toBe(bobSearch.total)

    const aliceSearch = await search(alice, { q: 'constelacion' })
    expect(
      aliceSearch.results.some(
        (result) => result.type === 'message' && result.messageId === secretMessage.id,
      ),
    ).toBe(true)

    // Aislamiento por espacio.
    const carolSearch = await api(
      app,
      carol,
      'GET',
      `/api/workspaces/${alice.workspaceId}/search?q=constelacion`,
    )
    expect(carolSearch.statusCode).toBe(404)

    // Filtros por tipo, canal, persona y fecha.
    const onlyMessages = await search(bob, { q: 'constelacion', type: 'message' })
    expect(onlyMessages.results.every((result) => result.type === 'message')).toBe(true)
    expect(onlyMessages.counts.message).toBe(3)
    const onlyNotes = await search(bob, { q: 'constelacion', type: 'note' })
    expect(onlyNotes.results).toHaveLength(1)
    const onlyTopics = await search(bob, { q: 'constelacion', type: 'topic' })
    expect(onlyTopics.results).toHaveLength(1)
    const onlyLists = await search(bob, { q: 'constelacion', type: 'list' })
    expect(onlyLists.results).toHaveLength(1)
    const onlyPeople = await search(bob, { q: 'constelacion', type: 'person' })
    expect(onlyPeople.results).toHaveLength(1)
    expect(onlyPeople.results[0]?.type === 'person' && onlyPeople.results[0].userId).toBe(
      bob.user.id,
    )

    const channelFilter = await search(bob, {
      q: 'constelacion',
      type: 'message',
      channelId: general.id,
    })
    expect(channelFilter.results).toHaveLength(2)
    expect(
      channelFilter.results.every(
        (result) => result.type === 'message' && result.channel.id === general.id,
      ),
    ).toBe(true)

    const authorFilter = await search(bob, { q: 'constelacion', authorId: bob.user.id })
    expect(authorFilter.results.length).toBeGreaterThan(0)
    expect(
      authorFilter.results.every(
        (result) =>
          (result.type !== 'person' && result.author?.id === bob.user.id) ||
          (result.type === 'person' && result.userId === bob.user.id),
      ),
    ).toBe(true)

    const peopleInChannel = await search(bob, {
      q: 'constelacion',
      type: 'person',
      channelId: proyecto.id,
    })
    expect(peopleInChannel.results).toHaveLength(1)

    const now = Date.now()
    const inRange = await search(bob, {
      q: 'constelacion',
      type: 'message',
      from: new Date(now - 60_000).toISOString(),
      to: new Date(now + 60_000).toISOString(),
    })
    expect(inRange.results).toHaveLength(3)
    const future = await search(bob, {
      q: 'constelacion',
      from: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
    })
    expect(future.total).toBe(0)
    const past = await search(bob, {
      q: 'constelacion',
      to: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    })
    expect(past.total).toBe(0)
    const combined = await search(bob, {
      q: 'constelacion',
      type: 'message',
      channelId: general.id,
      authorId: alice.user.id,
    })
    expect(combined.results.map((result) => result.type === 'message' && result.messageId)).toEqual(
      [generalMessage.id],
    )

    // Los índices se actualizan al editar y borrar; también en listas.
    const edited = await api(app, bob, 'PATCH', `/api/messages/${bobMessage.id}`, {
      content: 'Mensaje editado con palabra nueva zafiro.',
    })
    expect(edited.statusCode, edited.body).toBe(200)
    const oldWord = await search(bob, { q: 'constelacion', type: 'message' })
    expect(
      oldWord.results.some(
        (result) => result.type === 'message' && result.messageId === bobMessage.id,
      ),
    ).toBe(false)
    const newWord = await search(bob, { q: 'zafiro', type: 'message' })
    expect(
      newWord.results.some(
        (result) => result.type === 'message' && result.messageId === bobMessage.id,
      ),
    ).toBe(true)
    const renameList = await api(app, alice, 'PATCH', `/api/lists/${list.list.id}`, {
      title: 'Lista renombrada',
      description: 'Ahora habla de zafiros',
    })
    expect(renameList.statusCode, renameList.body).toBe(200)
    const listByNewWord = await search(alice, { q: 'zafiros', type: 'list' })
    expect(
      listByNewWord.results.some(
        (result) => result.type === 'list' && result.listId === list.list.id,
      ),
    ).toBe(true)
    await api(app, alice, 'DELETE', `/api/messages/${generalMessage.id}`)
    const afterDelete = await search(bob, { q: 'constelacion', type: 'message' })
    expect(
      afterDelete.results.some(
        (result) => result.type === 'message' && result.messageId === generalMessage.id,
      ),
    ).toBe(false)

    // Errores de validación.
    const invalidType = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/search?q=constelacion&type=inventado`,
    )
    expect(invalidType.statusCode).toBe(400)
    const invalidDate = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/search?q=constelacion&from=no-es-fecha`,
    )
    expect(invalidDate.statusCode).toBe(400)
    const invertedRange = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/search?q=constelacion&from=2026-12-20T00:00:00.000Z&to=2026-12-01T00:00:00.000Z`,
    )
    expect(invertedRange.statusCode).toBe(400)
    const shortQuery = await api(app, bob, 'GET', `/api/workspaces/${bob.workspaceId}/search?q=c`)
    expect(shortQuery.statusCode).toBe(400)
  })

  it('resuelve enlaces permanentes a mensajes y genera tarjetas con autor, canal y texto', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const carol = await register(app, 'Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(app, alice))

    const root = await send(alice, general.id, {
      content: 'Mensaje raíz que se puede enlazar con constelación.',
    })
    const reply = await send(bob, general.id, {
      content: 'Respuesta del hilo que también se enlaza.',
      parentId: root.id,
    })

    const detailResponse = await api(app, bob, 'GET', `/api/messages/${root.id}`)
    expect(detailResponse.statusCode, detailResponse.body).toBe(200)
    const detail = detailResponse.json() as MessageDetailResponse
    expect(detail.message.id).toBe(root.id)
    expect(detail.message.author.name).toBe('Alice')
    expect(detail.channel.id).toBe(general.id)
    expect(detail.message.linkPreviews).toEqual([])

    const replyDetailResponse = await api(app, bob, 'GET', `/api/messages/${reply.id}`)
    expect(replyDetailResponse.statusCode, replyDetailResponse.body).toBe(200)
    const replyDetail = replyDetailResponse.json() as MessageDetailResponse
    expect(replyDetail.message.parentId).toBe(root.id)
    const thread = await api(app, bob, 'GET', `/api/messages/${root.id}/thread`)
    expect(thread.statusCode).toBe(200)
    expect((thread.json() as ThreadResponse).replies.map((item) => item.id)).toEqual([reply.id])

    const outsider = await api(app, carol, 'GET', `/api/messages/${root.id}`)
    expect(outsider.statusCode).toBe(404)
    const missing = await api(app, bob, 'GET', '/api/messages/no-existe')
    expect(missing.statusCode).toBe(404)

    const withLink = await send(bob, general.id, {
      content: `Mira este mensaje: http://localhost:4000/m/${root.id} y también este otro http://localhost:4000/m/${reply.id}`,
    })
    expect(withLink.linkPreviews).toHaveLength(2)
    const preview = withLink.linkPreviews.find((item) => item.id === root.id)
    expect(preview).toMatchObject({
      type: 'message',
      id: root.id,
      title: 'Alice',
      subtitle: '#general',
      url: `/m/${root.id}`,
      excerpt: 'Mensaje raíz que se puede enlazar con constelación.',
    })
    const replyPreview = withLink.linkPreviews.find((item) => item.id === reply.id)
    expect(replyPreview?.subtitle).toBe('#general · en un hilo')

    const secreto = await createChannel(alice, { name: 'privado', kind: 'private' })
    const secretMessage = await send(alice, secreto.id, { content: 'Secreto enlazable.' })
    const leaked = await send(bob, general.id, {
      content: `Enlace privado: http://localhost:4000/m/${secretMessage.id}`,
    })
    expect(leaked.linkPreviews).toEqual([])

    const removed = await api(app, alice, 'DELETE', `/api/messages/${root.id}`)
    expect(removed.statusCode, removed.body).toBe(200)
    const deletedDetail = await api(app, bob, 'GET', `/api/messages/${root.id}`)
    expect(deletedDetail.statusCode).toBe(404)
    const afterDeleteLink = await send(bob, general.id, {
      content: `http://localhost:4000/m/${root.id}`,
    })
    expect(afterDeleteLink.linkPreviews).toEqual([])
  })

  it('guarda marcadores privados con etiqueta y nota, los busca y emite eventos', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const carol = await register(app, 'Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(app, alice))
    const first = await send(alice, general.id, {
      content: 'Decisión: publicamos el viernes con constelación.',
    })
    const second = await send(bob, general.id, { content: 'Idea para la demo.' })

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const aliceWs = new WsClient(`${address.replace('http', 'ws')}/ws`, alice.cookie)
    await aliceWs.waitFor('hello')

    const save = await api(app, alice, 'POST', `/api/messages/${first.id}/save`, {
      saved: true,
      tag: 'Decisiones',
      note: 'Revisar el viernes',
    })
    expect(save.statusCode, save.body).toBe(200)
    expect(save.json()).toEqual({ saved: true, tag: 'Decisiones', note: 'Revisar el viernes' })
    const event = await aliceWs.waitFor('message.saved')
    expect(event).toMatchObject({
      messageId: first.id,
      channelId: general.id,
      saved: true,
      tag: 'Decisiones',
      note: 'Revisar el viernes',
    })
    aliceWs.close()

    const savedMessage = await api(app, alice, 'GET', `/api/channels/${general.id}/messages`)
    const messages = (savedMessage.json() as ChannelMessagesResponse).messages
    expect(messages.find((message) => message.id === first.id)).toMatchObject({
      saved: true,
      savedTag: 'Decisiones',
      savedNote: 'Revisar el viernes',
    })

    const bobSave = await api(app, bob, 'POST', `/api/messages/${first.id}/save`, {
      saved: true,
      tag: 'Ideas de Bob',
      note: 'Para el equipo',
    })
    expect(bobSave.statusCode, bobSave.body).toBe(200)

    const aliceListResponse = await api(
      app,
      alice,
      'GET',
      `/api/workspaces/${alice.workspaceId}/saved`,
    )
    expect(aliceListResponse.statusCode).toBe(200)
    const aliceList = aliceListResponse.json() as SavedMessagesResponse
    expect(aliceList.items).toHaveLength(1)
    expect(aliceList.items[0]).toMatchObject({
      tag: 'Decisiones',
      note: 'Revisar el viernes',
      channel: { id: general.id },
    })
    expect(aliceList.tags).toEqual(['Decisiones'])
    expect(aliceList.items[0]?.message.id).toBe(first.id)
    expect(aliceList.items[0]?.savedAt).toBeTruthy()

    const filteredByText = await api(
      app,
      alice,
      'GET',
      `/api/workspaces/${alice.workspaceId}/saved?q=${encodeURIComponent('viernes')}`,
    )
    expect((filteredByText.json() as SavedMessagesResponse).items).toHaveLength(1)
    const filteredByAuthor = await api(
      app,
      alice,
      'GET',
      `/api/workspaces/${alice.workspaceId}/saved?q=Alice`,
    )
    expect((filteredByAuthor.json() as SavedMessagesResponse).items).toHaveLength(1)
    const wrongTag = await api(
      app,
      alice,
      'GET',
      `/api/workspaces/${alice.workspaceId}/saved?tag=Idea`,
    )
    expect((wrongTag.json() as SavedMessagesResponse).items).toHaveLength(0)

    const bobList = (
      await api(app, bob, 'GET', `/api/workspaces/${bob.workspaceId}/saved`)
    ).json() as SavedMessagesResponse
    expect(bobList.items).toHaveLength(1)
    expect(bobList.items[0]?.tag).toBe('Ideas de Bob')
    expect(bobList.items[0]?.savedAt).toBeTruthy()

    const carolList = await api(app, carol, 'GET', `/api/workspaces/${alice.workspaceId}/saved`)
    expect(carolList.statusCode).toBe(404)

    const privateChannel = await createChannel(alice, { name: 'privado', kind: 'private' })
    const secret = await send(alice, privateChannel.id, { content: 'Secreto guardado.' })
    const bobPrivateSave = await api(app, bob, 'POST', `/api/messages/${secret.id}/save`, {
      saved: true,
    })
    expect(bobPrivateSave.statusCode).toBe(404)

    const update = await api(app, alice, 'POST', `/api/messages/${first.id}/save`, {
      saved: true,
      tag: 'Prioridad',
      note: 'Nota actualizada',
    })
    expect(update.json()).toEqual({ saved: true, tag: 'Prioridad', note: 'Nota actualizada' })
    const updatedList = (
      await api(
        app,
        alice,
        'GET',
        `/api/workspaces/${alice.workspaceId}/saved?tag=${encodeURIComponent('Prioridad')}`,
      )
    ).json() as SavedMessagesResponse
    expect(updatedList.items[0]).toMatchObject({ tag: 'Prioridad', note: 'Nota actualizada' })
    expect(updatedList.tags).toEqual(['Prioridad'])

    const longTag = await api(app, alice, 'POST', `/api/messages/${first.id}/save`, {
      saved: true,
      tag: 'x'.repeat(41),
    })
    expect(longTag.statusCode).toBe(400)
    const longNote = await api(app, alice, 'POST', `/api/messages/${first.id}/save`, {
      saved: true,
      note: 'x'.repeat(201),
    })
    expect(longNote.statusCode).toBe(400)

    const unsave = await api(app, alice, 'POST', `/api/messages/${first.id}/save`, { saved: false })
    expect(unsave.json()).toEqual({ saved: false, tag: '', note: '' })
    const afterUnsave = (
      await api(app, alice, 'GET', `/api/workspaces/${alice.workspaceId}/saved`)
    ).json() as SavedMessagesResponse
    expect(afterUnsave.items).toHaveLength(0)
    // El guardado de Bob sigue intacto.
    const bobAfterUnsave = (
      await api(app, bob, 'GET', `/api/workspaces/${bob.workspaceId}/saved`)
    ).json() as SavedMessagesResponse
    expect(bobAfterUnsave.items).toHaveLength(1)

    // Al eliminar el mensaje desaparece de guardados.
    await api(app, bob, 'POST', `/api/messages/${second.id}/save`, {
      saved: true,
      tag: 'Temporal',
      note: 'Se borrará',
    })
    const deleteSecond = await api(app, bob, 'DELETE', `/api/messages/${second.id}`)
    expect(deleteSecond.statusCode, deleteSecond.body).toBe(200)
    const bobAfterDelete = (
      await api(app, bob, 'GET', `/api/workspaces/${bob.workspaceId}/saved`)
    ).json() as SavedMessagesResponse
    expect(bobAfterDelete.items.map((item) => item.message.id)).toEqual([first.id])
  })

  it('calcula el primer mensaje no leído y permite cargar mensajes alrededor', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const bob = await register(
      app,
      'Bob',
      'bob@example.com',
      (await bootstrap(app, alice)).workspace.inviteCode,
    )
    const general = generalOf(await bootstrap(app, alice))

    expect(generalOf(await bootstrap(app, bob)).firstUnreadSeq).toBeNull()
    const first = await send(alice, general.id, { content: 'Primero sin leer' })
    await send(alice, general.id, { content: 'Segundo sin leer' })
    await sleep(2)

    const bobBoot = await bootstrap(app, bob)
    const summary = generalOf(bobBoot)
    expect(summary.unreadCount).toBe(2)
    expect(summary.firstUnreadSeq).toBe(first.seq)

    const readFirst = await api(app, bob, 'POST', `/api/channels/${general.id}/read`, {
      seq: first.seq,
    })
    expect(readFirst.statusCode, readFirst.body).toBe(200)
    const bobMid = generalOf(await bootstrap(app, bob))
    expect(bobMid.unreadCount).toBe(1)
    expect(bobMid.firstUnreadSeq).toBeGreaterThan(first.seq)

    // Los mensajes propios no cuentan como no leídos y limpian la marca al leer.
    await send(bob, general.id, { content: 'Mensaje propio de Bob' })
    const bobOwn = generalOf(await bootstrap(app, bob))
    expect(bobOwn.unreadCount).toBe(0)
    expect(bobOwn.firstUnreadSeq).toBeNull()

    // Una respuesta no oculta el primer mensaje raíz no leído.
    await send(alice, general.id, { content: 'Respuesta en hilo de Alice', parentId: first.id })
    const nextRoot = await send(alice, general.id, { content: 'Raíz posterior de Alice' })
    const bobRoots = generalOf(await bootstrap(app, bob))
    expect(bobRoots.firstUnreadSeq).toBe(nextRoot.seq)

    // Cargar alrededor del primer no leído lo incluye.
    const around = await api(
      app,
      bob,
      'GET',
      `/api/channels/${general.id}/messages?limit=10&aroundSeq=${first.seq}`,
    )
    expect(around.statusCode, around.body).toBe(200)
    const aroundBody = around.json() as ChannelMessagesResponse
    expect(aroundBody.messages.some((message) => message.id === first.id)).toBe(true)
  })
})
