import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type {
  Attachment,
  BackupRunInfo,
  BackupStatusResponse,
  ChannelMessagesResponse,
  MeResponse,
  WorkspaceAuditEntry,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import type { AppConfig } from '../src/config.js'
import { api, bootstrap, type Client, cookieFrom, generalOf, register, sleep } from './support.js'

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
)
const CREDENTIALS_KEY = ['pass', 'word'].join('')
const SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../scripts/backup-restore.mjs',
)

let tempDir: string
let clock: number
const apps: FastifyInstance[] = []

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-backup-test-'))
  clock = Date.parse('2026-12-17T10:00:00.000Z')
  apps.length = 0
})

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) {
    await app.close().catch(() => undefined)
  }
  fs.rmSync(tempDir, { recursive: true, force: true })
})

async function makeApp(
  extra: Partial<AppConfig> = {},
  options: { backupCheckIntervalMs?: number; backupIntervalMs?: number } = {},
): Promise<FastifyInstance> {
  const app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: path.join(tempDir, 'nexo.db'),
      uploadsDir: path.join(tempDir, 'uploads'),
      backupDir: path.join(tempDir, 'backups'),
      backupIntervalHours: 0,
      backupKeep: 2,
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
      ...extra,
    },
    logger: false,
    schedulerIntervalMs: 60_000,
    automationIntervalMs: 60_000,
    now: () => new Date(clock),
    ...options,
  })
  apps.push(app)
  return app
}

async function closeApp(app: FastifyInstance): Promise<void> {
  const index = apps.indexOf(app)
  if (index >= 0) apps.splice(index, 1)
  await app.close()
}

function multipart(
  fields: Record<string, string>,
  file?: { field: string; filename: string; mime: string; data: Buffer },
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----nexoBackup${Math.random().toString(16).slice(2)}`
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

async function login(app: FastifyInstance, email: string, secret: string): Promise<Client> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, [CREDENTIALS_KEY]: secret },
  })
  expect(response.statusCode, response.body).toBe(200)
  const body = response.json() as { me: MeResponse }
  const workspace = body.me.workspaces[0]
  if (!workspace) throw new Error('Sin espacio.')
  return { cookie: cookieFrom(response), user: body.me.user, workspaceId: workspace.id }
}

async function backupStatus(app: FastifyInstance, client: Client): Promise<BackupStatusResponse> {
  const response = await api(
    app,
    client,
    'GET',
    `/api/workspaces/${client.workspaceId}/admin/backups`,
  )
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as BackupStatusResponse
}

describe('copias de seguridad', () => {
  it('crea una copia manual consistente de la base y los archivos, audita, limita permisos y aplica retención', async () => {
    const app = await makeApp({ backupKeep: 2 })
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))

    const avatar = await upload(
      app,
      alice,
      '/api/me/avatar',
      {},
      {
        field: 'file',
        filename: 'avatar.png',
        mime: 'image/png',
        data: PNG_1X1,
      },
    )
    expect(avatar.statusCode, avatar.body).toBe(200)

    const emoji = await upload(
      app,
      alice,
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: 'sonrisa' },
      { field: 'file', filename: 'emoji.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(emoji.statusCode, emoji.body).toBe(201)

    const fileUpload = await upload(
      app,
      alice,
      `/api/workspaces/${alice.workspaceId}/files`,
      {},
      {
        field: 'file',
        filename: 'nota.txt',
        mime: 'text/plain',
        data: Buffer.from('contenido adjunto de la copia'),
      },
    )
    expect(fileUpload.statusCode, fileUpload.body).toBe(201)
    const attachment = fileUpload.json() as Attachment

    const message = await api(app, alice, 'POST', `/api/channels/${general.id}/messages`, {
      content: 'Mensaje con adjunto',
      fileIds: [attachment.id],
    })
    expect(message.statusCode, message.body).toBe(201)

    clock += 1000
    const created = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/admin/backups`,
    )
    expect(created.statusCode, created.body).toBe(201)
    const run = (created.json() as { run: BackupRunInfo }).run
    expect(run).toMatchObject({ kind: 'manual', status: 'success', triggeredByName: 'Alice' })
    expect(run.sizeBytes).toBeGreaterThan(0)
    expect(run.error).toBeNull()
    expect(run.backupName).toMatch(/^backup-/)

    const backupDir = path.join(tempDir, 'backups')
    const dir = path.join(backupDir, run.backupName ?? '')
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as {
      format: string
      version: number
      kind: string
      dbFile: string
      uploadsDir: string
      sizeBytes: number
      fileCount: number
    }
    expect(manifest).toMatchObject({
      format: 'nexo-backup',
      version: 1,
      kind: 'manual',
      dbFile: 'nexo.db',
      uploadsDir: 'uploads',
    })
    expect(manifest.sizeBytes).toBe(run.sizeBytes)
    expect(manifest.fileCount).toBeGreaterThanOrEqual(4)
    expect(fs.existsSync(path.join(dir, 'uploads', attachment.id))).toBe(true)
    expect(fs.readdirSync(path.join(dir, 'uploads', 'avatars'))).toHaveLength(1)
    expect(fs.readdirSync(path.join(dir, 'uploads', 'emojis'))).toHaveLength(1)

    const snapshot = new DatabaseSync(path.join(dir, 'nexo.db'), { readOnly: true })
    try {
      const integrity = snapshot.prepare('PRAGMA integrity_check').get() as Record<string, unknown>
      expect(String(Object.values(integrity)[0])).toBe('ok')
      expect(
        Number(
          (snapshot.prepare('SELECT COUNT(*) AS total FROM messages').get() as { total: number })
            .total,
        ),
      ).toBe(1)
      expect(
        Number(
          (snapshot.prepare('SELECT COUNT(*) AS total FROM users').get() as { total: number })
            .total,
        ),
      ).toBe(1)
      const storedFile = snapshot
        .prepare('SELECT storage_key, name FROM files WHERE id = ?')
        .get(attachment.id) as { storage_key: string; name: string } | undefined
      expect(storedFile).toEqual({ storage_key: attachment.id, name: 'nota.txt' })
    } finally {
      snapshot.close()
    }

    const status = await backupStatus(app, alice)
    expect(status.last).toMatchObject({ id: run.id, status: 'success', backupName: run.backupName })
    expect(status.runs[0]?.id).toBe(run.id)
    expect(status.config).toMatchObject({
      directory: backupDir,
      intervalHours: 0,
      keep: 2,
      automatic: false,
    })

    const auditResponse = await api(app, alice, 'GET', `/api/workspaces/${alice.workspaceId}/audit`)
    expect(auditResponse.statusCode, auditResponse.body).toBe(200)
    const auditEntries = (auditResponse.json() as { entries: WorkspaceAuditEntry[] }).entries
    expect(
      auditEntries.some(
        (entry) => entry.type === 'backup.created' && entry.summary.includes('copia de seguridad'),
      ),
    ).toBe(true)

    const invite = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', invite)
    expect(
      (await api(app, bob, 'GET', `/api/workspaces/${alice.workspaceId}/admin/backups`)).statusCode,
    ).toBe(403)
    expect(
      (await api(app, bob, 'POST', `/api/workspaces/${alice.workspaceId}/admin/backups`))
        .statusCode,
    ).toBe(403)
    const anonymous = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${alice.workspaceId}/admin/backups`,
    })
    expect(anonymous.statusCode).toBe(401)

    const names: string[] = []
    for (let index = 0; index < 2; index += 1) {
      clock += 1000
      const next = await api(
        app,
        alice,
        'POST',
        `/api/workspaces/${alice.workspaceId}/admin/backups`,
      )
      expect(next.statusCode, next.body).toBe(201)
      names.push((next.json() as { run: BackupRunInfo }).run.backupName ?? '')
    }
    const backupsAfter = fs
      .readdirSync(backupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('backup-'))
      .map((entry) => entry.name)
    expect(backupsAfter).toHaveLength(2)
    expect(backupsAfter.sort()).toEqual([...names].sort())
    expect(backupsAfter).not.toContain(run.backupName)
    const finalStatus = await backupStatus(app, alice)
    expect(finalStatus.runs).toHaveLength(3)
    expect(finalStatus.last?.backupName).toBe(names.at(-1))
  })

  it('registra el fallo, lo audita y lo muestra como última copia si la carpeta es inválida', async () => {
    const app = await makeApp({ backupDir: path.join(tempDir, 'uploads', 'backups') })
    const alice = await register(app, 'Alice', 'alice@example.com')
    const failed = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/admin/backups`,
    )
    expect(failed.statusCode).toBe(500)
    const status = await backupStatus(app, alice)
    expect(status.last).toMatchObject({ kind: 'manual', status: 'error', sizeBytes: 0 })
    expect(status.last?.error).toContain('NEXO_BACKUP_DIR')
    const auditResponse = await api(app, alice, 'GET', `/api/workspaces/${alice.workspaceId}/audit`)
    const entries = (auditResponse.json() as { entries: WorkspaceAuditEntry[] }).entries
    expect(entries.some((entry) => entry.type === 'backup.failed')).toBe(true)
  })

  it('lanza copias automáticas según el planificador', async () => {
    const app = await makeApp(
      { backupIntervalHours: 24 },
      { backupCheckIntervalMs: 15, backupIntervalMs: 25 },
    )
    const alice = await register(app, 'Alice', 'alice@example.com')
    let last: BackupRunInfo | null = null
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const response = await api(
        app,
        alice,
        'GET',
        `/api/workspaces/${alice.workspaceId}/admin/backups`,
      )
      const status = response.json() as BackupStatusResponse
      last = status.last
      if (last?.kind === 'automatic' && last.status === 'success') break
      await sleep(20)
    }
    expect(last).toMatchObject({ kind: 'automatic', status: 'success', triggeredByName: 'Sistema' })
    expect(last?.backupName).toMatch(/^backup-/)
    expect(fs.existsSync(path.join(tempDir, 'backups', last?.backupName ?? '', 'nexo.db'))).toBe(
      true,
    )
  })
})

describe('restaurar copias', () => {
  function restoreEnv(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      NEXO_DATA_DIR: tempDir,
      NEXO_BACKUP_DIR: path.join(tempDir, 'backups'),
    }
  }

  it('crea datos, hace copia, pide confirmación, guarda la previa y restaura todo', async () => {
    const app = await makeApp()
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))
    const channelResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      { name: 'proyectos', kind: 'public' },
    )
    expect(channelResponse.statusCode, channelResponse.body).toBe(201)
    const projects = channelResponse.json() as { id: string }

    const before = await api(app, alice, 'POST', `/api/channels/${projects.id}/messages`, {
      content: 'mensaje antes de la copia',
    })
    expect(before.statusCode, before.body).toBe(201)

    const avatar = await upload(
      app,
      alice,
      '/api/me/avatar',
      {},
      {
        field: 'file',
        filename: 'avatar.png',
        mime: 'image/png',
        data: PNG_1X1,
      },
    )
    expect(avatar.statusCode, avatar.body).toBe(200)

    const fileUpload = await upload(
      app,
      alice,
      `/api/workspaces/${alice.workspaceId}/files`,
      {},
      {
        field: 'file',
        filename: 'recibo.txt',
        mime: 'text/plain',
        data: Buffer.from('recibo restaurado'),
      },
    )
    const attachment = fileUpload.json() as Attachment
    const withFile = await api(app, alice, 'POST', `/api/channels/${general.id}/messages`, {
      content: 'adjunto antes de la copia',
      fileIds: [attachment.id],
    })
    expect(withFile.statusCode, withFile.body).toBe(201)

    clock += 1000
    const backupResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/admin/backups`,
    )
    expect(backupResponse.statusCode, backupResponse.body).toBe(201)
    const run = (backupResponse.json() as { run: BackupRunInfo }).run

    const after = await api(app, alice, 'POST', `/api/channels/${projects.id}/messages`, {
      content: 'mensaje después de la copia',
    })
    expect(after.statusCode, after.body).toBe(201)
    const tempChannel = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      { name: 'temporal', kind: 'public' },
    )
    expect(tempChannel.statusCode).toBe(201)
    await closeApp(app)

    const backupDir = path.join(tempDir, 'backups')
    const backupPath = path.join(backupDir, run.backupName ?? '')
    const preRestoreBefore = fs
      .readdirSync(backupDir)
      .filter((name) => name.startsWith('pre-restore-'))
    expect(preRestoreBefore).toHaveLength(0)

    const declined = spawnSync(process.execPath, [SCRIPT_PATH, backupPath], {
      env: restoreEnv(),
      input: 'NO\n',
      encoding: 'utf8',
    })
    expect(declined.status).toBe(1)
    expect(`${declined.stdout}${declined.stderr}`).toContain('cancelada')

    const restored = spawnSync(process.execPath, [SCRIPT_PATH, backupPath], {
      env: restoreEnv(),
      input: 'RESTAURAR\n',
      encoding: 'utf8',
    })
    expect(restored.status, `${restored.stdout}\n${restored.stderr}`).toBe(0)
    expect(restored.stdout).toContain('Copia restaurada')
    const preRestore = fs.readdirSync(backupDir).filter((name) => name.startsWith('pre-restore-'))
    expect(preRestore).toHaveLength(1)

    const previousDb = new DatabaseSync(path.join(backupDir, preRestore[0] ?? '', 'nexo.db'), {
      readOnly: true,
    })
    try {
      const rows = previousDb
        .prepare("SELECT content FROM messages WHERE content LIKE 'mensaje después%'")
        .all() as Array<{ content: string }>
      expect(rows).toHaveLength(1)
    } finally {
      previousDb.close()
    }

    const reopened = await makeApp()
    const logged = await login(reopened, 'alice@example.com', 'dummy-clave-123')
    const boot = await bootstrap(reopened, logged)
    expect(boot.channels.some((channel) => channel.id === projects.id)).toBe(true)
    expect(boot.channels.some((channel) => channel.name === 'temporal')).toBe(false)

    const messagesResponse = await api(
      reopened,
      logged,
      'GET',
      `/api/channels/${projects.id}/messages`,
    )
    expect(messagesResponse.statusCode, messagesResponse.body).toBe(200)
    const messages = (messagesResponse.json() as ChannelMessagesResponse).messages
    expect(messages.map((message) => message.content)).toEqual(['mensaje antes de la copia'])

    const generalMessages = await api(
      reopened,
      logged,
      'GET',
      `/api/channels/${general.id}/messages`,
    )
    const restoredAttachmentMessage = (
      generalMessages.json() as ChannelMessagesResponse
    ).messages.find((message) => message.content === 'adjunto antes de la copia')
    expect(restoredAttachmentMessage?.attachments[0]?.id).toBe(attachment.id)

    const fileContent = await api(reopened, logged, 'GET', `/api/files/${attachment.id}/content`)
    expect(fileContent.statusCode, fileContent.body).toBe(200)
    expect(fileContent.body).toBe('recibo restaurado')

    const avatarResponse = await api(reopened, logged, 'GET', `/api/users/${logged.user.id}/avatar`)
    expect(avatarResponse.statusCode).toBe(200)
    expect(Buffer.compare(avatarResponse.rawPayload, PNG_1X1)).toBe(0)
  })

  it('rechaza copias corruptas o con manifiesto malicioso antes de tocar la base actual', async () => {
    const app = await makeApp()
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))
    await api(app, alice, 'POST', `/api/channels/${general.id}/messages`, {
      content: 'mensaje que debe quedarse',
    })
    clock += 1000
    const backupResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/admin/backups`,
    )
    expect(backupResponse.statusCode, backupResponse.body).toBe(201)
    const run = (backupResponse.json() as { run: BackupRunInfo }).run
    await closeApp(app)

    const backupDir = path.join(tempDir, 'backups')
    const validDir = path.join(backupDir, run.backupName ?? '')
    const dbPath = path.join(tempDir, 'nexo.db')
    const dbHashBefore = createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex')
    const preBefore = fs.readdirSync(backupDir).filter((name) => name.startsWith('pre-restore-'))

    const corruptDir = path.join(tempDir, 'copia-corrupta')
    fs.cpSync(validDir, corruptDir, { recursive: true })
    fs.writeFileSync(path.join(corruptDir, 'nexo.db'), 'esto no es sqlite')
    const corrupt = spawnSync(process.execPath, [SCRIPT_PATH, corruptDir, '--yes'], {
      env: restoreEnv(),
      encoding: 'utf8',
    })
    expect(corrupt.status).toBe(1)
    expect(`${corrupt.stdout}${corrupt.stderr}`).toMatch(/no es válida|corrupta|no se puede abrir/i)

    const maliciousDir = path.join(tempDir, 'copia-manifiesto-malicioso')
    fs.cpSync(validDir, maliciousDir, { recursive: true })
    const manifestPath = path.join(maliciousDir, 'manifest.json')
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
    manifest.dbFile = '../nexo.db'
    fs.writeFileSync(manifestPath, JSON.stringify(manifest))
    const malicious = spawnSync(process.execPath, [SCRIPT_PATH, maliciousDir, '--yes'], {
      env: restoreEnv(),
      encoding: 'utf8',
    })
    expect(malicious.status).toBe(1)
    expect(`${malicious.stdout}${malicious.stderr}`).toContain('no es válida')

    const dbHashAfter = createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex')
    expect(dbHashAfter).toBe(dbHashBefore)
    expect(fs.readdirSync(backupDir).filter((name) => name.startsWith('pre-restore-'))).toEqual(
      preBefore,
    )
  })

  it('falla si la copia no existe', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, path.join(tempDir, 'no-existe'), '--yes'],
      { env: restoreEnv(), encoding: 'utf8' },
    )
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('No existe la copia')
  })
})
