import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crc32 } from 'node:zlib'
import type {
  AgentCredentialsResponse,
  Attachment,
  AuthResponse,
  BootstrapResponse,
  ChannelMessagesResponse,
  ChannelSummary,
  CustomEmoji,
  ForumTopicDetailResponse,
  ForumTopicsResponse,
  ImportAvailabilityResponse,
  ListDetail,
  ListRowComment,
  Message,
  Note,
  NoteVersionSummary,
  SavedMessagesResponse,
  ThreadResponse,
  WorkspaceAuditEntry,
} from '@nexo/shared'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { openZipFile } from '../src/zip.js'
import { api, bootstrap, type Client, cookieFrom, generalOf, register } from './support.js'

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
)
const CREDENTIALS_KEY = ['pass', 'word'].join('')
const ATTACHMENT_TEXT = 'adjunto privado de exportación'
const ALICE_PASSWORD = 'dummy-clave-123'
const NEW_PASSWORD = 'nueva-clave-segura-123'

let rootDir: string
let appCounter = 0
const apps: FastifyInstance[] = []

beforeEach(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-export-test-'))
  apps.length = 0
  appCounter = 0
})

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) {
    await app.close().catch(() => undefined)
  }
  fs.rmSync(rootDir, { recursive: true, force: true })
})

async function makeApp(
  label = 'app',
  options: { withWebBuild?: boolean } = {},
): Promise<{ app: FastifyInstance; dataDir: string; uploadsDir: string }> {
  appCounter += 1
  const dataDir = path.join(rootDir, `${label}-${appCounter}`)
  const uploadsDir = path.join(dataDir, 'uploads')
  const webDistDir = path.join(dataDir, 'missing-web')
  fs.mkdirSync(dataDir, { recursive: true })
  if (options.withWebBuild) {
    fs.mkdirSync(webDistDir, { recursive: true })
    fs.writeFileSync(path.join(webDistDir, 'index.html'), '<!doctype html><title>build web</title>')
  }
  const app = await buildApp({
    config: {
      dataDir,
      dbPath: ':memory:',
      uploadsDir,
      backupDir: path.join(dataDir, 'backups'),
      backupIntervalHours: 0,
      webDistDir,
      logger: false,
    },
    logger: false,
    schedulerIntervalMs: 60_000,
    automationIntervalMs: 60_000,
    agents: {
      agentCwd: dataDir,
      connectWaitMs: 150,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    },
  })
  apps.push(app)
  return { app, dataDir, uploadsDir }
}

function multipart(
  fields: Record<string, string>,
  file?: { field: string; filename: string; mime: string; data: Buffer },
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----nexoTransfer${Math.random().toString(16).slice(2)}`
  const chunks: Buffer[] = []
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
      ),
    )
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
      ),
    )
    chunks.push(file.data)
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  }
}

function upload(
  app: FastifyInstance,
  client: Client,
  url: string,
  fields: Record<string, string>,
  file: { field: string; filename: string; mime: string; data: Buffer },
) {
  const body = multipart(fields, file)
  return app.inject({
    method: 'POST',
    url,
    headers: { cookie: client.cookie, ...body.headers },
    payload: body.payload,
  })
}

/** ZIP mínimo de almacenamiento para fabricar casos válidos y maliciosos en las pruebas. */
function buildTestZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.data) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(entry.data.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, name, entry.data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(0x0314, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(entry.data.length, 20)
    central.writeUInt32LE(entry.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE((0o100644 * 0x10000) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, name)
    offset += 30 + name.length + entry.data.length
  }
  const centralBuffer = Buffer.concat(centralParts)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralBuffer, end])
}

async function readZipEntries(buffer: Buffer): Promise<Array<{ name: string; data: Buffer }>> {
  const zipPath = path.join(
    rootDir,
    `inspect-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`,
  )
  fs.writeFileSync(zipPath, buffer)
  const archive = await openZipFile(zipPath)
  try {
    const entries: Array<{ name: string; data: Buffer }> = []
    for (const entry of archive.entries) {
      entries.push({ name: entry.name, data: await archive.extract(entry.name) })
    }
    return entries
  } finally {
    await archive.close()
  }
}

interface ExportJson {
  format: string
  version: number
  workspace: {
    id: string
    name: string
    description: string
    color: string
    allowMemberChannelCreation: boolean
    icon: { key: string; mime: string; updatedAt: string } | null
  }
  users: Array<{
    id: string
    email: string
    name: string
    isAgent: boolean
    avatar: { key: string; mime: string; updatedAt: string } | null
  }>
  members: Array<{ userId: string; role: string }>
  agents: Array<{ userId: string; description: string }>
  channels: Array<{
    id: string
    name: string
    kind: string
    channelType: string
    dmKey: string | null
  }>
  channelMembers: Array<{ channelId: string; userId: string }>
  messages: Array<{
    id: string
    channelId: string
    parentId: string | null
    content: string
    userId: string
  }>
  reactions: Array<{ messageId: string; emoji: string; userId: string }>
  files: Array<{ id: string; name: string; storageKey: string; messageId: string | null }>
  pinnedMessages: Array<{ messageId: string }>
  savedMessages: Array<{ userId: string; messageId: string; tag: string; note: string }>
  customEmojis: Array<{ id: string; name: string; fileKey: string }>
  forumTopics: Array<{
    id: string
    channelId: string
    messageId: string
    title: string
    tags: string
  }>
  forumReplyMeta: Array<{ messageId: string; topicId: string }>
  notes: Array<{ id: string; title: string; content: string }>
  noteVersions: Array<{ noteId: string; version: number }>
  lists: Array<{ id: string; title: string }>
  listRows: Array<{ id: string; listId: string }>
  listCells: Array<{ rowId: string; columnId: string; value: string }>
  listRowComments: Array<{ rowId: string; content: string }>
}

interface SourceData {
  alice: Client
  bob: Client
  workspaceId: string
  inviteCode: string
  generalId: string
  projectsId: string
  privateId: string
  forumId: string
  dmId: string
  mainMessageId: string
  replyMessageId: string
  fileMessageId: string
  attachment: Attachment
  emoji: CustomEmoji
  topicId: string
  forumRootId: string
  noteId: string
  noteTitle: string
  noteContent: string
  listId: string
  listTitle: string
  listColumnId: string
  listRowId: string
  agentId: string
  agentToken: string
  aliceSessionToken: string
}

async function setupRichWorkspace(
  app: FastifyInstance,
  options: { withAttachment?: boolean } = {},
): Promise<SourceData> {
  const withAttachment = options.withAttachment ?? true
  const alice = await register(app, 'Alice', 'alice@example.com')
  const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
  const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
  const general = generalOf(await bootstrap(app, alice))
  const workspaceId = alice.workspaceId

  const patched = await api(app, alice, 'PATCH', `/api/workspaces/${workspaceId}`, {
    name: 'Estudio Árbol',
    description: 'Espacio de prueba con archivos',
    color: '#aa3366',
    allowMemberChannelCreation: false,
  })
  expect(patched.statusCode, patched.body).toBe(200)

  const iconUpload = await upload(
    app,
    alice,
    `/api/workspaces/${workspaceId}/icon`,
    {},
    { field: 'file', filename: 'icono.png', mime: 'image/png', data: PNG_1X1 },
  )
  expect(iconUpload.statusCode, iconUpload.body).toBe(200)
  const avatarAlice = await upload(
    app,
    alice,
    '/api/me/avatar',
    {},
    {
      field: 'file',
      filename: 'alice.png',
      mime: 'image/png',
      data: PNG_1X1,
    },
  )
  expect(avatarAlice.statusCode, avatarAlice.body).toBe(200)
  const avatarBob = await upload(
    app,
    bob,
    '/api/me/avatar',
    {},
    {
      field: 'file',
      filename: 'bob.png',
      mime: 'image/png',
      data: PNG_1X1,
    },
  )
  expect(avatarBob.statusCode, avatarBob.body).toBe(200)
  const emojiUpload = await upload(
    app,
    alice,
    `/api/workspaces/${workspaceId}/emojis`,
    { name: 'sonrisa' },
    { field: 'file', filename: 'sonrisa.png', mime: 'image/png', data: PNG_1X1 },
  )
  expect(emojiUpload.statusCode, emojiUpload.body).toBe(201)
  const emoji = (emojiUpload.json() as { emoji: CustomEmoji }).emoji

  const projectsResponse = await api(
    app,
    alice,
    'POST',
    `/api/workspaces/${workspaceId}/channels`,
    {
      name: 'proyectos',
      kind: 'public',
    },
  )
  expect(projectsResponse.statusCode, projectsResponse.body).toBe(201)
  const projects = projectsResponse.json() as ChannelSummary
  const privateResponse = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/channels`, {
    name: 'secreto',
    kind: 'private',
  })
  expect(privateResponse.statusCode, privateResponse.body).toBe(201)
  const privateChannel = privateResponse.json() as ChannelSummary
  const forumResponse = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/channels`, {
    name: 'ayuda',
    kind: 'public',
    channelType: 'forum',
  })
  expect(forumResponse.statusCode, forumResponse.body).toBe(201)
  const forum = forumResponse.json() as ChannelSummary
  const joinForum = await api(app, bob, 'POST', `/api/channels/${forum.id}/join`)
  expect(joinForum.statusCode, joinForum.body).toBe(200)

  const dmResponse = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/dms`, {
    userId: bob.user.id,
  })
  expect(dmResponse.statusCode, dmResponse.body).toBe(201)
  const dm = dmResponse.json() as { channelId: string }
  const dmMessage = await api(app, alice, 'POST', `/api/channels/${dm.channelId}/messages`, {
    content: 'Mensaje directo privado',
  })
  expect(dmMessage.statusCode, dmMessage.body).toBe(201)

  const mainResponse = await api(app, alice, 'POST', `/api/channels/${general.id}/messages`, {
    content: 'Mensaje principal del espacio',
  })
  expect(mainResponse.statusCode, mainResponse.body).toBe(201)
  const mainMessage = mainResponse.json() as Message
  const replyResponse = await api(app, bob, 'POST', `/api/channels/${general.id}/messages`, {
    content: 'Respuesta en hilo',
    parentId: mainMessage.id,
  })
  expect(replyResponse.statusCode, replyResponse.body).toBe(201)
  const replyMessage = replyResponse.json() as Message

  const reactionResponse = await api(
    app,
    bob,
    'POST',
    `/api/messages/${mainMessage.id}/reactions`,
    {
      emoji: '👍',
    },
  )
  expect(reactionResponse.statusCode, reactionResponse.body).toBe(200)
  expect(
    (await api(app, alice, 'POST', `/api/messages/${mainMessage.id}/pin`, { pinned: true }))
      .statusCode,
  ).toBe(200)
  expect(
    (
      await api(app, alice, 'POST', `/api/messages/${mainMessage.id}/save`, {
        saved: true,
        tag: 'clave',
        note: 'Revisar antes de publicar',
      })
    ).statusCode,
  ).toBe(200)

  const projectsMessage = await api(app, alice, 'POST', `/api/channels/${projects.id}/messages`, {
    content: 'Mensaje en proyectos',
  })
  expect(projectsMessage.statusCode, projectsMessage.body).toBe(201)
  const secretMessage = await api(
    app,
    alice,
    'POST',
    `/api/channels/${privateChannel.id}/messages`,
    {
      content: 'Mensaje en canal privado',
    },
  )
  expect(secretMessage.statusCode, secretMessage.body).toBe(201)

  let attachment: Attachment = {
    id: 'sin-adjunto',
    name: '',
    mime: '',
    size: 0,
    url: '',
  }
  let fileMessageId = ''
  if (withAttachment) {
    const fileUpload = await upload(
      app,
      alice,
      `/api/workspaces/${workspaceId}/files`,
      {},
      {
        field: 'file',
        filename: 'secreto.txt',
        mime: 'text/plain',
        data: Buffer.from(ATTACHMENT_TEXT),
      },
    )
    expect(fileUpload.statusCode, fileUpload.body).toBe(201)
    attachment = fileUpload.json() as Attachment
    const fileMessage = await api(app, alice, 'POST', `/api/channels/${general.id}/messages`, {
      content: 'Mensaje con adjunto',
      fileIds: [attachment.id],
    })
    expect(fileMessage.statusCode, fileMessage.body).toBe(201)
    fileMessageId = (fileMessage.json() as Message).id
  }

  const topicResponse = await api(app, alice, 'POST', `/api/channels/${forum.id}/forum/topics`, {
    title: '¿Cómo migramos los datos?',
    content: 'Queremos conservar todo el historial.',
    tags: ['guia', 'datos'],
  })
  expect(topicResponse.statusCode, topicResponse.body).toBe(201)
  const topicDetail = topicResponse.json() as ForumTopicDetailResponse
  const forumReply = await api(app, bob, 'POST', `/api/channels/${forum.id}/messages`, {
    content: 'Respuesta útil del foro',
    parentId: topicDetail.post.id,
  })
  expect(forumReply.statusCode, forumReply.body).toBe(201)

  const noteResponse = await api(app, alice, 'POST', '/api/notes', {
    scopeType: 'channel',
    scopeId: general.id,
  })
  expect(noteResponse.statusCode, noteResponse.body).toBe(201)
  const note = (noteResponse.json() as { note: Note }).note

  const listResponse = await api(app, alice, 'POST', `/api/channels/${general.id}/lists`, {
    title: 'Entrega de la semana',
    description: 'Lista de prueba para la exportación',
    template: 'tasks',
  })
  expect(listResponse.statusCode, listResponse.body).toBe(201)
  const list = listResponse.json() as ListDetail
  const listColumn = list.columns[0]
  if (!listColumn) throw new Error('La lista no tiene columnas.')
  const blankRow = await api(app, alice, 'POST', `/api/lists/${list.list.id}/rows`, {
    cells: { [listColumn.id]: 'Preparar paquete de copia' },
    dueDate: '2026-12-24',
  })
  expect(blankRow.statusCode, blankRow.body).toBe(201)
  const row = (blankRow.json() as ListDetail).rows.find(
    (candidate) => candidate.cells[listColumn.id] === 'Preparar paquete de copia',
  )
  if (!row) throw new Error('La lista no creó la fila.')
  const comment = await api(
    app,
    bob,
    'POST',
    `/api/lists/${list.list.id}/rows/${row.id}/comments`,
    {
      content: 'Comentario de la fila',
    },
  )
  expect(comment.statusCode, comment.body).toBe(201)

  const agentResponse = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/agents`, {
    name: 'Asistente',
    title: 'Ayuda',
    description: 'Agente de prueba',
    channelIds: [general.id],
  })
  expect(agentResponse.statusCode, agentResponse.body).toBe(201)
  const agent = agentResponse.json() as AgentCredentialsResponse

  return {
    alice,
    bob,
    workspaceId,
    inviteCode,
    generalId: general.id,
    projectsId: projects.id,
    privateId: privateChannel.id,
    forumId: forum.id,
    dmId: dm.channelId,
    mainMessageId: mainMessage.id,
    replyMessageId: replyMessage.id,
    fileMessageId,
    attachment,
    emoji,
    topicId: topicDetail.topic.id,
    forumRootId: topicDetail.post.id,
    noteId: note.id,
    noteTitle: note.title,
    noteContent: JSON.stringify(note.document),
    listId: list.list.id,
    listTitle: list.list.title,
    listColumnId: listColumn.id,
    listRowId: row.id,
    agentId: agent.agent.id,
    agentToken: agent.token,
    aliceSessionToken: alice.cookie.split('=')[1] ?? '',
  }
}

async function exportBuffer(app: FastifyInstance, client: Client): Promise<Buffer> {
  const response = await api(app, client, 'GET', `/api/workspaces/${client.workspaceId}/export`)
  expect(response.statusCode, response.body).toBe(200)
  return response.rawPayload
}

async function importZip(
  app: FastifyInstance,
  zipBuffer: Buffer,
  fields: { name: string; email: string; secret: string },
): Promise<LightMyRequestResponse> {
  const body = multipart(
    { name: fields.name, email: fields.email, [CREDENTIALS_KEY]: fields.secret },
    {
      field: 'file',
      filename: 'copia.zip',
      mime: 'application/zip',
      data: zipBuffer,
    },
  )
  return app.inject({
    method: 'POST',
    url: '/api/import',
    headers: body.headers,
    payload: body.payload,
  })
}

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys)
  } else if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      keys.add(key)
      collectKeys(nested, keys)
    }
  }
  return keys
}

describe('exportar el espacio', () => {
  it('solo el propietario descarga un ZIP completo con JSON y archivos, sin secretos', async () => {
    const { app } = await makeApp('export')
    const source = await setupRichWorkspace(app)

    const anonymous = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${source.workspaceId}/export`,
    })
    expect(anonymous.statusCode).toBe(401)
    const member = await api(app, source.bob, 'GET', `/api/workspaces/${source.workspaceId}/export`)
    expect(member.statusCode).toBe(403)

    const response = await api(
      app,
      source.alice,
      'GET',
      `/api/workspaces/${source.workspaceId}/export`,
    )
    expect(response.statusCode, response.body).toBe(200)
    expect(String(response.headers['content-type'])).toContain('application/zip')
    expect(String(response.headers['content-disposition'])).toContain('.zip')
    const zipBuffer = response.rawPayload
    expect(zipBuffer.length).toBeGreaterThan(100)

    const entries = await readZipEntries(zipBuffer)
    const names = entries.map((entry) => entry.name)
    expect(names).toContain('export.json')
    const exportEntry = entries.find((entry) => entry.name === 'export.json')
    if (!exportEntry) throw new Error('Falta export.json.')
    const exportText = exportEntry.data.toString('utf8')
    const data = JSON.parse(exportText) as ExportJson
    expect(data.format).toBe('nexo-workspace-export')
    expect(data.version).toBe(1)
    expect(data.workspace).toMatchObject({
      id: source.workspaceId,
      name: 'Estudio Árbol',
      description: 'Espacio de prueba con archivos',
      color: '#aa3366',
      allowMemberChannelCreation: false,
    })
    expect(data.workspace.icon).not.toBeNull()
    expect(names).toContain(`uploads/workspace-icons/${data.workspace.icon?.key}`)

    const usersById = new Map(data.users.map((user) => [user.id, user]))
    expect(usersById.get(source.alice.user.id)).toMatchObject({
      email: 'alice@example.com',
      isAgent: false,
    })
    expect(usersById.get(source.bob.user.id)).toMatchObject({
      email: 'bob@example.com',
      isAgent: false,
    })
    expect(usersById.get(source.agentId)).toMatchObject({ isAgent: true })
    const aliceExport = usersById.get(source.alice.user.id)
    expect(aliceExport?.avatar).not.toBeNull()
    expect(names).toContain(`uploads/avatars/${aliceExport?.avatar?.key}`)
    expect(data.members.find((member) => member.userId === source.alice.user.id)?.role).toBe(
      'owner',
    )
    expect(data.members.find((member) => member.userId === source.bob.user.id)?.role).toBe('member')
    expect(data.agents[0]).toMatchObject({
      userId: source.agentId,
      description: 'Agente de prueba',
    })

    const channelNames = data.channels.map((channel) => channel.name)
    expect(channelNames).toEqual(
      expect.arrayContaining(['general', 'proyectos', 'secreto', 'ayuda']),
    )
    expect(data.channels.some((channel) => channel.kind === 'dm' && channel.dmKey)).toBe(true)
    expect(data.channels.find((channel) => channel.id === source.forumId)?.channelType).toBe(
      'forum',
    )
    expect(
      data.messages.some((message) => message.content === 'Mensaje principal del espacio'),
    ).toBe(true)
    expect(data.messages.find((message) => message.id === source.replyMessageId)?.parentId).toBe(
      source.mainMessageId,
    )
    expect(data.messages.some((message) => message.content === 'Mensaje directo privado')).toBe(
      true,
    )
    expect(data.messages.some((message) => message.content === 'Mensaje en canal privado')).toBe(
      true,
    )
    expect(data.reactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ messageId: source.mainMessageId, emoji: '👍' }),
      ]),
    )
    expect(data.pinnedMessages.some((pin) => pin.messageId === source.mainMessageId)).toBe(true)
    expect(data.savedMessages[0]).toMatchObject({
      userId: source.alice.user.id,
      messageId: source.mainMessageId,
      tag: 'clave',
    })

    const fileEntry = data.files.find((file) => file.id === source.attachment.id)
    expect(fileEntry).toMatchObject({ name: 'secreto.txt', messageId: source.fileMessageId })
    expect(names).toContain(`uploads/${fileEntry?.storageKey}`)
    const attachmentEntry = entries.find(
      (entry) => entry.name === `uploads/${fileEntry?.storageKey}`,
    )
    expect(attachmentEntry?.data.toString('utf8')).toBe(ATTACHMENT_TEXT)

    expect(data.customEmojis[0]).toMatchObject({ id: source.emoji.id, name: 'sonrisa' })
    const emojiEntry = entries.find(
      (entry) => entry.name === `uploads/emojis/${data.customEmojis[0]?.fileKey}`,
    )
    expect(Buffer.compare(emojiEntry?.data ?? Buffer.alloc(0), PNG_1X1)).toBe(0)
    expect(
      Buffer.compare(
        entries.find((entry) => entry.name === `uploads/avatars/${aliceExport?.avatar?.key}`)
          ?.data ?? Buffer.alloc(0),
        PNG_1X1,
      ),
    ).toBe(0)
    expect(
      Buffer.compare(
        entries.find(
          (entry) => entry.name === `uploads/workspace-icons/${data.workspace.icon?.key}`,
        )?.data ?? Buffer.alloc(0),
        PNG_1X1,
      ),
    ).toBe(0)

    expect(data.forumTopics[0]).toMatchObject({
      channelId: source.forumId,
      title: '¿Cómo migramos los datos?',
    })
    expect(JSON.parse(data.forumTopics[0]?.tags ?? '[]')).toEqual(['guia', 'datos'])
    expect(data.forumReplyMeta.some((reply) => reply.topicId === source.topicId)).toBe(true)
    expect(data.notes[0]).toMatchObject({ id: source.noteId, title: source.noteTitle })
    expect(data.noteVersions.some((version) => version.noteId === source.noteId)).toBe(true)
    expect(data.lists[0]).toMatchObject({ id: source.listId, title: source.listTitle })
    expect(
      data.listCells.some(
        (cell) => cell.rowId === source.listRowId && cell.value === 'Preparar paquete de copia',
      ),
    ).toBe(true)
    expect(
      data.listRowComments.some((comment) => comment.content === 'Comentario de la fila'),
    ).toBe(true)

    const forbiddenKeys = new Set([
      'password',
      'passwordHash',
      'password_hash',
      'token',
      'tokenHash',
      'token_hash',
      'inviteCode',
      'invite_code',
      'sessions',
    ])
    const keys = collectKeys(data)
    for (const key of forbiddenKeys) expect(keys.has(key)).toBe(false)
    expect(exportText).not.toContain('scrypt$')
    expect(exportText).not.toContain(ALICE_PASSWORD)
    expect(exportText).not.toContain(source.agentToken)
    expect(exportText).not.toContain(source.inviteCode)
    expect(exportText).not.toContain(source.aliceSessionToken)
    const rawText = zipBuffer.toString('latin1')
    expect(rawText).not.toContain('scrypt$')
    expect(rawText).not.toContain(ALICE_PASSWORD)
    expect(rawText).not.toContain('nexo_ag_')
    expect(rawText).not.toContain(source.agentToken)
    expect(rawText).not.toContain(source.aliceSessionToken)

    const audit = await api(app, source.alice, 'GET', `/api/workspaces/${source.workspaceId}/audit`)
    const entriesAudit = (audit.json() as { entries: WorkspaceAuditEntry[] }).entries
    expect(entriesAudit.some((entry) => entry.type === 'workspace.exported')).toBe(true)
  })

  it('exporta un espacio vacío sin archivos binarios y con JSON válido', async () => {
    const { app } = await makeApp('empty-export')
    const alice = await register(app, 'Alice', 'alice@example.com')
    const zip = await exportBuffer(app, alice)
    const entries = await readZipEntries(zip)
    expect(entries.map((entry) => entry.name)).toEqual(['export.json'])
    expect(() => JSON.parse(entries[0]?.data.toString('utf8') ?? '')).not.toThrow()
  })
})

describe('importar una copia propia', () => {
  it('reconstruye canales, mensajes, foros, notas, listas, miembros y archivos en una instalación vacía', async () => {
    const { app: sourceApp } = await makeApp('source')
    const source = await setupRichWorkspace(sourceApp)
    const zip = await exportBuffer(sourceApp, source.alice)

    const { app: targetApp, uploadsDir } = await makeApp('target')
    const availability = await targetApp.inject({ method: 'GET', url: '/api/import/available' })
    expect(availability.statusCode).toBe(200)
    expect((availability.json() as ImportAvailabilityResponse).available).toBe(true)

    const beforeImport = await importZip(targetApp, zip, {
      name: 'Alice',
      email: 'alice@example.com',
      secret: NEW_PASSWORD,
    })
    expect(beforeImport.statusCode, beforeImport.body).toBe(201)
    const auth = beforeImport.json() as AuthResponse
    expect(auth.me.user.id).toBe(source.alice.user.id)
    expect(auth.me.workspaces).toHaveLength(1)
    expect(auth.me.workspaces[0]).toMatchObject({
      id: source.workspaceId,
      name: 'Estudio Árbol',
      role: 'owner',
    })
    const cookie = cookieFrom(beforeImport)

    const afterAvailability = await targetApp.inject({
      method: 'GET',
      url: '/api/import/available',
    })
    expect((afterAvailability.json() as ImportAvailabilityResponse).available).toBe(false)
    const secondImport = await importZip(targetApp, zip, {
      name: 'Alice',
      email: 'alice@example.com',
      secret: NEW_PASSWORD,
    })
    expect(secondImport.statusCode).toBe(409)

    const oldPassword = await targetApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'alice@example.com', [CREDENTIALS_KEY]: ALICE_PASSWORD },
    })
    expect(oldPassword.statusCode).toBe(401)
    const newPassword = await targetApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'alice@example.com', [CREDENTIALS_KEY]: NEW_PASSWORD },
    })
    expect(newPassword.statusCode, newPassword.body).toBe(200)
    const bobOldLogin = await targetApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'bob@example.com', [CREDENTIALS_KEY]: ALICE_PASSWORD },
    })
    expect(bobOldLogin.statusCode).toBe(401)

    const restored: Client = {
      cookie,
      user: auth.me.user,
      workspaceId: source.workspaceId,
    }
    const bootResponse = await api(
      targetApp,
      restored,
      'GET',
      `/api/workspaces/${source.workspaceId}/bootstrap`,
    )
    expect(bootResponse.statusCode, bootResponse.body).toBe(200)
    const boot = bootResponse.json() as BootstrapResponse
    expect(boot.workspace).toMatchObject({
      id: source.workspaceId,
      name: 'Estudio Árbol',
      description: 'Espacio de prueba con archivos',
      color: '#aa3366',
      allowMemberChannelCreation: false,
    })
    expect(boot.workspace.inviteCode).not.toBe(source.inviteCode)
    expect(boot.workspace.iconUrl).not.toBeNull()
    const channelNames = boot.channels.map((channel) => channel.name)
    expect(channelNames).toEqual(
      expect.arrayContaining(['general', 'proyectos', 'secreto', 'ayuda']),
    )
    expect(boot.channels.find((channel) => channel.name === 'ayuda')?.channelType).toBe('forum')
    expect(
      boot.channels.some((channel) => channel.name === 'secreto' && channel.kind === 'private'),
    ).toBe(true)
    expect(boot.dms).toHaveLength(1)
    expect(boot.dms[0]?.id).toBe(source.dmId)
    expect(boot.members).toHaveLength(3)
    expect(boot.members.find((member) => member.id === source.alice.user.id)?.role).toBe('owner')
    expect(boot.members.find((member) => member.id === source.bob.user.id)).toMatchObject({
      email: 'bob@example.com',
      role: 'member',
    })
    expect(boot.members.find((member) => member.id === source.agentId)).toMatchObject({
      isAgent: true,
      role: 'member',
    })
    expect(boot.emojis.some((emoji) => emoji.id === source.emoji.id)).toBe(true)

    const icon = await api(targetApp, restored, 'GET', `/api/workspaces/${source.workspaceId}/icon`)
    expect(icon.statusCode).toBe(200)
    expect(Buffer.compare(icon.rawPayload, PNG_1X1)).toBe(0)
    const avatar = await api(
      targetApp,
      restored,
      'GET',
      `/api/users/${source.alice.user.id}/avatar`,
    )
    expect(avatar.statusCode).toBe(200)
    expect(Buffer.compare(avatar.rawPayload, PNG_1X1)).toBe(0)
    const emojiImage = await api(targetApp, restored, 'GET', source.emoji.url)
    expect(emojiImage.statusCode).toBe(200)
    expect(Buffer.compare(emojiImage.rawPayload, PNG_1X1)).toBe(0)

    const generalMessagesResponse = await api(
      targetApp,
      restored,
      'GET',
      `/api/channels/${source.generalId}/messages`,
    )
    expect(generalMessagesResponse.statusCode, generalMessagesResponse.body).toBe(200)
    const generalMessages = (generalMessagesResponse.json() as ChannelMessagesResponse).messages
    const mainMessage = generalMessages.find((message) => message.id === source.mainMessageId)
    expect(mainMessage).toMatchObject({ content: 'Mensaje principal del espacio' })
    expect(mainMessage?.reactions[0]).toMatchObject({ emoji: '👍', count: 1 })
    const fileMessage = generalMessages.find((message) => message.id === source.fileMessageId)
    expect(fileMessage?.attachments[0]).toMatchObject({
      id: source.attachment.id,
      name: 'secreto.txt',
    })
    const attachmentContent = await api(
      targetApp,
      restored,
      'GET',
      `/api/files/${source.attachment.id}/content`,
    )
    expect(attachmentContent.statusCode).toBe(200)
    expect(attachmentContent.body).toBe(ATTACHMENT_TEXT)

    const threadResponse = await api(
      targetApp,
      restored,
      'GET',
      `/api/messages/${source.mainMessageId}/thread`,
    )
    expect(threadResponse.statusCode, threadResponse.body).toBe(200)
    const thread = threadResponse.json() as ThreadResponse
    expect(thread.replies.some((reply) => reply.id === source.replyMessageId)).toBe(true)
    expect(thread.replies.find((reply) => reply.id === source.replyMessageId)?.content).toBe(
      'Respuesta en hilo',
    )

    const pinned = await api(targetApp, restored, 'GET', `/api/channels/${source.generalId}/pinned`)
    expect(pinned.statusCode).toBe(200)
    expect(JSON.stringify(pinned.json())).toContain(source.mainMessageId)
    const saved = await api(
      targetApp,
      restored,
      'GET',
      `/api/workspaces/${source.workspaceId}/saved`,
    )
    expect(saved.statusCode, saved.body).toBe(200)
    expect(
      (saved.json() as SavedMessagesResponse).items.some(
        (item) => item.message.id === source.mainMessageId && item.tag === 'clave',
      ),
    ).toBe(true)

    const projectsMessages = await api(
      targetApp,
      restored,
      'GET',
      `/api/channels/${source.projectsId}/messages`,
    )
    expect(JSON.stringify(projectsMessages.json())).toContain('Mensaje en proyectos')
    const dmMessages = await api(
      targetApp,
      restored,
      'GET',
      `/api/channels/${source.dmId}/messages`,
    )
    expect(dmMessages.statusCode, dmMessages.body).toBe(200)
    expect(JSON.stringify(dmMessages.json())).toContain('Mensaje directo privado')

    const topicsResponse = await api(
      targetApp,
      restored,
      'GET',
      `/api/channels/${source.forumId}/forum/topics`,
    )
    expect(topicsResponse.statusCode, topicsResponse.body).toBe(200)
    const topics = topicsResponse.json() as ForumTopicsResponse
    expect(
      topics.topics.some(
        (topic) => topic.id === source.topicId && topic.title === '¿Cómo migramos los datos?',
      ),
    ).toBe(true)
    const topicResponse = await api(
      targetApp,
      restored,
      'GET',
      `/api/forum/topics/${source.topicId}`,
    )
    expect(topicResponse.statusCode, topicResponse.body).toBe(200)
    const topic = topicResponse.json() as ForumTopicDetailResponse
    expect(topic.post.id).toBe(source.forumRootId)
    expect(topic.replies.some((reply) => reply.message.content === 'Respuesta útil del foro')).toBe(
      true,
    )

    const noteResponse = await api(targetApp, restored, 'GET', `/api/notes/${source.noteId}`)
    expect(noteResponse.statusCode, noteResponse.body).toBe(200)
    const note = noteResponse.json() as Note
    expect(note.title).toBe(source.noteTitle)
    expect(JSON.stringify(note.document)).toBe(source.noteContent)
    const versions = await api(targetApp, restored, 'GET', `/api/notes/${source.noteId}/versions`)
    expect(versions.statusCode).toBe(200)
    expect(
      (versions.json() as { versions: NoteVersionSummary[] }).versions.some(
        (version) => version.version === 1,
      ),
    ).toBe(true)

    const listResponse = await api(targetApp, restored, 'GET', `/api/lists/${source.listId}`)
    expect(listResponse.statusCode, listResponse.body).toBe(200)
    const list = listResponse.json() as ListDetail
    expect(list.list.title).toBe(source.listTitle)
    expect(list.columns.some((column) => column.id === source.listColumnId)).toBe(true)
    const restoredRow = list.rows.find((row) => row.id === source.listRowId)
    expect(restoredRow?.cells[source.listColumnId]).toBe('Preparar paquete de copia')
    expect(restoredRow?.dueDate).toBe('2026-12-24')
    const comments = await api(
      targetApp,
      restored,
      'GET',
      `/api/lists/${source.listId}/rows/${source.listRowId}/comments`,
    )
    expect(comments.statusCode).toBe(200)
    expect(
      (comments.json() as { comments: ListRowComment[] }).comments.some(
        (item) => item.content === 'Comentario de la fila',
      ),
    ).toBe(true)

    const search = await api(
      targetApp,
      restored,
      'GET',
      `/api/workspaces/${source.workspaceId}/search?q=proyectos`,
    )
    expect(search.statusCode, search.body).toBe(200)
    expect(JSON.stringify(search.json())).toContain('Mensaje en proyectos')

    const agentsResponse = await api(
      targetApp,
      restored,
      'GET',
      `/api/workspaces/${source.workspaceId}/agents`,
    )
    expect(agentsResponse.statusCode, agentsResponse.body).toBe(200)
    expect(JSON.stringify(agentsResponse.json())).toContain('Asistente')
    const restoredAudit = await api(
      targetApp,
      restored,
      'GET',
      `/api/workspaces/${source.workspaceId}/audit`,
    )
    expect(JSON.stringify(restoredAudit.json())).toContain('workspace.imported')

    expect(fs.existsSync(path.join(uploadsDir, source.attachment.id))).toBe(true)
    expect(fs.readdirSync(path.join(uploadsDir, 'avatars')).length).toBeGreaterThanOrEqual(2)
    expect(fs.readdirSync(path.join(uploadsDir, 'emojis')).length).toBe(1)
    expect(fs.readdirSync(path.join(uploadsDir, 'workspace-icons')).length).toBe(1)
  })

  it('acepta una cuenta nueva de propietario si su correo no coincide con ningún miembro', async () => {
    const { app: sourceApp } = await makeApp('source-new-owner')
    const source = await setupRichWorkspace(sourceApp, { withAttachment: false })
    const zip = await exportBuffer(sourceApp, source.alice)
    const { app: targetApp } = await makeApp('target-new-owner')
    const response = await importZip(targetApp, zip, {
      name: 'Nueva Propietaria',
      email: 'nueva@example.com',
      secret: NEW_PASSWORD,
    })
    expect(response.statusCode, response.body).toBe(201)
    const auth = response.json() as AuthResponse
    expect(auth.me.user.email).toBe('nueva@example.com')
    const boot = await bootstrap(targetApp, {
      cookie: cookieFrom(response),
      user: auth.me.user,
      workspaceId: source.workspaceId,
    })
    expect(boot.members).toHaveLength(4)
    expect(boot.members.filter((member) => member.role === 'owner')).toHaveLength(2)
    expect(boot.members.some((member) => member.email === 'alice@example.com')).toBe(true)
  })
})

describe('rechazo de copias inválidas', () => {
  it('rechaza archivos corruptos, versiones incorrectas, datos no permitidos y rutas maliciosas sin tocar la instalación', async () => {
    const { app: sourceApp } = await makeApp('source-invalid')
    const source = await setupRichWorkspace(sourceApp)
    const validZip = await exportBuffer(sourceApp, source.alice)
    const validEntries = await readZipEntries(validZip)
    const exportEntry = validEntries.find((entry) => entry.name === 'export.json')
    if (!exportEntry) throw new Error('Falta export.json en la copia válida.')
    const exportData = JSON.parse(exportEntry.data.toString('utf8')) as ExportJson

    const { app: targetApp, uploadsDir } = await makeApp('target-invalid')
    const cases: Array<{ label: string; bytes: Buffer; expected: RegExp }> = []

    cases.push({
      label: 'bytes que no son ZIP',
      bytes: Buffer.from('esto no es un archivo zip'),
      expected: /no es un ZIP válido|está incompleto|está dañado/i,
    })
    cases.push({
      label: 'ZIP truncado',
      bytes: validZip.subarray(0, validZip.length - 30),
      expected: /ZIP|directorio|incompleto|corrupto/i,
    })
    cases.push({
      label: 'formato incorrecto',
      bytes: buildTestZip(
        validEntries.map((entry) =>
          entry.name === 'export.json'
            ? {
                name: entry.name,
                data: Buffer.from(JSON.stringify({ ...exportData, format: 'otra-cosa' })),
              }
            : entry,
        ),
      ),
      expected: /formato o la versión/i,
    })
    cases.push({
      label: 'versión futura',
      bytes: buildTestZip(
        validEntries.map((entry) =>
          entry.name === 'export.json'
            ? { name: entry.name, data: Buffer.from(JSON.stringify({ ...exportData, version: 2 })) }
            : entry,
        ),
      ),
      expected: /formato o la versión/i,
    })
    cases.push({
      label: 'campo secreto inesperado en el JSON',
      bytes: buildTestZip(
        validEntries.map((entry) =>
          entry.name === 'export.json'
            ? {
                name: entry.name,
                data: Buffer.from(
                  JSON.stringify({
                    ...exportData,
                    users: exportData.users.map((user) => ({
                      ...user,
                      password_hash: 'scrypt$x$y',
                    })),
                  }),
                ),
              }
            : entry,
        ),
      ),
      expected: /campo «users|formato esperado/i,
    })
    cases.push({
      label: 'ruta con escape de directorio',
      bytes: buildTestZip([
        ...validEntries,
        { name: '../evil-nexo.txt', data: Buffer.from('malicioso') },
      ]),
      expected: /ruta|ZIP/i,
    })
    cases.push({
      label: 'ruta absoluta',
      bytes: buildTestZip([
        ...validEntries,
        { name: '/tmp/evil-nexo.txt', data: Buffer.from('malicioso') },
      ]),
      expected: /ruta|ZIP/i,
    })
    cases.push({
      label: 'archivo extra no declarado',
      bytes: buildTestZip([
        ...validEntries,
        { name: 'uploads/extra-no-declarado', data: Buffer.from('sobra') },
      ]),
      expected: /no están declarados|inesperado|faltan archivos/i,
    })
    cases.push({
      label: 'falta un adjunto declarado en export.json',
      bytes: buildTestZip(
        validEntries.filter(
          (entry) => !entry.name.startsWith('uploads/') || entry.name.endsWith('.json'),
        ),
      ),
      expected: /faltan archivos|falta el archivo|no coinciden/i,
    })

    const outsideEvil = path.join(rootDir, 'evil-nexo.txt')
    for (const testCase of cases) {
      const response = await importZip(targetApp, testCase.bytes, {
        name: 'Alice',
        email: 'alice@example.com',
        secret: NEW_PASSWORD,
      })
      expect(response.statusCode, `${testCase.label}: ${response.body}`).toBe(400)
      const payload = response.json() as { error?: string; code?: string }
      expect(payload.code, testCase.label).toBe('INVALID_EXPORT')
      expect(payload.error, testCase.label).toMatch(testCase.expected)
      expect(payload.error, testCase.label).toMatch(/copia no es válida/i)

      const availability = await targetApp.inject({ method: 'GET', url: '/api/import/available' })
      expect((availability.json() as ImportAvailabilityResponse).available).toBe(true)
      expect(fs.existsSync(outsideEvil)).toBe(false)
      expect(fs.readdirSync(uploadsDir)).toHaveLength(0)
    }

    const validAgain = await importZip(targetApp, validZip, {
      name: 'Alice',
      email: 'alice@example.com',
      secret: NEW_PASSWORD,
    })
    expect(validAgain.statusCode, validAgain.body).toBe(201)
  })

  it('rechaza importar cuando la instalación ya tiene usuarios', async () => {
    const { app: sourceApp } = await makeApp('source-nonempty')
    const source = await setupRichWorkspace(sourceApp, { withAttachment: false })
    const zip = await exportBuffer(sourceApp, source.alice)
    const { app: targetApp } = await makeApp('target-nonempty')
    const existing = await register(targetApp, 'Existente', 'existente@example.com')
    const response = await importZip(targetApp, zip, {
      name: 'Alice',
      email: 'alice@example.com',
      secret: NEW_PASSWORD,
    })
    expect(response.statusCode).toBe(409)
    expect((response.json() as { error: string }).error).toContain('instalación vacía')
    const availability = await targetApp.inject({ method: 'GET', url: '/api/import/available' })
    expect((availability.json() as ImportAvailabilityResponse).available).toBe(false)
    const audit = await api(
      targetApp,
      existing,
      'GET',
      `/api/workspaces/${existing.workspaceId}/bootstrap`,
    )
    expect(audit.statusCode).toBe(200)
  })

  it('rechaza un ZIP que dice ser exportación pero no trae export.json', async () => {
    const { app } = await makeApp('missing-json')
    const response = await importZip(
      app,
      buildTestZip([{ name: 'uploads/suelto', data: Buffer.from('sin manifiesto') }]),
      { name: 'Alice', email: 'alice@example.com', secret: NEW_PASSWORD },
    )
    expect(response.statusCode).toBe(400)
    expect((response.json() as { error: string }).error).toMatch(/copia no es válida/i)
    expect((await app.inject({ method: 'GET', url: '/api/import/available' })).json()).toEqual({
      available: true,
    })
  })

  it('conserva el mensaje claro de error de importación cuando existe el build web', async () => {
    const { app } = await makeApp('with-web-build', { withWebBuild: true })
    const home = await app.inject({ method: 'GET', url: '/' })
    expect(home.statusCode).toBe(200)
    expect(home.body).toContain('build web')
    const response = await importZip(
      app,
      buildTestZip([{ name: 'uploads/suelto', data: Buffer.from('sin manifiesto') }]),
      { name: 'Alice', email: 'alice@example.com', secret: NEW_PASSWORD },
    )
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({
      error: expect.stringMatching(/La copia no es válida/i),
      code: 'INVALID_EXPORT',
    })
    expect((await app.inject({ method: 'GET', url: '/api/import/available' })).json()).toEqual({
      available: true,
    })
  })
})
