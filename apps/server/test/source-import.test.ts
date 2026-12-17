import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'
import type {
  AdminOverviewResponse,
  AuthResponse,
  ChannelMessagesResponse,
  ImportAvailabilityResponse,
  SourceImportJobStatus,
  SourceImportProvider,
  StartSourceImportResponse,
  ThreadResponse,
  WorkspaceInvite,
} from '@nexo/shared'
import { FILE_MAX_BYTES } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { api, bootstrap, type Client, cookieFrom, generalOf, register, sleep } from './support.js'

const OWNER_SECRET = 'dummy-clave-123'
const NEW_SECRET = 'nueva-clave-segura-123'

function secretField(value: string) {
  return { ['password']: value }
}
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
)

const FIXTURES = fileURLToPath(new URL('./fixtures/source-import/', import.meta.url))
const slackZip = () => fs.readFileSync(path.join(FIXTURES, 'slack-export.zip'))
const discordZip = () => fs.readFileSync(path.join(FIXTURES, 'discord-export.zip'))
const discordGeneral = () => fs.readFileSync(path.join(FIXTURES, 'discord-general.json'))
const discordForo = () => fs.readFileSync(path.join(FIXTURES, 'discord-foro.json'))

let rootDir: string
let appCounter = 0
const apps: FastifyInstance[] = []

beforeEach(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-source-import-test-'))
  apps.length = 0
  appCounter = 0
})

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) {
    await app.close().catch(() => undefined)
  }
  fs.rmSync(rootDir, { recursive: true, force: true })
})

async function makeApp(label = 'app'): Promise<{
  app: FastifyInstance
  dataDir: string
  uploadsDir: string
}> {
  appCounter += 1
  const dataDir = path.join(rootDir, `${label}-${appCounter}`)
  const uploadsDir = path.join(dataDir, 'uploads')
  const webDistDir = path.join(dataDir, 'missing-web')
  fs.mkdirSync(dataDir, { recursive: true })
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
    backupCheckIntervalMs: 60_000,
    agents: {
      agentCwd: dataDir,
      connectWaitMs: 100,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    },
  })
  apps.push(app)
  return { app, dataDir, uploadsDir }
}

interface MultipartFile {
  field?: string
  filename: string
  mime: string
  data: Buffer
}

function multipart(
  fields: Record<string, string>,
  files: MultipartFile[],
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----nexoSource${Math.random().toString(16).slice(2)}`
  const chunks: Buffer[] = []
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
      ),
    )
  }
  for (const file of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field ?? 'files'}"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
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

async function analyze(
  app: FastifyInstance,
  input: {
    provider: SourceImportProvider
    files: MultipartFile[]
    cookie?: string
    workspaceId?: string
  },
) {
  const body = multipart({ provider: input.provider }, input.files)
  return app.inject({
    method: 'POST',
    url: input.workspaceId
      ? `/api/workspaces/${input.workspaceId}/imports/analyze`
      : '/api/imports/analyze',
    headers: {
      ...(input.cookie ? { cookie: input.cookie } : {}),
      ...body.headers,
    },
    payload: body.payload,
  })
}

async function startEmpty(
  app: FastifyInstance,
  jobId: string,
  input: { name: string; email: string; secret?: string },
) {
  return app.inject({
    method: 'POST',
    url: `/api/imports/${jobId}/start`,
    payload: {
      name: input.name,
      email: input.email,
      ...secretField(input.secret ?? OWNER_SECRET),
    },
  })
}

async function startWorkspace(app: FastifyInstance, client: Client, jobId: string) {
  return app.inject({
    method: 'POST',
    url: `/api/imports/${jobId}/start`,
    headers: { cookie: client.cookie },
    payload: {},
  })
}

interface RawZipEntry {
  name: string
  data: Buffer
  compress?: boolean
  declaredUncompressedSize?: number
  declaredCompressedSize?: number
}

/** ZIP de prueba para fabricar casos válidos, comprimidos y maliciosos. */
function buildTestZip(entries: RawZipEntry[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const method = entry.compress ? 8 : 0
    const payload = entry.compress ? deflateRawSync(entry.data) : entry.data
    const uncompressedSize = entry.declaredUncompressedSize ?? entry.data.length
    const compressedSize = entry.declaredCompressedSize ?? payload.length
    const crc = entry.declaredUncompressedSize !== undefined ? 0 : crc32(entry.data) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressedSize, 18)
    local.writeUInt32LE(uncompressedSize, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, name, payload)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(0x0314, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressedSize, 20)
    central.writeUInt32LE(uncompressedSize, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE((0o100644 * 0x10000) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, name)
    offset += 30 + name.length + payload.length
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

function buildLargeSlackZip(channels = 40, messagesPerChannel = 300): Buffer {
  const channelDefs = Array.from({ length: channels }, (_, index) => {
    const number = String(index + 1).padStart(2, '0')
    return {
      id: `CL${number}`,
      name: `largo-${number}`,
      created: 1714521600,
      creator: 'U01',
      is_archived: false,
      purpose: { value: 'Canal de prueba de importación grande' },
    }
  })
  const entries: RawZipEntry[] = [
    {
      name: 'team.json',
      data: Buffer.from(JSON.stringify({ name: 'Espacio Grande' })),
    },
    {
      name: 'users.json',
      data: Buffer.from(
        JSON.stringify([
          {
            id: 'U01',
            name: 'ana',
            real_name: 'Ana Grande',
            is_bot: false,
            profile: { display_name: 'Ana', email: 'ana@grande.example' },
          },
        ]),
      ),
    },
    { name: 'channels.json', data: Buffer.from(JSON.stringify(channelDefs)) },
  ]
  for (const [channelIndex, channel] of channelDefs.entries()) {
    const messages = Array.from({ length: messagesPerChannel }, (_, messageIndex) => ({
      type: 'message',
      user: 'U01',
      text: `Mensaje ${messageIndex + 1} del canal ${channel.name} con texto suficiente para simular una conversación larga.`,
      ts: `${1714550400 + channelIndex * 10_000 + messageIndex}.000100`,
    }))
    entries.push({
      name: `${channel.name}/2024-05-01.json`,
      data: Buffer.from(JSON.stringify(messages)),
    })
  }
  return buildTestZip(entries)
}

describe('importación desde Slack', () => {
  it('analiza el ZIP, importa canales, hilos, autores, reacciones, archivos y usuarios; el propietario recupera su perfil', async () => {
    const { app } = await makeApp('slack-empty')
    const analysisResponse = await analyze(app, {
      provider: 'slack',
      files: [{ filename: 'slack-export.zip', mime: 'application/zip', data: slackZip() }],
    })
    expect(analysisResponse.statusCode, analysisResponse.body).toBe(201)
    const ready = analysisResponse.json() as SourceImportJobStatus
    expect(ready.status).toBe('ready')
    expect(ready.provider).toBe('slack')
    expect(ready.scope).toBe('empty')
    expect(ready.analysis).toMatchObject({
      provider: 'slack',
      sourceName: 'Estudio Nube',
      workspaceName: 'Estudio Nube',
      users: 5,
      channels: 5,
      messages: 12,
      threads: 1,
      reactions: 8,
      files: 2,
      filesReferenced: 3,
      filesSkipped: 1,
      skippedMessages: 1,
    })
    expect(ready.analysis.fileSamples).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'bienvenida.png', included: true }),
        expect.objectContaining({ name: 'notas.txt', included: true }),
        expect.objectContaining({
          name: 'presupuesto.pdf',
          included: false,
          reason: 'No está en la subida',
        }),
      ]),
    )
    expect(ready.analysis.warnings.map((warning) => warning.message).join(' ')).toMatch(
      /mensaje de sistema.*respuesta como mensaje normal.*archivo porque sus binarios.*cuenta de bot como miembro/is,
    )
    expect(analysisResponse.body).not.toMatch(/xox[bp]-|password|token/i)

    const started = await startEmpty(app, ready.jobId, {
      name: 'Nombre de reemplazo',
      email: 'ana@estudionube.example',
    })
    expect(started.statusCode, started.body).toBe(201)
    const startBody = started.json() as StartSourceImportResponse
    expect(startBody.result).toMatchObject({
      provider: 'slack',
      workspaceName: 'Estudio Nube',
      users: 5,
      usersCreated: 5,
      channels: 5,
      messages: 12,
      threads: 1,
      reactions: 8,
      files: 2,
      filesSkipped: 1,
      skippedMessages: 1,
    })
    expect(startBody.result.warnings.map((warning) => warning.message).join(' ')).toMatch(
      /No se incluyó 1 archivo.*cuenta de bot como miembro/is,
    )
    expect(startBody.auth?.me.user.email).toBe('ana@estudionube.example')
    expect(startBody.auth?.me.user.name).toBe('Ana Torres')
    expect(startBody.auth?.me.workspaces[0]?.name).toBe('Estudio Nube')

    const client: Client = {
      cookie: cookieFrom(started),
      user: startBody.auth?.me.user ?? ({} as Client['user']),
      workspaceId: startBody.result.workspaceId,
    }
    const boot = await bootstrap(app, client)
    expect(boot.workspace.name).toBe('Estudio Nube')
    expect(boot.channels.map((channel) => channel.name).sort()).toEqual([
      'general',
      'lanzamiento',
      'producto',
    ])
    expect(boot.channels.find((channel) => channel.name === 'lanzamiento')?.kind).toBe('private')
    expect(boot.dms).toHaveLength(2)
    expect(boot.members).toHaveLength(5)
    expect(boot.members.map((member) => member.name).sort()).toEqual([
      'Ana Torres',
      'Avisos',
      'Carla Sin Correo',
      'Luis Gómez',
      'Marta Ruiz',
    ])
    const byName = (name: string) => boot.members.find((member) => member.name === name)
    expect(byName('Ana Torres')).toMatchObject({
      email: 'ana@estudionube.example',
      role: 'owner',
      title: 'Diseñadora',
    })
    expect(byName('Luis Gómez')).toMatchObject({
      email: 'luis@estudionube.example',
      role: 'member',
    })
    expect(byName('Carla Sin Correo')?.email).toMatch(/@slack\.importado\.local$/)
    expect(byName('Avisos')).toMatchObject({
      email: 'avisos@slack.importado.local',
      role: 'member',
      title: 'Bot importado (Slack)',
    })

    const general = generalOf(boot)
    const generalMessages = (
      await api(app, client, 'GET', `/api/channels/${general.id}/messages`)
    ).json() as ChannelMessagesResponse
    expect(generalMessages.messages).toHaveLength(4)
    const root = generalMessages.messages.find(
      (message) => message.author.name === 'Ana Torres' && message.replyCount === 1,
    )
    expect(root?.content).toBe(
      'Hola equipo :wave: **Bienvenidos** a _Nexo_. Revisad #producto y la guía (https://docs.nexo.example/guia).\nCódigo: `npm test` & @Luis.\nMensaje relacionado: #general (mensaje).',
    )
    expect(root?.reactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ emoji: '👍', count: 2 }),
        expect.objectContaining({ emoji: '🎉', count: 1 }),
      ]),
    )
    expect(root?.attachments).toHaveLength(1)
    expect(root?.attachments[0]).toMatchObject({ name: 'bienvenida.png', mime: 'image/png' })
    const rootFile = await api(app, client, 'GET', `/api/files/${root?.attachments[0]?.id}/content`)
    expect(rootFile.statusCode).toBe(200)
    expect(Buffer.compare(rootFile.rawPayload, PNG_1X1)).toBe(0)

    const threadResponse = await api(app, client, 'GET', `/api/messages/${root?.id}/thread`)
    expect(threadResponse.statusCode, threadResponse.body).toBe(200)
    const thread = threadResponse.json() as ThreadResponse
    expect(thread.replies).toHaveLength(1)
    expect(thread.replies[0]).toMatchObject({
      content: '¡Gracias @Ana! Enlace externo (https://ejemplo.org)',
      author: expect.objectContaining({ name: 'Luis Gómez' }),
    })
    expect(thread.replies[0]?.editedAt).toBeTruthy()
    expect(thread.replies[0]?.reactions[0]).toMatchObject({ emoji: '👀', count: 1 })

    const botMessage = generalMessages.messages.find((message) => message.author.name === 'Avisos')
    expect(botMessage?.content).toBe('Despliegue completado :rocket: en #general')
    const notasMessage = generalMessages.messages.find(
      (message) => message.attachments.length === 1 && message.attachments[0]?.name === 'notas.txt',
    )
    expect(notasMessage?.author.name).toBe('Marta Ruiz')
    expect(notasMessage?.content).toBe('Adjunto el acta de la reunión.')
    const notasFile = await api(
      app,
      client,
      'GET',
      `/api/files/${notasMessage?.attachments[0]?.id}/content`,
    )
    expect(notasFile.statusCode).toBe(200)
    expect(notasFile.body).toBe('Acta de la reunión del equipo\n')
    const missingFileMessage = generalMessages.messages.find((message) =>
      message.content.includes('no viene en el ZIP'),
    )
    expect(missingFileMessage?.attachments).toHaveLength(0)

    const producto = boot.channels.find((channel) => channel.name === 'producto')
    if (!producto) throw new Error('Falta #producto.')
    const productoMessages = (
      await api(app, client, 'GET', `/api/channels/${producto.id}/messages`)
    ).json() as ChannelMessagesResponse
    expect(productoMessages.messages).toHaveLength(3)
    expect(productoMessages.messages[0]?.content).toBe(
      'Mensaje de archivo de 2017 con **formato antiguo**.',
    )
    expect(productoMessages.messages[0]?.createdAt.startsWith('2017-')).toBe(true)
    const sprint = productoMessages.messages.find((message) => message.content.includes('Sprint 4'))
    expect(sprint?.content).toBe(
      '**Sprint 4**: @Luis y @Carla revisan el **tablero**.\n> Nota: sin bloqueos.',
    )
    expect(sprint?.reactions[0]).toMatchObject({ emoji: '❤️', count: 1 })
    const orphan = productoMessages.messages.find((message) => message.content.includes('huérfana'))
    expect(orphan?.parentId).toBeNull()
    expect(orphan?.content).toBe('Respuesta huérfana sin mensaje original.')

    const lanzamiento = boot.channels.find((channel) => channel.name === 'lanzamiento')
    if (!lanzamiento) throw new Error('Falta #lanzamiento.')
    expect(lanzamiento.kind).toBe('private')
    const lanzamientoMessages = (
      await api(app, client, 'GET', `/api/channels/${lanzamiento.id}/messages`)
    ).json() as ChannelMessagesResponse
    expect(lanzamientoMessages.messages[0]?.content).toBe(
      'Canal privado listo para el **lanzamiento**.',
    )
    expect(lanzamientoMessages.messages[0]?.reactions[0]).toMatchObject({ emoji: '🚀', count: 2 })

    const dmContents: string[] = []
    for (const dm of boot.dms) {
      const response = await api(app, client, 'GET', `/api/channels/${dm.id}/messages`)
      expect(response.statusCode, response.body).toBe(200)
      for (const message of (response.json() as ChannelMessagesResponse).messages) {
        dmContents.push(message.content)
      }
    }
    expect(dmContents).toEqual(
      expect.arrayContaining([
        'Hola @Luis, ¿viste el canal #lanzamiento?',
        'Sí, lo reviso hoy.',
        '¿Comemos juntos?',
      ]),
    )

    const overview = (
      await api(app, client, 'GET', `/api/workspaces/${client.workspaceId}/admin`)
    ).json() as AdminOverviewResponse
    expect(
      overview.audit.some(
        (entry) => entry.type === 'workspace.imported' && entry.summary.includes('Slack'),
      ),
    ).toBe(true)
    expect(overview.invites.length).toBeGreaterThanOrEqual(1)

    const luisLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'luis@estudionube.example', ...secretField(OWNER_SECRET) },
    })
    expect(luisLogin.statusCode).toBe(401)
    const luisRegisterWithoutInvite = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Luis Gómez',
        email: 'luis@estudionube.example',
        ...secretField(NEW_SECRET),
      },
    })
    expect(luisRegisterWithoutInvite.statusCode).toBe(409)
    expect((luisRegisterWithoutInvite.json() as { code?: string }).code).toBe('IMPORTED_ACCOUNT')
    const anaLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'ana@estudionube.example', ...secretField(OWNER_SECRET) },
    })
    expect(anaLogin.statusCode, anaLogin.body).toBe(200)

    const luis = byName('Luis Gómez')
    const inviteResponse = await api(
      app,
      client,
      'POST',
      `/api/workspaces/${client.workspaceId}/invites`,
      {
        label: 'Acceso para Luis',
        maxUses: 1,
      },
    )
    expect(inviteResponse.statusCode, inviteResponse.body).toBe(201)
    const invite = (inviteResponse.json() as { invite: WorkspaceInvite }).invite
    const claimed = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Luis Gómez',
        email: 'luis@estudionube.example',
        ...secretField(NEW_SECRET),
        inviteCode: invite.code,
      },
    })
    expect(claimed.statusCode, claimed.body).toBe(201)
    const claimedAuth = claimed.json() as AuthResponse
    expect(claimedAuth.me.user.id).toBe(luis?.id)
    expect(claimedAuth.me.workspaces.some((workspace) => workspace.id === client.workspaceId)).toBe(
      true,
    )
    const claimedLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'luis@estudionube.example', ...secretField(NEW_SECRET) },
    })
    expect(claimedLogin.statusCode, claimedLogin.body).toBe(200)
    const overviewAfter = (
      await api(app, client, 'GET', `/api/workspaces/${client.workspaceId}/admin`)
    ).json() as AdminOverviewResponse
    expect(overviewAfter.members).toHaveLength(5)
  })

  it('cancela una importación en curso sin dejar canales ni mensajes a medias', async () => {
    const { app, uploadsDir } = await makeApp('slack-cancel')
    const owner = await register(app, 'Owner', 'owner@cancel.example')
    const largeZip = buildLargeSlackZip()
    const analysisResponse = await analyze(app, {
      provider: 'slack',
      cookie: owner.cookie,
      workspaceId: owner.workspaceId,
      files: [{ filename: 'slack-grande.zip', mime: 'application/zip', data: largeZip }],
    })
    expect(analysisResponse.statusCode, analysisResponse.body).toBe(201)
    const ready = analysisResponse.json() as SourceImportJobStatus
    expect(ready.analysis.channels).toBe(40)
    expect(ready.analysis.messages).toBe(12_000)

    const startPromise = startWorkspace(app, owner, ready.jobId)
    let cancelSent = false
    for (let attempt = 0; attempt < 600; attempt += 1) {
      const statusResponse = await app.inject({
        method: 'GET',
        url: `/api/imports/${ready.jobId}`,
        headers: { cookie: owner.cookie },
      })
      expect(statusResponse.statusCode, statusResponse.body).toBe(200)
      const current = statusResponse.json() as SourceImportJobStatus
      if (current.status === 'running') {
        const cancelResponse = await app.inject({
          method: 'POST',
          url: `/api/imports/${ready.jobId}/cancel`,
          headers: { cookie: owner.cookie },
        })
        expect(cancelResponse.statusCode, cancelResponse.body).toBe(200)
        expect(cancelResponse.json()).toEqual({ cancelled: true })
        cancelSent = true
        break
      }
      if (current.status !== 'ready') break
      await sleep(1)
    }
    const startResponse = await startPromise
    expect(cancelSent).toBe(true)
    expect(startResponse.statusCode, startResponse.body).toBe(409)
    expect((startResponse.json() as { code?: string }).code).toBe('IMPORT_CANCELLED')

    const boot = await bootstrap(app, owner)
    expect(boot.channels.map((channel) => channel.name)).toEqual(['general'])
    const generalMessages = await api(
      app,
      owner,
      'GET',
      `/api/channels/${generalOf(boot).id}/messages`,
    )
    expect((generalMessages.json() as ChannelMessagesResponse).messages).toHaveLength(0)
    const overview = (
      await api(app, owner, 'GET', `/api/workspaces/${owner.workspaceId}/admin`)
    ).json() as AdminOverviewResponse
    expect(overview.audit.some((entry) => entry.type === 'workspace.imported')).toBe(false)
    expect(fs.readdirSync(uploadsDir)).toEqual([])
    const cancelledStatus = await app.inject({
      method: 'GET',
      url: `/api/imports/${ready.jobId}`,
      headers: { cookie: owner.cookie },
    })
    expect((cancelledStatus.json() as SourceImportJobStatus).status).toBe('cancelled')
  })
})

describe('importación desde Discord', () => {
  it('importa un ZIP de DiscordChatExporter en un espacio existente con adjuntos, respuestas citadas, reacciones y avisos', async () => {
    const { app } = await makeApp('discord-admin')
    const owner = await register(app, 'Owner', 'owner@discord.example')
    const analysisResponse = await analyze(app, {
      provider: 'discord',
      cookie: owner.cookie,
      workspaceId: owner.workspaceId,
      files: [{ filename: 'discord-export.zip', mime: 'application/zip', data: discordZip() }],
    })
    expect(analysisResponse.statusCode, analysisResponse.body).toBe(201)
    const ready = analysisResponse.json() as SourceImportJobStatus
    expect(ready.scope).toBe('workspace')
    expect(ready.analysis).toMatchObject({
      provider: 'discord',
      sourceName: 'Comunidad Nexo',
      users: 4,
      channels: 2,
      messages: 7,
      files: 1,
      filesReferenced: 1,
      filesSkipped: 0,
      skippedMessages: 1,
    })
    const analysisWarnings = ready.analysis.warnings.map((warning) => warning.message).join(' ')
    expect(analysisWarnings).toMatch(/canal de foro o hilo de Discord como canal de texto normal/i)
    expect(analysisWarnings).toMatch(/respuesta citada sin el texto original/i)
    expect(analysisWarnings).toMatch(/cuenta de bot como miembro sin acceso/i)
    expect(ready.analysis.fileSamples[0]).toMatchObject({ name: 'captura.png', included: true })

    const startResponse = await startWorkspace(app, owner, ready.jobId)
    expect(startResponse.statusCode, startResponse.body).toBe(201)
    const startBody = startResponse.json() as StartSourceImportResponse
    expect(startBody.result).toMatchObject({
      provider: 'discord',
      workspaceId: owner.workspaceId,
      users: 4,
      usersCreated: 4,
      channels: 2,
      messages: 7,
      reactions: 4,
      files: 1,
      filesSkipped: 0,
      skippedMessages: 1,
    })
    expect(startBody.result.warnings.map((warning) => warning.message).join(' ')).toMatch(
      /renombró 1 canal/i,
    )
    expect(startBody.auth).toBeUndefined()

    const boot = await bootstrap(app, owner)
    expect(boot.channels.map((channel) => channel.name).sort()).toEqual([
      'general',
      'general-2',
      'ideas-y-propuestas',
    ])
    expect(boot.members).toHaveLength(5)
    const overview = (
      await api(app, owner, 'GET', `/api/workspaces/${owner.workspaceId}/admin`)
    ).json() as AdminOverviewResponse
    const importedMembers = overview.members.filter((member) =>
      member.email.endsWith('@discord.importado.local'),
    )
    expect(importedMembers.map((member) => member.name).sort()).toEqual([
      'Diego',
      'Lucía',
      'Marta',
      'Recordatorios',
    ])
    expect(importedMembers.every((member) => member.role === 'member')).toBe(true)
    expect(importedMembers.find((member) => member.name === 'Recordatorios')?.title).toBe(
      'Bot importado (Discord)',
    )

    const importedGeneral = boot.channels.find((channel) => channel.name === 'general-2')
    if (!importedGeneral) throw new Error('Falta #general-2.')
    expect(importedGeneral.description).toBe('Canal general del servidor')
    const generalMessagesResponse = await api(
      app,
      owner,
      'GET',
      `/api/channels/${importedGeneral.id}/messages`,
    )
    expect(generalMessagesResponse.statusCode, generalMessagesResponse.body).toBe(200)
    const messages = (generalMessagesResponse.json() as ChannelMessagesResponse).messages
    expect(messages).toHaveLength(5)
    const hello = messages.find((message) => message.content.includes('Hola **equipo**'))
    expect(hello?.content).toBe(
      "Hola **equipo**, mirad #ideas-y-propuestas y @Diego.\n```js\nconsole.log('hola')\n```",
    )
    expect(hello?.author.name).toBe('Lucía')
    expect(hello?.reactions).toEqual(
      expect.arrayContaining([expect.objectContaining({ emoji: '🎉', count: 2 })]),
    )
    expect(hello?.attachments).toHaveLength(1)
    expect(hello?.attachments[0]).toMatchObject({ name: 'captura.png', mime: 'image/png' })
    const attachment = await api(
      app,
      owner,
      'GET',
      `/api/files/${hello?.attachments[0]?.id}/content`,
    )
    expect(attachment.statusCode).toBe(200)
    expect(Buffer.compare(attachment.rawPayload, PNG_1X1)).toBe(0)

    const reply = messages.find((message) => message.content.includes('Totalmente de acuerdo'))
    expect(reply?.author.name).toBe('Diego')
    expect(
      reply?.content.startsWith(
        '> **Lucía:** Hola **equipo**, mirad #ideas-y-propuestas y @Diego.',
      ),
    ).toBe(true)
    expect(
      reply?.content.endsWith('\n\nTotalmente de acuerdo, https://nexo.example es rápido.'),
    ).toBe(true)
    expect(reply?.reactions[0]).toMatchObject({ emoji: '👍', count: 1 })

    const bot = messages.find((message) => message.author.name === 'Recordatorios')
    expect(bot?.author.title).toBe('Bot importado (Discord)')
    expect(bot?.content).toBe('**Recordatorio:** revisad el calendario :nexo:.')

    const old = messages.find((message) => message.content.startsWith('Mensaje antiguo'))
    expect(old?.content).toBe(
      'Mensaje antiguo con documentación (https://docs.nexo.example) y _énfasis_.',
    )
    expect(old?.createdAt.startsWith('2017-')).toBe(true)
    const missingQuote = messages.find((message) => message.content.includes('no está exportado'))
    expect(
      missingQuote?.content.startsWith(
        '> En respuesta a un mensaje que no está en la exportación.',
      ),
    ).toBe(true)

    const forum = boot.channels.find((channel) => channel.name === 'ideas-y-propuestas')
    if (!forum) throw new Error('Falta #ideas-y-propuestas.')
    expect(forum.description).toBe('Propuestas de la comunidad')
    const forumMessages = (
      (
        await api(app, owner, 'GET', `/api/channels/${forum.id}/messages`)
      ).json() as ChannelMessagesResponse
    ).messages
    expect(forumMessages).toHaveLength(2)
    const idea = forumMessages.find((message) => message.content.includes('Nueva idea'))
    expect(idea?.content).toBe('Nueva idea: **modo oscuro** para el foro.')
    expect(idea?.author.name).toBe('Marta')
    expect(idea?.reactions[0]).toMatchObject({ emoji: ':estrella:', count: 1 })
    const forumReply = forumMessages.find((message) => message.content.includes('Me encanta'))
    expect(forumReply?.content).toBe(
      '> **Marta:** Nueva idea: **modo oscuro** para el foro.\n\nMe encanta la idea.',
    )

    const lucia = importedMembers.find((member) => member.name === 'Lucía')
    if (!lucia) throw new Error('Falta Lucía.')
    const luciaLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: lucia.email, ...secretField(OWNER_SECRET) },
    })
    expect(luciaLogin.statusCode).toBe(401)

    const inviteResponse = await api(
      app,
      owner,
      'POST',
      `/api/workspaces/${owner.workspaceId}/invites`,
      {
        label: 'Bob',
        maxUses: 1,
      },
    )
    const invite = (inviteResponse.json() as { invite: WorkspaceInvite }).invite
    const member = await register(app, 'Bob', 'bob@discord.example', invite.code)
    expect(member.workspaceId).toBe(owner.workspaceId)
    const forbiddenAnalyze = await analyze(app, {
      provider: 'discord',
      cookie: member.cookie,
      workspaceId: owner.workspaceId,
      files: [{ filename: 'discord-export.zip', mime: 'application/zip', data: discordZip() }],
    })
    expect(forbiddenAnalyze.statusCode).toBe(403)
    const emptyAnalyze = await analyze(app, {
      provider: 'discord',
      files: [
        { filename: 'discord-general.json', mime: 'application/json', data: discordGeneral() },
      ],
    })
    expect(emptyAnalyze.statusCode).toBe(409)
    expect((emptyAnalyze.json() as { code?: string }).code).toBe('NOT_EMPTY')

    const secondStart = await startWorkspace(app, owner, ready.jobId)
    expect(secondStart.statusCode).toBe(409)
  })

  it('importa varios JSON sueltos en una instalación vacía con una cuenta de propietario nueva', async () => {
    const { app } = await makeApp('discord-empty')
    const analysisResponse = await analyze(app, {
      provider: 'discord',
      files: [
        { filename: 'discord-general.json', mime: 'application/json', data: discordGeneral() },
        { filename: 'discord-foro.json', mime: 'application/json', data: discordForo() },
      ],
    })
    expect(analysisResponse.statusCode, analysisResponse.body).toBe(201)
    const ready = analysisResponse.json() as SourceImportJobStatus
    expect(ready.analysis).toMatchObject({
      sourceName: 'Comunidad Nexo',
      users: 4,
      channels: 2,
      messages: 7,
      files: 0,
      filesReferenced: 1,
      filesSkipped: 1,
    })
    expect(ready.analysis.warnings.map((warning) => warning.message).join(' ')).toMatch(
      /No se incluyó 1 archivo porque sus binarios no estaban dentro del ZIP/,
    )

    const started = await startEmpty(app, ready.jobId, {
      name: 'Nueva Propietaria',
      email: 'nueva@nexo.example',
    })
    expect(started.statusCode, started.body).toBe(201)
    const startBody = started.json() as StartSourceImportResponse
    expect(startBody.result).toMatchObject({
      provider: 'discord',
      workspaceName: 'Comunidad Nexo',
      users: 4,
      usersCreated: 4,
      channels: 2,
      messages: 7,
      files: 0,
      filesSkipped: 1,
    })
    expect(startBody.auth?.me.user).toMatchObject({
      name: 'Nueva Propietaria',
      email: 'nueva@nexo.example',
    })
    const client: Client = {
      cookie: cookieFrom(started),
      user: startBody.auth?.me.user ?? ({} as Client['user']),
      workspaceId: startBody.result.workspaceId,
    }
    const boot = await bootstrap(app, client)
    expect(boot.channels.map((channel) => channel.name).sort()).toEqual([
      'general',
      'ideas-y-propuestas',
    ])
    expect(boot.members).toHaveLength(5)
    expect(boot.members.find((member) => member.email === 'nueva@nexo.example')?.role).toBe('owner')
    const general = boot.channels.find((channel) => channel.name === 'general')
    if (!general) throw new Error('Falta #general.')
    const messages = (
      (
        await api(app, client, 'GET', `/api/channels/${general.id}/messages`)
      ).json() as ChannelMessagesResponse
    ).messages
    expect(messages).toHaveLength(5)
    const withAttachment = messages.find((message) => message.content.includes('Hola **equipo**'))
    expect(withAttachment?.attachments).toHaveLength(0)
    expect(startBody.result.warnings.map((warning) => warning.message).join(' ')).toMatch(
      /No se incluyó 1 archivo/,
    )

    const again = await analyze(app, {
      provider: 'discord',
      files: [
        { filename: 'discord-general.json', mime: 'application/json', data: discordGeneral() },
      ],
    })
    expect(again.statusCode).toBe(409)
  })
})

describe('rechazo de exportaciones inválidas y límites', () => {
  it('rechaza ZIP corruptos, rutas maliciosas, JSON inválidos y bombas sin tocar la instalación', async () => {
    const { app, uploadsDir, dataDir } = await makeApp('source-invalid')
    const available = async () => {
      const response = await app.inject({ method: 'GET', url: '/api/import/available' })
      return (response.json() as ImportAvailabilityResponse).available
    }
    expect(await available()).toBe(true)

    const notZip = await analyze(app, {
      provider: 'slack',
      files: [
        {
          filename: 'slack-export.zip',
          mime: 'application/zip',
          data: Buffer.from('esto no es un zip'),
        },
      ],
    })
    expect(notZip.statusCode).toBe(400)
    expect(notZip.json().error).toMatch(/ZIP|válido|incompleto/i)

    const notSlack = await analyze(app, {
      provider: 'slack',
      files: [
        {
          filename: 'slack-export.zip',
          mime: 'application/zip',
          data: buildTestZip([{ name: 'hola.txt', data: Buffer.from('hola') }]),
        },
      ],
    })
    expect(notSlack.statusCode).toBe(400)
    expect(notSlack.json().error).toMatch(/exportación estándar de Slack/i)

    const traversal = await analyze(app, {
      provider: 'slack',
      files: [
        {
          filename: 'slack-export.zip',
          mime: 'application/zip',
          data: buildTestZip([{ name: '../evil-source.txt', data: Buffer.from('malicioso') }]),
        },
      ],
    })
    expect(traversal.statusCode).toBe(400)
    expect(traversal.json().error).toMatch(/ruta|ZIP/i)
    expect(fs.existsSync(path.join(dataDir, 'evil-source.txt'))).toBe(false)
    expect(fs.existsSync(path.join(dataDir, '..', 'evil-source.txt'))).toBe(false)

    const bomb = await analyze(app, {
      provider: 'slack',
      files: [
        {
          filename: 'slack-export.zip',
          mime: 'application/zip',
          data: buildTestZip([
            {
              name: 'users.json',
              data: Buffer.from('x'),
              compress: true,
              declaredUncompressedSize: 200 * 1024 * 1024,
              declaredCompressedSize: 1,
            },
          ]),
        },
      ],
    })
    expect(bomb.statusCode).toBe(400)
    expect(bomb.json().error).toMatch(/ZIP|entrada.*demasiado grande|límite/i)

    const wrongExtension = await analyze(app, {
      provider: 'slack',
      files: [{ filename: 'slack.json', mime: 'application/json', data: Buffer.from('{}') }],
    })
    expect(wrongExtension.statusCode).toBe(400)
    expect(wrongExtension.json().error).toMatch(/ZIP/i)

    const invalidDiscord = await analyze(app, {
      provider: 'discord',
      files: [{ filename: 'canal.json', mime: 'application/json', data: Buffer.from('{"foo":1}') }],
    })
    expect(invalidDiscord.statusCode).toBe(400)
    expect(invalidDiscord.json().error).toMatch(/DiscordChatExporter|channel o messages/i)

    const brokenDiscord = await analyze(app, {
      provider: 'discord',
      files: [{ filename: 'canal.json', mime: 'application/json', data: Buffer.from('{roto') }],
    })
    expect(brokenDiscord.statusCode).toBe(400)
    expect(brokenDiscord.json().error).toMatch(/no es JSON válido/i)

    const corruptDiscordZip = await analyze(app, {
      provider: 'discord',
      files: [
        {
          filename: 'discord-export.zip',
          mime: 'application/zip',
          data: Buffer.from('esto tampoco es un zip'),
        },
      ],
    })
    expect(corruptDiscordZip.statusCode).toBe(400)
    expect(corruptDiscordZip.json().error).toMatch(/ZIP|válido|incompleto/i)

    const maliciousDiscordZip = await analyze(app, {
      provider: 'discord',
      files: [
        {
          filename: 'discord-export.zip',
          mime: 'application/zip',
          data: buildTestZip([{ name: '/tmp/evil.json', data: Buffer.from('{}') }]),
        },
      ],
    })
    expect(maliciousDiscordZip.statusCode).toBe(400)
    expect(maliciousDiscordZip.json().error).toMatch(/ruta absoluta|ZIP/i)

    expect(await available()).toBe(true)
    expect(fs.readdirSync(uploadsDir)).toEqual([])
    const fakeStart = await app.inject({
      method: 'POST',
      url: '/api/imports/no-existe/start',
      payload: { name: 'X', email: 'x@example.com', ...secretField(OWNER_SECRET) },
    })
    expect(fakeStart.statusCode).toBe(404)
  })

  it('omite adjuntos que superan 10 MB, avisa del motivo y permite cancelar antes de empezar', async () => {
    const { app, uploadsDir } = await makeApp('source-limits')
    const hugeData = Buffer.alloc(FILE_MAX_BYTES + 1, 0x61)
    const slackWithHugeFile = buildTestZip([
      {
        name: 'team.json',
        data: Buffer.from(JSON.stringify({ name: 'Limites SL' })),
      },
      {
        name: 'users.json',
        data: Buffer.from(
          JSON.stringify([
            {
              id: 'U01',
              name: 'ana',
              real_name: 'Ana Limites',
              profile: { display_name: 'Ana', email: 'ana@limites.example' },
            },
          ]),
        ),
      },
      {
        name: 'channels.json',
        data: Buffer.from(
          JSON.stringify([{ id: 'C01', name: 'general', created: 1714521600, creator: 'U01' }]),
        ),
      },
      {
        name: 'general/2024-05-01.json',
        data: Buffer.from(
          JSON.stringify([
            {
              type: 'message',
              user: 'U01',
              text: 'Mensaje con archivo gigante.',
              ts: '1714550400.000100',
              files: [
                {
                  id: 'F99',
                  name: 'grande.bin',
                  mimetype: 'application/octet-stream',
                  size: hugeData.length,
                },
              ],
            },
          ]),
        ),
      },
      {
        name: 'files/F99/grande.bin',
        data: hugeData,
        compress: true,
      },
    ])
    const analysisResponse = await analyze(app, {
      provider: 'slack',
      files: [{ filename: 'slack-limites.zip', mime: 'application/zip', data: slackWithHugeFile }],
    })
    expect(analysisResponse.statusCode, analysisResponse.body).toBe(201)
    const ready = analysisResponse.json() as SourceImportJobStatus
    expect(ready.analysis).toMatchObject({
      sourceName: 'Limites SL',
      users: 1,
      channels: 1,
      messages: 1,
      files: 0,
      filesReferenced: 1,
      filesSkipped: 1,
    })
    expect(ready.analysis.fileSamples[0]).toMatchObject({
      name: 'grande.bin',
      included: false,
      reason: 'Supera los 10 MB por archivo',
    })
    expect(ready.analysis.warnings.map((warning) => warning.message).join(' ')).toMatch(
      /Se omitió 1 archivo por superar el límite de 10 MB/,
    )

    const cancelResponse = await app.inject({
      method: 'POST',
      url: `/api/imports/${ready.jobId}/cancel`,
    })
    expect(cancelResponse.statusCode, cancelResponse.body).toBe(200)
    expect(cancelResponse.json()).toEqual({ cancelled: true })
    const startAfterCancel = await startEmpty(app, ready.jobId, {
      name: 'Ana',
      email: 'ana@limites.example',
    })
    expect(startAfterCancel.statusCode).toBe(409)
    expect(fs.readdirSync(uploadsDir)).toEqual([])
    const available = await app.inject({ method: 'GET', url: '/api/import/available' })
    expect((available.json() as ImportAvailabilityResponse).available).toBe(true)
  })
})
