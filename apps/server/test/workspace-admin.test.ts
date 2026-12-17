import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  type AdminOverviewResponse,
  AVATAR_MAX_BYTES,
  type BootstrapResponse,
  type ChannelMessagesResponse,
  type ChannelSummary,
  type CustomEmoji,
  type InviteInfo,
  type MeResponse,
  type WorkspaceInvite,
} from '@nexo/shared'
import type { FastifyInstance, InjectOptions } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import {
  api,
  bootstrap,
  type Client,
  cookieFrom,
  generalOf,
  register,
  WsClient,
} from './support.js'

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
)

let app: FastifyInstance
let tempDir: string
let clock: number

beforeEach(async () => {
  clock = Date.now()
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-admin-test-'))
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
    now: () => new Date(clock),
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

interface MultipartFile {
  field: string
  filename: string
  mime: string
  data: Buffer
}

function multipart(
  fields: Record<string, string>,
  file?: MultipartFile,
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----nexo${Math.random().toString(16).slice(2)}`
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
  client: Client,
  method: InjectOptions['method'],
  url: string,
  fields: Record<string, string>,
  file?: MultipartFile,
) {
  const body = multipart(fields, file)
  return app.inject({
    method,
    url,
    headers: { cookie: client.cookie, ...body.headers },
    payload: body.payload,
  })
}

async function setup() {
  const alice = await register(app, 'Alice', 'alice@example.com')
  const invite = (await bootstrap(app, alice)).workspace.inviteCode
  const bob = await register(app, 'Bob', 'bob@example.com', invite)
  const carol = await register(app, 'Carol', 'carol@example.com', invite)
  const dave = await register(app, 'Dave', 'dave@example.com', invite)
  const general = generalOf(await bootstrap(app, alice))
  return { alice, bob, carol, dave, general, invite }
}

async function createChannel(
  client: Client,
  name: string,
  kind: 'public' | 'private' = 'public',
  channelType: 'chat' | 'forum' = 'chat',
): Promise<ChannelSummary> {
  const response = await api(
    app,
    client,
    'POST',
    `/api/workspaces/${client.workspaceId}/channels`,
    {
      name,
      kind,
      channelType,
    },
  )
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as ChannelSummary
}

async function adminOverview(client: Client): Promise<AdminOverviewResponse> {
  const response = await api(app, client, 'GET', `/api/workspaces/${client.workspaceId}/admin`)
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as AdminOverviewResponse
}

async function sendMessage(client: Client, channelId: string, content: string) {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/messages`, {
    content,
  })
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as { id: string; content: string; reactions: unknown[] }
}

async function me(client: Client): Promise<MeResponse> {
  const response = await api(app, client, 'GET', '/api/me')
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as MeResponse
}

describe('ajustes del espacio, permisos y auditoría', () => {
  it('solo owner/admin cambian ajustes, todo queda auditado y la política de canales se respeta', async () => {
    const { alice, bob, general } = await setup()

    for (const attempt of [
      api(app, bob, 'GET', `/api/workspaces/${alice.workspaceId}/admin`),
      api(app, bob, 'PATCH', `/api/workspaces/${alice.workspaceId}`, { name: 'Otro' }),
      api(app, bob, 'POST', `/api/workspaces/${alice.workspaceId}/invites`, {}),
      api(app, bob, 'POST', `/api/channels/${general.id}/archive`),
    ]) {
      expect((await attempt).statusCode).toBe(403)
    }

    const patch = await api(app, alice, 'PATCH', `/api/workspaces/${alice.workspaceId}`, {
      name: 'Estudio Nexo',
      description: 'Diseño y producto',
      color: '#AA3366',
      allowMemberChannelCreation: false,
    })
    expect(patch.statusCode, patch.body).toBe(200)
    const { workspace } = patch.json() as {
      workspace: BootstrapResponse['workspace']
    }
    expect(workspace).toMatchObject({
      name: 'Estudio Nexo',
      description: 'Diseño y producto',
      color: '#aa3366',
      allowMemberChannelCreation: false,
    })
    const boot = await bootstrap(app, bob)
    expect(boot.workspace.name).toBe('Estudio Nexo')
    expect(boot.workspace.allowMemberChannelCreation).toBe(false)

    const overview = await adminOverview(alice)
    const types = overview.audit.map((entry) => entry.type)
    expect(types).toEqual(
      expect.arrayContaining([
        'workspace.name',
        'workspace.description',
        'workspace.color',
        'workspace.channel_policy',
      ]),
    )
    for (const entry of overview.audit.filter((item) => item.type.startsWith('workspace.'))) {
      expect(entry.actorName).toBe('Alice')
      expect(entry.workspaceId).toBe(alice.workspaceId)
    }
    expect(overview.audit.find((entry) => entry.type === 'workspace.color')?.summary).toContain(
      '#aa3366',
    )

    const invalid = await api(app, alice, 'PATCH', `/api/workspaces/${alice.workspaceId}`, {
      color: 'rojo',
    })
    expect(invalid.statusCode).toBe(400)

    const blocked = await api(app, bob, 'POST', `/api/workspaces/${alice.workspaceId}/channels`, {
      name: 'de-bob',
    })
    expect(blocked.statusCode).toBe(403)

    const ownerChannel = await createChannel(alice, 'de-alice')
    expect(ownerChannel.archived).toBe(false)

    const allow = await api(app, alice, 'PATCH', `/api/workspaces/${alice.workspaceId}`, {
      allowMemberChannelCreation: true,
    })
    expect(allow.statusCode).toBe(200)
    const bobChannel = await createChannel(bob, 'ahora-si')
    expect(bobChannel.kind).toBe('public')

    const after = await adminOverview(alice)
    expect(after.audit.filter((entry) => entry.type === 'channel.created')).toHaveLength(2)
    expect(after.audit.some((entry) => entry.type === 'workspace.channel_policy')).toBe(true)
  })

  it('registra el icono del espacio con validación y borrado seguro', async () => {
    const { alice, bob } = await setup()
    const forbidden = await upload(
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/icon`,
      {},
      {
        field: 'file',
        filename: 'icono.png',
        mime: 'image/png',
        data: PNG_1X1,
      },
    )
    expect(forbidden.statusCode).toBe(403)

    const uploadOk = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/icon`,
      {},
      { field: 'file', filename: 'icono.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(uploadOk.statusCode, uploadOk.body).toBe(200)
    const iconUrl = (uploadOk.json() as { workspace: BootstrapResponse['workspace'] }).workspace
      .iconUrl
    expect(iconUrl).toMatch(/\/api\/workspaces\/.+\/icon\?v=/)
    const icon = await app.inject({
      method: 'GET',
      url: iconUrl ?? '',
      headers: { cookie: bob.cookie },
    })
    expect(icon.statusCode).toBe(200)
    expect(icon.headers['content-type']).toBe('image/png')

    const dir = path.join(tempDir, 'uploads', 'workspace-icons')
    expect(fs.readdirSync(dir)).toHaveLength(1)
    const replace = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/icon`,
      {},
      { field: 'file', filename: 'icono.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(replace.statusCode).toBe(200)
    expect(fs.readdirSync(dir)).toHaveLength(1)

    const svg = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/icon`,
      {},
      {
        field: 'file',
        filename: 'icono.svg',
        mime: 'image/svg+xml',
        data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      },
    )
    expect(svg.statusCode).toBe(400)

    const tooBig = Buffer.concat([PNG_1X1, Buffer.alloc(1024 * 1024)])
    const big = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/icon`,
      {},
      { field: 'file', filename: 'grande.png', mime: 'image/png', data: tooBig },
    )
    expect(big.statusCode).toBe(413)

    const remove = await api(app, alice, 'DELETE', `/api/workspaces/${alice.workspaceId}/icon`)
    expect(remove.statusCode).toBe(200)
    expect(
      (remove.json() as { workspace: BootstrapResponse['workspace'] }).workspace.iconUrl,
    ).toBeNull()
    expect(fs.readdirSync(dir)).toHaveLength(0)
    const overview = await adminOverview(alice)
    expect(
      overview.audit.filter((entry) => entry.type === 'workspace.icon').length,
    ).toBeGreaterThanOrEqual(3)
  })
})

describe('invitaciones gestionadas', () => {
  it('aplica caducidad, máximo de usos y revocación con auditoría', async () => {
    const { alice, bob } = await setup()
    const forbidden = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/invites`,
      {},
    )
    expect(forbidden.statusCode).toBe(403)

    const single = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/invites`, {
      label: 'Una sola vez',
      expiresInHours: 24,
      maxUses: 1,
    })
    expect(single.statusCode, single.body).toBe(201)
    const invite = (single.json() as { invite: WorkspaceInvite }).invite
    expect(invite).toMatchObject({
      label: 'Una sola vez',
      uses: 0,
      maxUses: 1,
      status: 'active',
    })
    expect(invite.code).toMatch(/^[A-F0-9]+$/)

    const infoResponse = await app.inject({ method: 'GET', url: `/api/invites/${invite.code}` })
    expect(infoResponse.statusCode).toBe(200)
    const info = infoResponse.json() as InviteInfo
    expect(info).toMatchObject({
      workspaceId: alice.workspaceId,
      workspaceName: 'Espacio de Alice',
      inviteCode: invite.code,
      maxUses: 1,
      uses: 0,
    })
    expect(info.expiresAt).toBe(new Date(clock + 24 * 3600 * 1000).toISOString())

    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Eva',
        email: 'eva@example.com',
        password: 'dummy-clave-123',
        inviteCode: invite.code,
      },
    })
    expect(first.statusCode, first.body).toBe(201)
    const second = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Fran',
        email: 'fran@example.com',
        password: 'dummy-clave-123',
        inviteCode: invite.code,
      },
    })
    expect(second.statusCode).toBe(400)
    const usedInfo = await app.inject({ method: 'GET', url: `/api/invites/${invite.code}` })
    expect(usedInfo.statusCode).toBe(404)

    let overview = await adminOverview(alice)
    const used = overview.invites.find((item) => item.id === invite.id)
    expect(used).toMatchObject({ status: 'used_up', uses: 1, maxUses: 1 })

    const expiring = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/invites`, {
      label: 'Caduca',
      expiresInHours: 2,
    })
    expect(expiring.statusCode, expiring.body).toBe(201)
    const expiringInvite = (expiring.json() as { invite: WorkspaceInvite }).invite
    clock += 3 * 3600 * 1000
    const expiredInfo = await app.inject({
      method: 'GET',
      url: `/api/invites/${expiringInvite.code}`,
    })
    expect(expiredInfo.statusCode).toBe(404)
    const expiredRegister = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Gina',
        email: 'gina@example.com',
        password: 'dummy-clave-123',
        inviteCode: expiringInvite.code,
      },
    })
    expect(expiredRegister.statusCode).toBe(400)
    overview = await adminOverview(alice)
    expect(overview.invites.find((item) => item.id === expiringInvite.id)?.status).toBe('expired')

    const revocable = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/invites`,
      {
        label: 'Revocable',
        maxUses: 5,
      },
    )
    const revocableInvite = (revocable.json() as { invite: WorkspaceInvite }).invite
    const revokeForbidden = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/invites/${revocableInvite.id}`,
    )
    expect(revokeForbidden.statusCode).toBe(403)
    const revoked = await api(
      app,
      alice,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/invites/${revocableInvite.id}`,
    )
    expect(revoked.statusCode, revoked.body).toBe(200)
    expect((revoked.json() as { invite: WorkspaceInvite }).invite.status).toBe('revoked')
    const revokedInfo = await app.inject({
      method: 'GET',
      url: `/api/invites/${revocableInvite.code}`,
    })
    expect(revokedInfo.statusCode).toBe(404)
    const acceptRevoked = await api(app, bob, 'POST', `/api/invites/${revocableInvite.code}/accept`)
    expect(acceptRevoked.statusCode).toBe(404)

    overview = await adminOverview(alice)
    const auditTypes = overview.audit.map((entry) => entry.type)
    expect(auditTypes).toEqual(
      expect.arrayContaining(['invite.created', 'invite.revoked', 'invite.accepted']),
    )
    expect(overview.audit.find((entry) => entry.type === 'invite.accepted')?.actorName).toBe('Eva')

    const invalid = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/invites`, {
      maxUses: 0,
    })
    expect(invalid.statusCode).toBe(400)
  })
})

describe('miembros, roles, suspensión y expulsión', () => {
  it('permite cambiar roles solo al owner y transfiere la propiedad', async () => {
    const { alice, bob, carol } = await setup()
    const memberAttempt = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}`,
      { role: 'admin' },
    )
    expect(memberAttempt.statusCode).toBe(403)

    const promote = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${bob.user.id}`,
      { role: 'admin' },
    )
    expect(promote.statusCode, promote.body).toBe(200)
    expect((promote.json() as { role: string }).role).toBe('admin')

    const adminCannotChangeRole = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}`,
      { role: 'admin' },
    )
    expect(adminCannotChangeRole.statusCode).toBe(403)

    const selfChange = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${alice.user.id}`,
      { role: 'admin' },
    )
    expect(selfChange.statusCode).toBe(400)

    const transfer = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${bob.user.id}`,
      { role: 'owner' },
    )
    expect(transfer.statusCode, transfer.body).toBe(200)
    const overview = await adminOverview(bob)
    const byId = new Map(overview.members.map((member) => [member.id, member.role]))
    expect(byId.get(bob.user.id)).toBe('owner')
    expect(byId.get(alice.user.id)).toBe('admin')
    expect(overview.audit.some((entry) => entry.type === 'member.ownership_transferred')).toBe(true)
    const oldOwnerAttempt = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}`,
      { role: 'admin' },
    )
    expect(oldOwnerAttempt.statusCode).toBe(403)
    const newOwnerPromotes = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}`,
      { role: 'admin' },
    )
    expect(newOwnerPromotes.statusCode).toBe(200)
  })

  it('suspende y reactiva con corte inmediato de acceso y evento en tiempo real', async () => {
    const { alice, bob, general } = await setup()
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const bobWs = new WsClient(wsUrl, bob.cookie)
    await bobWs.waitFor('hello')

    const overviewBefore = await adminOverview(alice)
    expect(overviewBefore.onlineUserIds).toContain(bob.user.id)
    expect(overviewBefore.members.find((member) => member.id === bob.user.id)).toMatchObject({
      role: 'member',
      online: true,
      suspendedAt: null,
    })

    const selfSuspend = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${alice.user.id}/suspend`,
      { suspended: true },
    )
    expect(selfSuspend.statusCode).toBe(400)
    const memberSuspend = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${alice.user.id}/suspend`,
      { suspended: true },
    )
    expect(memberSuspend.statusCode).toBe(403)

    const suspend = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${bob.user.id}/suspend`,
      { suspended: true },
    )
    expect(suspend.statusCode, suspend.body).toBe(200)
    const revoked = await bobWs.waitFor('workspace.access_revoked')
    expect(revoked).toMatchObject({
      workspaceId: alice.workspaceId,
      reason: 'suspended',
    })

    const bobBoot = await api(app, bob, 'GET', `/api/workspaces/${alice.workspaceId}/bootstrap`)
    expect(bobBoot.statusCode).toBe(404)
    const bobMessages = await api(app, bob, 'GET', `/api/channels/${general.id}/messages`)
    expect(bobMessages.statusCode).toBe(404)
    const bobSend = await api(app, bob, 'POST', `/api/channels/${general.id}/messages`, {
      content: 'No debería entrar',
    })
    expect(bobSend.statusCode).toBe(404)
    expect((await me(bob)).workspaces.some((ws) => ws.id === alice.workspaceId)).toBe(false)
    const defaultInvite = (await bootstrap(app, alice)).workspace.inviteCode
    const rejoin = await api(app, bob, 'POST', `/api/invites/${defaultInvite}/accept`)
    expect(rejoin.statusCode).toBe(403)
    expect((rejoin.json() as { code?: string }).code).toBe('SUSPENDED')

    const afterSuspend = await adminOverview(alice)
    expect(afterSuspend.onlineUserIds).not.toContain(bob.user.id)
    expect(afterSuspend.members.find((member) => member.id === bob.user.id)).toMatchObject({
      online: false,
    })
    expect(
      afterSuspend.members.find((member) => member.id === bob.user.id)?.suspendedAt,
    ).toBeTruthy()
    expect(
      afterSuspend.members.filter((member) => !member.suspendedAt).map((member) => member.id),
    ).not.toContain(bob.user.id)

    const reactivate = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${bob.user.id}/suspend`,
      { suspended: false },
    )
    expect(reactivate.statusCode).toBe(200)
    expect((await bootstrap(app, bob)).workspace.id).toBe(alice.workspaceId)
    await sendMessage(bob, general.id, 'De vuelta')

    const overview = await adminOverview(alice)
    const types = overview.audit.map((entry) => entry.type)
    expect(types).toEqual(expect.arrayContaining(['member.suspended', 'member.reactivated']))
    bobWs.close()
  })

  it('expulsa miembros con corte de acceso inmediato y sin tocar al propietario', async () => {
    const { alice, bob, carol, general } = await setup()
    await api(app, alice, 'PATCH', `/api/workspaces/${alice.workspaceId}/members/${bob.user.id}`, {
      role: 'admin',
    })
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const carolWs = new WsClient(wsUrl, carol.cookie)
    await carolWs.waitFor('hello')

    const selfRemove = await api(
      app,
      alice,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/members/${alice.user.id}`,
    )
    expect(selfRemove.statusCode).toBe(400)
    const adminRemovesOwner = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/members/${alice.user.id}`,
    )
    expect(adminRemovesOwner.statusCode).toBe(403)

    const carolMessage = await sendMessage(carol, general.id, 'Hola antes de salir')
    const remove = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}`,
    )
    expect(remove.statusCode, remove.body).toBe(200)
    const revoked = await carolWs.waitFor('workspace.access_revoked')
    expect(revoked).toMatchObject({ workspaceId: alice.workspaceId, reason: 'removed' })

    expect(
      (await api(app, carol, 'GET', `/api/workspaces/${alice.workspaceId}/bootstrap`)).statusCode,
    ).toBe(404)
    expect((await api(app, carol, 'GET', `/api/channels/${general.id}/messages`)).statusCode).toBe(
      404,
    )
    expect(
      (
        await api(app, carol, 'POST', `/api/channels/${general.id}/messages`, {
          content: 'Fuera',
        })
      ).statusCode,
    ).toBe(404)
    const carolMe = await me(carol)
    expect(carolMe.workspaces.some((ws) => ws.id === alice.workspaceId)).toBe(false)
    expect(carolMe.workspaces).toHaveLength(0)
    const overview = await adminOverview(bob)
    expect(overview.members.some((member) => member.id === carol.user.id)).toBe(false)
    expect(overview.audit.some((entry) => entry.type === 'member.removed')).toBe(true)

    const carolLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'carol@example.com', password: 'dummy-clave-123' },
    })
    expect(carolLogin.statusCode).toBe(200)
    expect(cookieFrom(carolLogin)).toBeTruthy()

    const inviteAgain = (await bootstrap(app, alice)).workspace.inviteCode
    const rejoin = await api(app, carol, 'POST', `/api/invites/${inviteAgain}/accept`)
    expect(rejoin.statusCode).toBe(200)
    expect((rejoin.json() as { joined: boolean }).joined).toBe(true)
    const history = await api(app, carol, 'GET', `/api/channels/${general.id}/messages`)
    expect(history.statusCode).toBe(200)
    const messages = (history.json() as ChannelMessagesResponse).messages
    expect(messages.some((message) => message.id === carolMessage.id)).toBe(true)
    carolWs.close()
  })
})

describe('canales: privacidad, archivado y favoritos', () => {
  it('protege canales privados y permite archivarlos y desarchivarlos', async () => {
    const { alice, bob, dave } = await setup()
    const priv = await createChannel(alice, 'secreto', 'private')
    const pub = await createChannel(alice, 'noticias', 'public')
    await sendMessage(alice, priv.id, 'Solo miembros')

    const bobJoinPrivate = await api(app, bob, 'POST', `/api/channels/${priv.id}/join`)
    expect(bobJoinPrivate.statusCode).toBe(403)
    expect((await api(app, bob, 'GET', `/api/channels/${priv.id}/messages`)).statusCode).toBe(404)
    expect((await bootstrap(app, bob)).channels.some((channel) => channel.id === priv.id)).toBe(
      false,
    )
    const addBob = await api(app, alice, 'POST', `/api/channels/${priv.id}/members`, {
      userId: bob.user.id,
    })
    expect(addBob.statusCode, addBob.body).toBe(200)
    expect((await api(app, bob, 'GET', `/api/channels/${priv.id}/messages`)).statusCode).toBe(200)
    expect((await api(app, dave, 'GET', `/api/channels/${priv.id}/messages`)).statusCode).toBe(404)

    const joinPublic = await api(app, bob, 'POST', `/api/channels/${pub.id}/join`)
    expect(joinPublic.statusCode, joinPublic.body).toBe(200)
    const publicMessage = await sendMessage(alice, pub.id, 'Mensaje en noticias')

    const memberArchive = await api(app, bob, 'POST', `/api/channels/${pub.id}/archive`)
    expect(memberArchive.statusCode).toBe(403)
    const archive = await api(app, alice, 'POST', `/api/channels/${pub.id}/archive`)
    expect(archive.statusCode, archive.body).toBe(200)
    expect((archive.json() as ChannelSummary).archived).toBe(true)

    const bootAlice = await bootstrap(app, alice)
    expect(bootAlice.channels.find((channel) => channel.id === pub.id)?.archived).toBe(true)
    const bootDave = await bootstrap(app, dave)
    expect(bootDave.discover.some((channel) => channel.id === pub.id)).toBe(false)
    expect(
      (await api(app, bob, 'POST', `/api/channels/${pub.id}/messages`, { content: 'No' }))
        .statusCode,
    ).toBe(400)
    expect(
      (await api(app, bob, 'POST', `/api/messages/${publicMessage.id}/reactions`, { emoji: '👍' }))
        .statusCode,
    ).toBe(400)
    const joinArchived = await api(app, dave, 'POST', `/api/channels/${pub.id}/join`)
    expect(joinArchived.statusCode).toBe(400)
    expect((await api(app, bob, 'GET', `/api/channels/${pub.id}/messages`)).statusCode).toBe(200)

    const unarchive = await api(app, alice, 'POST', `/api/channels/${pub.id}/unarchive`)
    expect(unarchive.statusCode, unarchive.body).toBe(200)
    expect((unarchive.json() as ChannelSummary).archived).toBe(false)
    await sendMessage(bob, pub.id, 'Ya se puede escribir')

    const overview = await adminOverview(alice)
    expect(overview.channels.map((channel) => channel.id)).toEqual(
      expect.arrayContaining([priv.id, pub.id]),
    )
    const types = overview.audit.map((entry) => entry.type)
    expect(types).toEqual(expect.arrayContaining(['channel.archived', 'channel.unarchived']))
  })

  it('archiva foros y bloquea temas y respuestas mientras están archivados', async () => {
    const { alice } = await setup()
    const forum = await createChannel(alice, 'dudas', 'public', 'forum')
    const topicResponse = await api(app, alice, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'Primer tema',
      content: 'Contenido inicial',
    })
    expect(topicResponse.statusCode, topicResponse.body).toBe(201)
    const topicMessageId = (topicResponse.json() as { topic: { messageId: string } }).topic
      .messageId
    await api(app, alice, 'POST', `/api/channels/${forum.id}/archive`)
    const blockedTopic = await api(app, alice, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'No se puede',
      content: 'Archivado',
    })
    expect(blockedTopic.statusCode).toBe(400)
    const blockedReply = await api(app, alice, 'POST', `/api/channels/${forum.id}/messages`, {
      content: 'Respuesta en archivado',
      parentId: topicMessageId,
    })
    expect(blockedReply.statusCode).toBe(400)
    const list = await api(app, alice, 'GET', `/api/channels/${forum.id}/forum/topics`)
    expect(list.statusCode).toBe(200)
    await api(app, alice, 'POST', `/api/channels/${forum.id}/unarchive`)
    const newTopic = await api(app, alice, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'Ahora sí',
      content: 'Desarchivado',
    })
    expect(newTopic.statusCode, newTopic.body).toBe(201)
  })

  it('guarda favoritos por persona con orden persistente y aviso en tiempo real', async () => {
    const { alice, bob, carol } = await setup()
    const uno = await createChannel(alice, 'uno')
    const dos = await createChannel(alice, 'dos')
    const tres = await createChannel(alice, 'tres', 'private')

    for (const channel of [uno, dos]) {
      const join = await api(app, bob, 'POST', `/api/channels/${channel.id}/join`)
      expect(join.statusCode).toBe(200)
    }
    const forbidden = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${alice.workspaceId}/favorites/${tres.id}`,
    )
    expect(forbidden.statusCode).toBe(403)

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const bobWs = new WsClient(`${address.replace('http', 'ws')}/ws`, bob.cookie)
    await bobWs.waitFor('hello')

    let response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${alice.workspaceId}/favorites/${uno.id}`,
    )
    expect(response.statusCode, response.body).toBe(200)
    expect((response.json() as { favorites: string[] }).favorites).toEqual([uno.id])
    response = await api(
      app,
      bob,
      'PUT',
      `/api/workspaces/${alice.workspaceId}/favorites/${dos.id}`,
    )
    expect((response.json() as { favorites: string[] }).favorites).toEqual([uno.id, dos.id])
    const event = await bobWs.waitFor('favorites.updated', (item) => item.favorites.length === 2)
    expect(event.favorites).toEqual([uno.id, dos.id])

    response = await api(app, bob, 'PUT', `/api/workspaces/${alice.workspaceId}/favorites`, {
      channelIds: [dos.id, uno.id],
    })
    expect(response.statusCode, response.body).toBe(200)
    expect((response.json() as { favorites: string[] }).favorites).toEqual([dos.id, uno.id])
    const reordered = await bobWs.waitFor(
      'favorites.updated',
      (item) => item.favorites[0] === dos.id,
    )
    expect(reordered.favorites).toEqual([dos.id, uno.id])
    expect((await bootstrap(app, alice)).favorites).toEqual([])
    expect((await bootstrap(app, bob)).favorites).toEqual([dos.id, uno.id])

    const invalid = await api(app, bob, 'PUT', `/api/workspaces/${alice.workspaceId}/favorites`, {
      channelIds: [dos.id, tres.id],
    })
    expect(invalid.statusCode).toBe(400)
    const duplicate = await api(app, bob, 'PUT', `/api/workspaces/${alice.workspaceId}/favorites`, {
      channelIds: [dos.id, dos.id],
    })
    expect(duplicate.statusCode).toBe(400)

    const removed = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/favorites/${dos.id}`,
    )
    expect(removed.statusCode).toBe(200)
    expect((removed.json() as { favorites: string[] }).favorites).toEqual([uno.id])
    expect((await bootstrap(app, bob)).favorites).toEqual([uno.id])
    expect((await bootstrap(app, carol)).favorites).toEqual([])
    bobWs.close()
  })
})

describe('perfil, estado y avatares', () => {
  it('edita nombre, biografía y estado con caducidad visible en el espacio y los mensajes', async () => {
    const { alice, bob, general } = await setup()
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const update = await api(app, bob, 'PATCH', '/api/me', {
      name: 'Bobby',
      title: 'Desarrollador',
      bio: 'Construyo cosas útiles.',
      statusEmoji: '🚀',
      statusText: 'Lanzando',
      statusExpiresAt: future,
    })
    expect(update.statusCode, update.body).toBe(200)
    const updated = update.json() as MeResponse
    expect(updated.user).toMatchObject({
      name: 'Bobby',
      title: 'Desarrollador',
      bio: 'Construyo cosas útiles.',
      statusEmoji: '🚀',
      statusText: 'Lanzando',
      statusExpiresAt: future,
    })
    const boot = await bootstrap(app, alice)
    expect(boot.members.find((member) => member.id === bob.user.id)).toMatchObject({
      name: 'Bobby',
      bio: 'Construyo cosas útiles.',
      statusEmoji: '🚀',
      statusText: 'Lanzando',
      statusExpiresAt: future,
    })
    const message = await sendMessage(bob, general.id, 'Con estado')
    expect(message.content).toBe('Con estado')
    const history = await api(app, alice, 'GET', `/api/channels/${general.id}/messages`)
    const listed = (history.json() as ChannelMessagesResponse).messages.find(
      (item) => item.id === message.id,
    )
    expect(listed?.author).toMatchObject({
      name: 'Bobby',
      bio: 'Construyo cosas útiles.',
      statusEmoji: '🚀',
      statusText: 'Lanzando',
    })

    const expired = new Date(Date.now() - 60 * 1000).toISOString()
    const expiredUpdate = await api(app, bob, 'PATCH', '/api/me', {
      statusEmoji: '🚀',
      statusText: 'Ya caducado',
      statusExpiresAt: expired,
    })
    expect(expiredUpdate.statusCode, expiredUpdate.body).toBe(200)
    const expiredUser = (expiredUpdate.json() as MeResponse).user
    expect(expiredUser.statusEmoji).toBe('')
    expect(expiredUser.statusText).toBe('')
    expect(expiredUser.statusExpiresAt).toBeNull()
    const bootAfter = await bootstrap(app, alice)
    expect(bootAfter.members.find((member) => member.id === bob.user.id)).toMatchObject({
      statusEmoji: '',
      statusText: '',
      statusExpiresAt: null,
    })

    const clearStatus = await api(app, bob, 'PATCH', '/api/me', {
      statusEmoji: '',
      statusText: '',
      statusExpiresAt: null,
    })
    expect(clearStatus.statusCode).toBe(200)
    expect((clearStatus.json() as MeResponse).user.statusText).toBe('')

    const longBio = await api(app, bob, 'PATCH', '/api/me', { bio: 'x'.repeat(161) })
    expect(longBio.statusCode).toBe(400)
    const longStatus = await api(app, bob, 'PATCH', '/api/me', { statusText: 'x'.repeat(61) })
    expect(longStatus.statusCode).toBe(400)
    const badDate = await api(app, bob, 'PATCH', '/api/me', { statusExpiresAt: 'no es fecha' })
    expect(badDate.statusCode).toBe(400)
  })

  it('sube, sirve con control de acceso y borra la foto de perfil', async () => {
    const { alice, bob } = await setup()
    const outsider = await register(app, 'Eve', 'eve@example.com')
    const uploadOk = await upload(
      bob,
      'POST',
      '/api/me/avatar',
      {},
      {
        field: 'file',
        filename: 'foto.png',
        mime: 'image/png',
        data: PNG_1X1,
      },
    )
    expect(uploadOk.statusCode, uploadOk.body).toBe(200)
    const avatarUrl = (uploadOk.json() as MeResponse).user.avatarUrl
    expect(avatarUrl).toMatch(/\/api\/users\/.+\/avatar\?v=/)
    const own = await app.inject({
      method: 'GET',
      url: avatarUrl ?? '',
      headers: { cookie: bob.cookie },
    })
    expect(own.statusCode).toBe(200)
    expect(own.headers['content-type']).toBe('image/png')
    const shared = await app.inject({
      method: 'GET',
      url: avatarUrl ?? '',
      headers: { cookie: alice.cookie },
    })
    expect(shared.statusCode).toBe(200)
    const forbidden = await app.inject({
      method: 'GET',
      url: avatarUrl ?? '',
      headers: { cookie: outsider.cookie },
    })
    expect(forbidden.statusCode).toBe(404)
    const anonymous = await app.inject({ method: 'GET', url: avatarUrl ?? '' })
    expect(anonymous.statusCode).toBe(401)
    expect((await bootstrap(app, alice)).members.find((m) => m.id === bob.user.id)?.avatarUrl).toBe(
      avatarUrl,
    )

    const svg = await upload(
      bob,
      'POST',
      '/api/me/avatar',
      {},
      {
        field: 'file',
        filename: 'foto.svg',
        mime: 'image/svg+xml',
        data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      },
    )
    expect(svg.statusCode).toBe(400)
    const big = await upload(
      bob,
      'POST',
      '/api/me/avatar',
      {},
      {
        field: 'file',
        filename: 'grande.png',
        mime: 'image/png',
        data: Buffer.concat([PNG_1X1, Buffer.alloc(AVATAR_MAX_BYTES)]),
      },
    )
    expect(big.statusCode).toBe(413)

    const remove = await api(app, bob, 'DELETE', '/api/me/avatar')
    expect(remove.statusCode, remove.body).toBe(200)
    expect((remove.json() as MeResponse).user.avatarUrl).toBeNull()
    const gone = await app.inject({
      method: 'GET',
      url: avatarUrl ?? '',
      headers: { cookie: bob.cookie },
    })
    expect(gone.statusCode).toBe(404)
  })
})

describe('emojis personalizados', () => {
  it('sube, valida, busca en el espacio, reacciona y borra de forma segura', async () => {
    const { alice, bob, general } = await setup()
    const outsider = await register(app, 'Eve', 'eve@example.com')
    const dir = path.join(tempDir, 'uploads', 'emojis')

    const forbidden = await upload(
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: 'fiesta' },
      {
        field: 'file',
        filename: 'fiesta.png',
        mime: 'image/png',
        data: PNG_1X1,
      },
    )
    expect(forbidden.statusCode).toBe(403)

    const created = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: ' :Fiesta:' },
      { field: 'file', filename: 'fiesta.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(created.statusCode, created.body).toBe(201)
    const emoji = (created.json() as { emoji: CustomEmoji }).emoji
    expect(emoji).toMatchObject({ name: 'fiesta' })
    expect(emoji.url).toMatch(/\/api\/workspaces\/.+\/emojis\/.+\/image\?v=/)
    expect(fs.readdirSync(dir)).toHaveLength(1)

    const boot = await bootstrap(app, bob)
    expect(boot.emojis).toEqual([emoji])
    const image = await app.inject({
      method: 'GET',
      url: emoji.url,
      headers: { cookie: bob.cookie },
    })
    expect(image.statusCode).toBe(200)
    expect(image.headers['content-type']).toBe('image/png')
    const outsiderImage = await app.inject({
      method: 'GET',
      url: emoji.url,
      headers: { cookie: outsider.cookie },
    })
    expect(outsiderImage.statusCode).toBe(404)

    const duplicate = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: 'FIESTA' },
      { field: 'file', filename: 'otra.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(duplicate.statusCode).toBe(409)
    const badName = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: 'a' },
      { field: 'file', filename: 'a.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(badName.statusCode).toBe(400)
    const badFile = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: 'malo' },
      {
        field: 'file',
        filename: 'malo.png',
        mime: 'image/png',
        data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      },
    )
    expect(badFile.statusCode).toBe(400)
    const tooBig = await upload(
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: 'grande' },
      {
        field: 'file',
        filename: 'grande.png',
        mime: 'image/png',
        data: Buffer.concat([PNG_1X1, Buffer.alloc(128 * 1024)]),
      },
    )
    expect(tooBig.statusCode).toBe(413)

    const message = await sendMessage(alice, general.id, `Feliz :fiesta: a todos`)
    expect(message.content).toContain(':fiesta:')
    const bobReaction = await api(app, bob, 'POST', `/api/messages/${message.id}/reactions`, {
      emoji: ':fiesta:',
    })
    expect(bobReaction.statusCode, bobReaction.body).toBe(200)
    const aliceReaction = await api(app, alice, 'POST', `/api/messages/${message.id}/reactions`, {
      emoji: ':FIESTA:',
    })
    expect(aliceReaction.statusCode, aliceReaction.body).toBe(200)
    const reactions = (
      aliceReaction.json() as { reactions: Array<{ emoji: string; count: number }> }
    ).reactions
    expect(reactions).toEqual([expect.objectContaining({ emoji: ':fiesta:', count: 2 })])
    const unknown = await api(app, bob, 'POST', `/api/messages/${message.id}/reactions`, {
      emoji: ':no-existe:',
    })
    expect(unknown.statusCode).toBe(400)
    const standard = await api(app, bob, 'POST', `/api/messages/${message.id}/reactions`, {
      emoji: '🎉',
    })
    expect(standard.statusCode).toBe(200)

    const eveWorkspace = outsider.workspaceId
    const eveEmoji = await upload(
      outsider,
      'POST',
      `/api/workspaces/${eveWorkspace}/emojis`,
      { name: 'fiesta' },
      { field: 'file', filename: 'fiesta.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(eveEmoji.statusCode, eveEmoji.body).toBe(201)
    const crossUpload = await upload(
      outsider,
      'POST',
      `/api/workspaces/${alice.workspaceId}/emojis`,
      { name: 'ajeno' },
      { field: 'file', filename: 'ajeno.png', mime: 'image/png', data: PNG_1X1 },
    )
    expect(crossUpload.statusCode).toBe(404)

    const deleteForbidden = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/emojis/${emoji.id}`,
    )
    expect(deleteForbidden.statusCode).toBe(403)
    const deleteOk = await api(
      app,
      alice,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/emojis/${emoji.id}`,
    )
    expect(deleteOk.statusCode, deleteOk.body).toBe(200)
    expect(fs.existsSync(dir)).toBe(true)
    expect(fs.readdirSync(dir)).toHaveLength(1)

    const afterDelete = await app.inject({
      method: 'GET',
      url: emoji.url,
      headers: { cookie: bob.cookie },
    })
    expect(afterDelete.statusCode).toBe(404)
    const history = await api(app, bob, 'GET', `/api/channels/${general.id}/messages`)
    const messages = (history.json() as ChannelMessagesResponse).messages
    const updatedMessage = messages.find((item) => item.id === message.id)
    expect(updatedMessage?.reactions.some((group) => group.emoji === ':fiesta:')).toBe(false)
    expect(updatedMessage?.reactions.some((group) => group.emoji === '🎉')).toBe(true)
    expect((await bootstrap(app, bob)).emojis).toEqual([])
    const reactDeleted = await api(app, bob, 'POST', `/api/messages/${message.id}/reactions`, {
      emoji: ':fiesta:',
    })
    expect(reactDeleted.statusCode).toBe(400)
    const overview = await adminOverview(alice)
    const types = overview.audit.map((entry) => entry.type)
    expect(types).toEqual(expect.arrayContaining(['emoji.created', 'emoji.deleted']))
  })
})
