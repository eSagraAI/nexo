import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  ForumTopicDetailResponse,
  ListDetail,
  Message,
  Note,
  NoteVersion,
  NoteVersionSummary,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { api, bootstrap, type Client, generalOf, register, sleep, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-notes-test-'))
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

async function createNote(client: Client, scopeType: 'channel' | 'topic', scopeId: string) {
  const response = await api(app, client, 'POST', '/api/notes', { scopeType, scopeId })
  expect([200, 201], response.body).toContain(response.statusCode)
  return (response.json() as { note: Note }).note
}

describe('notas colaborativas', () => {
  it('crea notas por canal, tema y DM, valida el documento y guarda historial restaurable', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const carol = await register(app, 'Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(app, alice))

    const created = await api(app, alice, 'POST', '/api/notes', {
      scopeType: 'channel',
      scopeId: general.id,
    })
    expect(created.statusCode, created.body).toBe(201)
    const note = (created.json() as { note: Note }).note
    expect(note.title).toBe('Notas de #general')
    expect(note.document.blocks).toHaveLength(1)
    expect(note.version).toBe(1)

    const again = await api(app, alice, 'POST', '/api/notes', {
      scopeType: 'channel',
      scopeId: general.id,
    })
    expect(again.statusCode).toBe(200)
    expect((again.json() as { note: Note }).note.id).toBe(note.id)

    const fetched = await api(app, bob, 'GET', `/api/notes/${note.id}`)
    expect(fetched.statusCode).toBe(200)
    expect((fetched.json() as Note).id).toBe(note.id)

    const forbidden = await api(app, carol, 'GET', `/api/notes/${note.id}`)
    expect(forbidden.statusCode).toBe(404)

    const blockId = note.document.blocks[0]?.id ?? ''
    const updated = await api(app, alice, 'PATCH', `/api/notes/${note.id}`, {
      title: 'Acuerdos de la semana',
      document: {
        blocks: [
          { id: blockId, type: 'heading1', text: 'Acuerdos' },
          { id: 'todo-1', type: 'todo', text: 'Preparar demo', checked: true },
          { id: 'code-1', type: 'code', text: 'pnpm check' },
          {
            id: 'table-1',
            type: 'table',
            text: '',
            rows: [
              ['Tema', 'Responsable'],
              ['Demo', 'Bob'],
            ],
          },
          { id: 'img-1', type: 'image', text: 'Captura', url: '/api/files/abc/content' },
        ],
      },
    })
    expect(updated.statusCode, updated.body).toBe(200)
    const updatedNote = updated.json() as Note
    expect(updatedNote.version).toBe(2)
    expect(updatedNote.title).toBe('Acuerdos de la semana')
    expect(updatedNote.document.blocks).toHaveLength(5)
    expect(updatedNote.document.blocks[1]?.checked).toBe(true)

    const empty = await api(app, alice, 'PATCH', `/api/notes/${note.id}`, {
      document: { blocks: [] },
    })
    expect(empty.statusCode).toBe(400)

    const badUrl = await api(app, alice, 'PATCH', `/api/notes/${note.id}`, {
      document: { blocks: [{ id: 'x', type: 'image', text: '', url: 'javascript:alert(1)' }] },
    })
    expect(badUrl.statusCode).toBe(400)

    const versionsResponse = await api(app, alice, 'GET', `/api/notes/${note.id}/versions`)
    expect(versionsResponse.statusCode).toBe(200)
    const versions = (versionsResponse.json() as { versions: NoteVersionSummary[] }).versions
    expect(versions.map((version) => version.version)).toEqual([2, 1])

    const firstVersion = await api(app, alice, 'GET', `/api/notes/${note.id}/versions/1`)
    expect(firstVersion.statusCode).toBe(200)
    expect((firstVersion.json() as NoteVersion).document.blocks).toHaveLength(1)

    const restored = await api(app, alice, 'POST', `/api/notes/${note.id}/restore`, { version: 1 })
    expect(restored.statusCode, restored.body).toBe(200)
    const restoredNote = restored.json() as Note
    expect(restoredNote.version).toBe(3)
    expect(restoredNote.title).toBe('Notas de #general')
    expect(restoredNote.document.blocks).toHaveLength(1)

    const afterRestore = await api(app, alice, 'GET', `/api/notes/${note.id}/versions`)
    expect(
      (afterRestore.json() as { versions: NoteVersionSummary[] }).versions.map((v) => v.version),
    ).toEqual([3, 2, 1])

    // Nota de un tema de foro.
    const forumResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      {
        name: 'dudas',
        kind: 'public',
        channelType: 'forum',
      },
    )
    expect(forumResponse.statusCode, forumResponse.body).toBe(201)
    const forum = forumResponse.json() as { id: string }
    const topicResponse = await api(app, alice, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: '¿Cómo restauro una nota?',
      content: 'Quiero volver a una versión anterior.',
    })
    expect(topicResponse.statusCode, topicResponse.body).toBe(201)
    const topic = (topicResponse.json() as ForumTopicDetailResponse).topic
    const topicNote = await createNote(alice, 'topic', topic.id)
    expect(topicNote.title).toContain('¿Cómo restauro una nota?')
    expect(topicNote.channelId).toBe(forum.id)
    expect(topicNote.scopeType).toBe('topic')

    // Nota de un DM.
    const dmResponse = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/dms`, {
      userId: bob.user.id,
    })
    expect([200, 201], dmResponse.body).toContain(dmResponse.statusCode)
    const dm = dmResponse.json() as { channelId: string }
    const dmNote = await createNote(alice, 'channel', dm.channelId)
    expect(dmNote.title).toBe('Notas con Bob')
    const bobDmNote = await api(app, bob, 'GET', `/api/notes/${dmNote.id}`)
    expect(bobDmNote.statusCode).toBe(200)

    // Nota de un canal privado: Bob no es miembro.
    const privateResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      { name: 'secreto', kind: 'private', channelType: 'chat' },
    )
    expect(privateResponse.statusCode, privateResponse.body).toBe(201)
    const privateChannel = privateResponse.json() as { id: string }
    const privateNote = await createNote(alice, 'channel', privateChannel.id)
    const denied = await api(app, bob, 'GET', `/api/notes/${privateNote.id}`)
    expect(denied.statusCode).toBe(404)
    const deniedCreate = await api(app, bob, 'POST', '/api/notes', {
      scopeType: 'channel',
      scopeId: privateChannel.id,
    })
    expect(deniedCreate.statusCode).toBe(404)
  })

  it('edita entre dos usuarios reales sin pisarse, comparte presencia y versiona', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const general = generalOf(await bootstrap(app, alice))
    const note = await createNote(alice, 'channel', general.id)
    const blockId = note.document.blocks[0]?.id ?? ''

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const aliceWs = new WsClient(wsUrl, alice.cookie)
    const bobWs = new WsClient(wsUrl, bob.cookie)
    await Promise.all([aliceWs.opened, bobWs.opened])

    aliceWs.send({ type: 'note.join', noteId: note.id })
    bobWs.send({ type: 'note.join', noteId: note.id })
    const aliceSync = await aliceWs.waitFor('note.sync', (event) => event.note.id === note.id)
    const bobSync = await bobWs.waitFor('note.sync', (event) => event.note.id === note.id)
    expect(aliceSync.note.document.blocks[0]?.id).toBe(blockId)
    expect(bobSync.note.document.blocks[0]?.id).toBe(blockId)

    const aliceSeesBob = await aliceWs.waitFor(
      'note.presence',
      (event) => event.presence.userId === bob.user.id && event.presence.active,
    )
    expect(aliceSeesBob.presence.name).toBe('Bob')
    const bobSeesAlice = await bobWs.waitFor(
      'note.presence',
      (event) => event.presence.userId === alice.user.id && event.presence.active,
    )
    expect(bobSeesAlice.presence.name).toBe('Alice')

    // Edición concurrente del mismo bloque: ambos cambios se conservan.
    aliceWs.send({
      type: 'note.op',
      noteId: note.id,
      op: { type: 'edit', blockId, baseText: '', text: 'Hola ' },
    })
    bobWs.send({
      type: 'note.op',
      noteId: note.id,
      op: { type: 'edit', blockId, baseText: '', text: 'mundo' },
    })
    const aliceOp = await aliceWs.waitFor(
      'note.op',
      (event) => event.noteId === note.id && event.userId === alice.user.id,
    )
    const bobOp = await bobWs.waitFor(
      'note.op',
      (event) => event.noteId === note.id && event.userId === bob.user.id,
    )
    expect(aliceOp.op.type).toBe('edit')
    expect(bobOp.op.type).toBe('edit')
    const canonicalTexts = [aliceOp.op, bobOp.op]
      .filter((op): op is Extract<typeof op, { type: 'edit' }> => op.type === 'edit')
      .map((op) => op.text)
    await sleep(60)
    const afterEdits = (await api(app, alice, 'GET', `/api/notes/${note.id}`)).json() as Note
    const mergedText = afterEdits.document.blocks[0]?.text ?? ''
    expect(mergedText).toContain('Hola ')
    expect(mergedText).toContain('mundo')
    expect(canonicalTexts).toContain(mergedText)

    // Inserción concurrente de bloques distintos: no se pierde ninguno.
    aliceWs.send({
      type: 'note.op',
      noteId: note.id,
      op: {
        type: 'insert',
        afterId: blockId,
        block: { id: 'b1', type: 'paragraph', text: 'Alice' },
      },
    })
    bobWs.send({
      type: 'note.op',
      noteId: note.id,
      op: { type: 'insert', afterId: blockId, block: { id: 'b2', type: 'paragraph', text: 'Bob' } },
    })
    await aliceWs.waitFor(
      'note.op',
      (event) =>
        event.noteId === note.id && event.op.type === 'insert' && event.op.block.id === 'b1',
    )
    await bobWs.waitFor(
      'note.op',
      (event) =>
        event.noteId === note.id && event.op.type === 'insert' && event.op.block.id === 'b2',
    )
    await sleep(60)
    const afterInserts = (await api(app, alice, 'GET', `/api/notes/${note.id}`)).json() as Note
    expect(afterInserts.document.blocks.map((block) => block.id).sort()).toEqual(
      [blockId, 'b1', 'b2'].sort(),
    )

    // Presencia y cursor.
    aliceWs.send({
      type: 'note.presence',
      noteId: note.id,
      cursor: { blockId, offset: 3 },
      editing: true,
    })
    const bobSeesCursor = await bobWs.waitFor(
      'note.presence',
      (event) => event.presence.userId === alice.user.id && event.presence.cursor?.offset === 3,
    )
    expect(bobSeesCursor.presence.editing).toBe(true)
    expect(bobSeesCursor.presence.cursor?.blockId).toBe(blockId)

    bobWs.send({
      type: 'note.presence',
      noteId: note.id,
      cursor: { blockId: 'b2', offset: 1 },
      editing: false,
    })
    const aliceSeesCursor = await aliceWs.waitFor(
      'note.presence',
      (event) => event.presence.userId === bob.user.id && event.presence.cursor?.blockId === 'b2',
    )
    expect(aliceSeesCursor.presence.editing).toBe(false)

    // Snapshot automático tras inactividad.
    const autoVersion = await aliceWs.waitFor(
      'note.version',
      (event) => event.noteId === note.id && event.version >= 2,
      3000,
    )
    expect(autoVersion.version).toBeGreaterThanOrEqual(2)
    const versions = (
      (await api(app, bob, 'GET', `/api/notes/${note.id}/versions`)).json() as {
        versions: NoteVersionSummary[]
      }
    ).versions
    expect(versions.length).toBeGreaterThanOrEqual(2)
    expect(versions[0]?.version).toBe(autoVersion.version)

    // Guardar versión manual y restaurar la primera.
    const forced = await api(app, alice, 'POST', `/api/notes/${note.id}/versions`)
    expect(forced.statusCode, forced.body).toBe(201)
    const forcedVersion = (forced.json() as { version: NoteVersionSummary }).version
    expect(forcedVersion.version).toBe(autoVersion.version + 1)
    await bobWs.waitFor('note.version', (event) => event.version === forcedVersion.version)

    const restore = await api(app, bob, 'POST', `/api/notes/${note.id}/restore`, { version: 1 })
    expect(restore.statusCode, restore.body).toBe(200)
    const restored = restore.json() as Note
    expect(restored.version).toBe(forcedVersion.version + 1)
    expect(restored.document.blocks).toHaveLength(1)
    expect(restored.document.blocks[0]?.text).toBe('')
    const replaced = await aliceWs.waitFor(
      'note.replaced',
      (event) => event.note.id === note.id && event.note.version === restored.version,
    )
    expect(replaced.note.document.blocks).toHaveLength(1)

    // Salir de la nota retira la presencia.
    bobWs.send({ type: 'note.leave', noteId: note.id })
    const left = await aliceWs.waitFor(
      'note.presence',
      (event) => event.presence.userId === bob.user.id && !event.presence.active,
    )
    expect(left.presence.active).toBe(false)

    aliceWs.close()
    bobWs.close()
  })

  it('muestra tarjetas de enlaces internos, inserta notas y listas en mensajes y respeta permisos', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const general = generalOf(await bootstrap(app, alice))
    const note = await createNote(alice, 'channel', general.id)

    const listResponse = await api(app, alice, 'POST', `/api/channels/${general.id}/lists`, {
      title: 'Plan de lanzamiento',
      template: 'tasks',
    })
    expect(listResponse.statusCode, listResponse.body).toBe(201)
    const list = listResponse.json() as ListDetail

    const forumResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      {
        name: 'anuncios',
        kind: 'public',
        channelType: 'forum',
      },
    )
    const forum = forumResponse.json() as { id: string }
    const topicResponse = await api(app, alice, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'Lanzamiento de octubre',
      content: 'Compartid dudas aquí.',
    })
    const topic = (topicResponse.json() as ForumTopicDetailResponse).topic

    const linksMessage = await api(app, alice, 'POST', `/api/channels/${general.id}/messages`, {
      content: `Mira /notes/${note.id}, /lists/${list.list.id} y /forum/topics/${topic.id}`,
    })
    expect(linksMessage.statusCode, linksMessage.body).toBe(201)
    const messageWithLinks = linksMessage.json() as Message
    expect(messageWithLinks.linkPreviews.map((preview) => preview.type).sort()).toEqual([
      'list',
      'note',
      'topic',
    ])
    const notePreview = messageWithLinks.linkPreviews.find((preview) => preview.type === 'note')
    expect(notePreview?.url).toBe(`/notes/${note.id}`)
    expect(notePreview?.title).toBe('Notas de #general')
    const topicPreview = messageWithLinks.linkPreviews.find((preview) => preview.type === 'topic')
    expect(topicPreview?.title).toBe('Lanzamiento de octubre')

    const embedNoteMessage = await api(app, alice, 'POST', `/api/channels/${general.id}/messages`, {
      content: 'Nota insertada',
      embed: { type: 'note', id: note.id },
    })
    expect(embedNoteMessage.statusCode, embedNoteMessage.body).toBe(201)
    const withNoteEmbed = embedNoteMessage.json() as Message
    expect(withNoteEmbed.embed?.type).toBe('note')
    if (withNoteEmbed.embed?.type === 'note') {
      expect(withNoteEmbed.embed.title).toBe('Notas de #general')
      expect(withNoteEmbed.embed.url).toBe(`/notes/${note.id}`)
    }

    const embedListMessage = await api(app, bob, 'POST', `/api/channels/${general.id}/messages`, {
      content: '',
      embed: { type: 'list', id: list.list.id },
    })
    expect(embedListMessage.statusCode, embedListMessage.body).toBe(201)
    const withListEmbed = embedListMessage.json() as Message
    expect(withListEmbed.embed?.type).toBe('list')
    if (withListEmbed.embed?.type === 'list') {
      expect(withListEmbed.embed.title).toBe('Plan de lanzamiento')
      expect(withListEmbed.embed.columns.length).toBe(5)
      expect(withListEmbed.embed.rowCount).toBe(1)
    }

    // Un enlace a una nota privada no genera tarjeta para quien no tiene acceso.
    const privateResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      { name: 'privado', kind: 'private', channelType: 'chat' },
    )
    const privateChannel = privateResponse.json() as { id: string }
    const privateNote = await createNote(alice, 'channel', privateChannel.id)
    const hiddenLink = await api(app, bob, 'POST', `/api/channels/${general.id}/messages`, {
      content: `No deberías ver /notes/${privateNote.id}`,
    })
    expect(hiddenLink.statusCode, hiddenLink.body).toBe(201)
    const hiddenMessage = hiddenLink.json() as Message
    expect(hiddenMessage.linkPreviews).toHaveLength(0)
    const forbiddenEmbed = await api(app, bob, 'POST', `/api/channels/${general.id}/messages`, {
      content: 'Intento',
      embed: { type: 'note', id: privateNote.id },
    })
    expect(forbiddenEmbed.statusCode).toBe(403)

    // Assets del compositor.
    const assets = await api(app, bob, 'GET', `/api/channels/${general.id}/assets`)
    expect(assets.statusCode).toBe(200)
    const assetsBody = assets.json() as {
      channelNote: { id: string } | null
      topicNote: null
      lists: Array<{ id: string }>
    }
    expect(assetsBody.channelNote?.id).toBe(note.id)
    expect(assetsBody.topicNote).toBeNull()
    expect(assetsBody.lists.map((item) => item.id)).toContain(list.list.id)
  })
})
