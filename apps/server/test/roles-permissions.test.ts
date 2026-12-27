import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  type AdminOverviewResponse,
  type AgentSummary,
  type ChannelSummary,
  WORKSPACE_PERMISSION_KEYS,
  type WorkspaceRoleInfo,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentManager } from '../src/agents/manager.js'
import { buildApp } from '../src/app.js'
import { openDatabase, tx } from '../src/db.js'
import { createMessage } from '../src/message-service.js'
import {
  effectiveChannelPermission,
  setMemberCustomRoles,
  syncPrivateChannelMembers,
} from '../src/permissions.js'
import { RealtimeHub } from '../src/realtime.js'
import { api, bootstrap, type Client, generalOf, register, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string
let clock: number

beforeEach(async () => {
  clock = Date.parse('2026-12-20T10:00:00.000Z')
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-roles-test-'))
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: path.join(tempDir, 'nexo-test.db'),
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    agents: { agentCwd: tempDir },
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

async function setup() {
  const alice = await register(app, 'Alice', 'alice@example.com')
  const invite = (await bootstrap(app, alice)).workspace.inviteCode
  const bob = await register(app, 'Bob', 'bob@example.com', invite)
  const carol = await register(app, 'Carol', 'carol@example.com', invite)
  const dave = await register(app, 'Dave', 'dave@example.com', invite)
  const general = generalOf(await bootstrap(app, alice))
  return { alice, bob, carol, dave, general, invite }
}

async function rolesOf(client: Client): Promise<WorkspaceRoleInfo[]> {
  const response = await api(app, client, 'GET', `/api/workspaces/${client.workspaceId}/roles`)
  expect(response.statusCode, response.body).toBe(200)
  return (response.json() as { roles: WorkspaceRoleInfo[] }).roles
}

function roleByKey(
  roles: WorkspaceRoleInfo[],
  key: 'owner' | 'admin' | 'member',
): WorkspaceRoleInfo {
  const role = roles.find((candidate) => candidate.builtinKey === key)
  if (!role) throw new Error(`No se encontró el rol base ${key}.`)
  return role
}

async function createRole(
  client: Client,
  input: { name: string; color?: string; permissions: string[] },
): Promise<WorkspaceRoleInfo> {
  const response = await api(app, client, 'POST', `/api/workspaces/${client.workspaceId}/roles`, {
    color: '#3f8ea6',
    ...input,
  })
  expect(response.statusCode, response.body).toBe(201)
  return (response.json() as { role: WorkspaceRoleInfo }).role
}

async function assignRoles(client: Client, userId: string, roleIds: string[]) {
  return api(app, client, 'PUT', `/api/workspaces/${client.workspaceId}/members/${userId}/roles`, {
    roleIds,
  })
}

async function createChannel(
  client: Client,
  name: string,
  options: {
    kind?: 'public' | 'private'
    channelType?: 'chat' | 'forum'
    accessRoleIds?: string[]
    accessUserIds?: string[]
  } = {},
): Promise<ChannelSummary> {
  const response = await api(
    app,
    client,
    'POST',
    `/api/workspaces/${client.workspaceId}/channels`,
    { name, ...options },
  )
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as ChannelSummary
}

async function patchChannelPermissions(
  client: Client,
  channelId: string,
  input: Record<string, unknown>,
) {
  return api(app, client, 'PATCH', `/api/channels/${channelId}/permissions`, input)
}

async function sendMessage(client: Client, channelId: string, content: string, extra = {}) {
  return api(app, client, 'POST', `/api/channels/${channelId}/messages`, { content, ...extra })
}

async function adminOverview(client: Client): Promise<AdminOverviewResponse> {
  const response = await api(app, client, 'GET', `/api/workspaces/${client.workspaceId}/admin`)
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as AdminOverviewResponse
}

describe('migración v17: roles base por defecto en espacios existentes', () => {
  it('crea los tres roles base, asigna el rol de cada miembro y conserva el acceso privado', () => {
    const dbPath = path.join(tempDir, 'legacy-16.db')
    const raw = new DatabaseSync(dbPath)
    raw.exec(`
      PRAGMA user_version = 16;
      CREATE TABLE users (id TEXT PRIMARY KEY);
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
      CREATE TABLE workspace_members (
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
      );
      CREATE TABLE channels (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE channel_members (
        channel_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (channel_id, user_id)
      );
      INSERT INTO users (id) VALUES ('u-owner'), ('u-member');
      INSERT INTO workspaces (id, created_at) VALUES ('w-1', '2026-01-01T00:00:00.000Z');
      INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES
        ('w-1', 'u-owner', 'owner', '2026-01-01T00:00:00.000Z'),
        ('w-1', 'u-member', 'member', '2026-01-02T00:00:00.000Z');
      INSERT INTO channels (id, workspace_id, kind, created_at) VALUES
        ('c-public', 'w-1', 'public', '2026-01-01T00:00:00.000Z'),
        ('c-private', 'w-1', 'private', '2026-01-01T00:00:00.000Z');
      INSERT INTO channel_members (channel_id, user_id, joined_at) VALUES
        ('c-public', 'u-owner', '2026-01-01T00:00:00.000Z'),
        ('c-private', 'u-member', '2026-01-02T00:00:00.000Z');
    `)
    raw.close()

    const db = openDatabase(dbPath)
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(version.user_version).toBe(17)
    const roles = db
      .prepare(
        'SELECT id, name, builtin_key, permissions FROM workspace_roles WHERE workspace_id = ? ORDER BY builtin_key',
      )
      .all('w-1') as Array<{ id: string; name: string; builtin_key: string; permissions: string }>
    expect(roles.map((role) => role.builtin_key).sort()).toEqual(['admin', 'member', 'owner'])
    expect(
      JSON.parse(roles.find((role) => role.builtin_key === 'member')?.permissions ?? '[]'),
    ).toEqual(['useCalls'])
    expect(
      JSON.parse(roles.find((role) => role.builtin_key === 'owner')?.permissions ?? '[]'),
    ).toHaveLength(8)
    const assignments = db
      .prepare(
        `SELECT wm.user_id, wr.builtin_key FROM workspace_member_roles wmr
         JOIN workspace_members wm ON wm.workspace_id = wmr.workspace_id AND wm.user_id = wmr.user_id
         JOIN workspace_roles wr ON wr.id = wmr.role_id
         WHERE wmr.workspace_id = ? ORDER BY wm.user_id`,
      )
      .all('w-1') as Array<{ user_id: string; builtin_key: string }>
    expect(assignments).toEqual([
      { user_id: 'u-member', builtin_key: 'member' },
      { user_id: 'u-owner', builtin_key: 'owner' },
    ])
    const privateAccess = db
      .prepare('SELECT user_id FROM channel_access_users WHERE channel_id = ?')
      .all('c-private') as Array<{ user_id: string }>
    expect(privateAccess.map((row) => row.user_id)).toEqual(['u-member'])
    const channelColumns = db.prepare('PRAGMA table_info(channels)').all() as Array<{
      name: string
      dflt_value: string | null
    }>
    expect(
      channelColumns.find((column) => column.name === 'permission_overrides')?.dflt_value,
    ).toBe("'{}'")
    db.close()
  })
})

describe('roles propios del espacio', () => {
  it('crea, edita y borra roles propios, asigna varios roles y protege los roles base', async () => {
    const { alice, bob, carol } = await setup()
    const defaults = await rolesOf(bob)
    expect(defaults).toHaveLength(3)
    expect(roleByKey(defaults, 'member').permissions).toEqual(['useCalls'])
    expect(roleByKey(defaults, 'owner').permissions).toHaveLength(8)

    const forbidden = await api(app, bob, 'POST', `/api/workspaces/${alice.workspaceId}/roles`, {
      name: 'Intruso',
      color: '#3f8ea6',
      permissions: ['viewAudit'],
    })
    expect(forbidden.statusCode).toBe(403)

    const badColor = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/roles`, {
      name: 'Malo',
      color: 'azul',
      permissions: [],
    })
    expect(badColor.statusCode).toBe(400)
    const unknownPermission = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/roles`,
      { name: 'Malo', color: '#3f8ea6', permissions: ['volar'] },
    )
    expect(unknownPermission.statusCode).toBe(400)

    const editor = await createRole(alice, {
      name: 'Moderador',
      permissions: ['createInvites', 'viewAudit', 'moderateMessages'],
    })
    expect(editor).toMatchObject({
      name: 'Moderador',
      color: '#3f8ea6',
      builtin: false,
      builtinKey: null,
      permissions: ['createInvites', 'moderateMessages', 'viewAudit'],
    })
    const duplicate = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/roles`, {
      name: 'moderador',
      color: '#3f8ea6',
      permissions: [],
    })
    expect(duplicate.statusCode).toBe(409)

    const guest = await createRole(alice, { name: 'Invitado', permissions: ['useCalls'] })
    const assigned = await assignRoles(alice, bob.user.id, [editor.id, guest.id])
    expect(assigned.statusCode, assigned.body).toBe(200)
    const roleIds = (assigned.json() as { roleIds: string[] }).roleIds
    expect(roleIds).toEqual(
      expect.arrayContaining([roleByKey(defaults, 'member').id, editor.id, guest.id]),
    )
    const bobBoot = await bootstrap(app, bob)
    expect(bobBoot.members.find((member) => member.id === bob.user.id)?.roleIds).toEqual(
      expect.arrayContaining([editor.id, guest.id]),
    )
    expect(bobBoot.myPermissions).toEqual(
      expect.arrayContaining(['createInvites', 'moderateMessages', 'viewAudit', 'useCalls']),
    )
    expect(bobBoot.myPermissions).not.toContain('manageAgents')

    const memberAssign = await assignRoles(alice, carol.user.id, [editor.id])
    expect(memberAssign.statusCode).toBe(200)
    const memberAttempt = await assignRoles(bob, carol.user.id, [guest.id])
    expect(memberAttempt.statusCode).toBe(403)
    const builtinAssign = await assignRoles(alice, bob.user.id, [roleByKey(defaults, 'admin').id])
    expect(builtinAssign.statusCode).toBe(400)
    const unknownRole = await assignRoles(alice, bob.user.id, ['no-existe'])
    expect(unknownRole.statusCode).toBe(400)
    const unknownUser = await assignRoles(alice, 'no-existe', [editor.id])
    expect(unknownUser.statusCode).toBe(404)

    const ownerEdit = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/roles/${roleByKey(defaults, 'owner').id}`,
      { permissions: [] },
    )
    expect(ownerEdit.statusCode).toBe(400)
    const builtinRename = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/roles/${roleByKey(defaults, 'member').id}`,
      { name: 'Otro' },
    )
    expect(builtinRename.statusCode).toBe(400)
    const patched = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/roles/${editor.id}`,
      { name: 'Moderación', color: '#AA3366', permissions: ['moderateMessages', 'viewAudit'] },
    )
    expect(patched.statusCode, patched.body).toBe(200)
    expect((patched.json() as { role: WorkspaceRoleInfo }).role).toMatchObject({
      name: 'Moderación',
      color: '#aa3366',
      permissions: ['moderateMessages', 'viewAudit'],
    })
    const renameConflict = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/roles/${editor.id}`,
      { name: 'Invitado' },
    )
    expect(renameConflict.statusCode).toBe(409)

    const deleteBuiltin = await api(
      app,
      alice,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/roles/${roleByKey(defaults, 'admin').id}`,
    )
    expect(deleteBuiltin.statusCode).toBe(400)
    const removed = await api(
      app,
      alice,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/roles/${guest.id}`,
    )
    expect(removed.statusCode, removed.body).toBe(200)
    const afterDelete = await bootstrap(app, bob)
    expect(afterDelete.members.find((member) => member.id === bob.user.id)?.roleIds).not.toContain(
      guest.id,
    )
    const overview = await adminOverview(alice)
    expect(overview.roles.map((role) => role.id)).not.toContain(guest.id)
    expect(overview.audit.map((entry) => entry.type)).toEqual(
      expect.arrayContaining(['role.created', 'role.updated', 'role.deleted', 'member.roles']),
    )
  })

  it('el propietario siempre conserva todos los permisos aunque tenga roles propios sin permisos', async () => {
    const { alice } = await setup()
    const empty = await createRole(alice, { name: 'Sin permisos', permissions: [] })
    expect((await assignRoles(alice, alice.user.id, [empty.id])).statusCode).toBe(200)
    const boot = await bootstrap(app, alice)
    expect(boot.myPermissions).toEqual([...WORKSPACE_PERMISSION_KEYS])
  })

  it('setMemberCustomRoles revierte la sustitución completa si una inserción falla a medias', async () => {
    const { alice, bob } = await setup()
    const first = await createRole(alice, { name: 'Primero', permissions: [] })
    const second = await createRole(alice, { name: 'Segundo', permissions: [] })
    expect((await assignRoles(alice, bob.user.id, [first.id])).statusCode).toBe(200)

    const db = openDatabase(path.join(tempDir, 'nexo-test.db'))
    const roleIdsOfBob = () =>
      (
        db
          .prepare(
            'SELECT role_id FROM workspace_member_roles WHERE workspace_id = ? AND user_id = ?',
          )
          .all(alice.workspaceId, bob.user.id) as Array<{ role_id: string }>
      ).map((row) => row.role_id)
    expect(roleIdsOfBob()).toContain(first.id)

    // El segundo INSERT viola la clave foránea después de borrar el rol anterior.
    expect(() =>
      setMemberCustomRoles(db, alice.workspaceId, bob.user.id, [second.id, 'no-existe']),
    ).toThrow()
    expect(roleIdsOfBob()).toContain(first.id)
    expect(roleIdsOfBob()).not.toContain(second.id)

    // Sin error, la función también confirma la sustitución fuera de otra transacción.
    setMemberCustomRoles(db, alice.workspaceId, bob.user.id, [second.id])
    expect(roleIdsOfBob()).toContain(second.id)
    expect(roleIdsOfBob()).not.toContain(first.id)

    // Llamarla varias veces dentro de otra transacción no colisiona.
    tx(db, () => {
      setMemberCustomRoles(db, alice.workspaceId, bob.user.id, [first.id])
      setMemberCustomRoles(db, alice.workspaceId, bob.user.id, [second.id, first.id])
    })
    expect(roleIdsOfBob()).toEqual(expect.arrayContaining([first.id, second.id]))
    expect(() =>
      tx(db, () => {
        setMemberCustomRoles(db, alice.workspaceId, bob.user.id, [first.id])
        throw new Error('fallo exterior')
      }),
    ).toThrow('fallo exterior')
    expect(roleIdsOfBob()).toEqual(expect.arrayContaining([first.id, second.id]))
    db.close()
  })

  it('transfiere la propiedad manteniendo el rol base correcto en las asignaciones', async () => {
    const { alice, bob } = await setup()
    const promote = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${bob.user.id}`,
      { role: 'owner' },
    )
    expect(promote.statusCode, promote.body).toBe(200)
    const roles = await rolesOf(bob)
    const overview = await adminOverview(bob)
    const ownerRoleId = roleByKey(roles, 'owner').id
    const adminRoleId = roleByKey(roles, 'admin').id
    expect(overview.members.find((member) => member.id === bob.user.id)?.roleIds).toEqual([
      ownerRoleId,
    ])
    expect(overview.members.find((member) => member.id === alice.user.id)?.roleIds).toEqual([
      adminRoleId,
    ])
  })
})

describe('permisos del espacio: concesión y denegación', () => {
  it('manageChannels permite crear y archivar canales aunque la política lo restrinja', async () => {
    const { alice, bob, carol } = await setup()
    const restricted = await api(app, alice, 'PATCH', `/api/workspaces/${alice.workspaceId}`, {
      allowMemberChannelCreation: false,
    })
    expect(restricted.statusCode).toBe(200)
    const manager = await createRole(alice, { name: 'Canales', permissions: ['manageChannels'] })
    expect((await assignRoles(alice, bob.user.id, [manager.id])).statusCode).toBe(200)

    const denied = await api(app, carol, 'POST', `/api/workspaces/${alice.workspaceId}/channels`, {
      name: 'de-carol',
    })
    expect(denied.statusCode).toBe(403)
    const created = await createChannel(bob, 'de-bob')
    expect(created.name).toBe('de-bob')

    const ownerChannel = await createChannel(alice, 'de-alice')
    expect(
      (await api(app, carol, 'POST', `/api/channels/${ownerChannel.id}/archive`)).statusCode,
    ).toBe(403)
    const archived = await api(app, bob, 'POST', `/api/channels/${ownerChannel.id}/archive`)
    expect(archived.statusCode, archived.body).toBe(200)
    expect((archived.json() as ChannelSummary).archived).toBe(true)
    expect(
      (await api(app, bob, 'POST', `/api/channels/${ownerChannel.id}/unarchive`)).statusCode,
    ).toBe(200)
  })

  it('manageChannels incluye los emojis personalizados en el resumen de administración', async () => {
    const { alice, bob } = await setup()
    const raw = new DatabaseSync(path.join(tempDir, 'nexo-test.db'))
    raw
      .prepare(
        `INSERT INTO custom_emojis
         (id, workspace_id, name, normalized, mime, size, file_key, created_by, created_at)
         VALUES ('e-1', ?, 'fiesta', 'fiesta', 'image/png', 68, 'fiesta.png', ?, ?)`,
      )
      .run(alice.workspaceId, alice.user.id, new Date(clock).toISOString())
    raw.close()

    const manager = await createRole(alice, {
      name: 'Canales y emojis',
      permissions: ['manageChannels'],
    })
    expect((await assignRoles(alice, bob.user.id, [manager.id])).statusCode).toBe(200)
    const overview = await adminOverview(bob)
    expect(overview.emojis.map((emoji) => emoji.id)).toContain('e-1')
  })

  it('las invitaciones del resumen se ven como admin base y con createInvites', async () => {
    const { alice, bob, carol } = await setup()
    const created = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/invites`, {
      label: 'Equipo de prueba',
    })
    expect(created.statusCode, created.body).toBe(201)

    const roles = await rolesOf(alice)
    const adminRole = roleByKey(roles, 'admin')
    const editedAdmin = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/roles/${adminRole.id}`,
      { permissions: ['useCalls'] },
    )
    expect(editedAdmin.statusCode, editedAdmin.body).toBe(200)
    expect(
      (
        await api(
          app,
          alice,
          'PATCH',
          `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}`,
          { role: 'admin' },
        )
      ).statusCode,
    ).toBe(200)
    const adminOverviewForCarol = await adminOverview(carol)
    expect(adminOverviewForCarol.invites.map((invite) => invite.id)).toContain(
      (created.json() as { invite: { id: string } }).invite.id,
    )

    const inviter = await createRole(alice, {
      name: 'Invitador del panel',
      permissions: ['createInvites'],
    })
    expect((await assignRoles(alice, bob.user.id, [inviter.id])).statusCode).toBe(200)
    const overviewForBob = await adminOverview(bob)
    expect(overviewForBob.invites.map((invite) => invite.id)).toContain(
      (created.json() as { invite: { id: string } }).invite.id,
    )
  })

  it('manageMembers permite suspender y reactivar sin poder tocar a administradores', async () => {
    const { alice, bob, carol, dave } = await setup()
    const manager = await createRole(alice, { name: 'Personas', permissions: ['manageMembers'] })
    expect((await assignRoles(alice, bob.user.id, [manager.id])).statusCode).toBe(200)
    const promoted = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/members/${dave.user.id}`,
      { role: 'admin' },
    )
    expect(promoted.statusCode).toBe(200)

    const denied = await api(
      app,
      carol,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${dave.user.id}/suspend`,
      { suspended: true },
    )
    expect(denied.statusCode).toBe(403)
    const suspendAdmin = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${dave.user.id}/suspend`,
      { suspended: true },
    )
    expect(suspendAdmin.statusCode).toBe(403)
    const suspend = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}/suspend`,
      { suspended: true },
    )
    expect(suspend.statusCode, suspend.body).toBe(200)
    expect(
      (await api(app, carol, 'GET', `/api/workspaces/${alice.workspaceId}/bootstrap`)).statusCode,
    ).toBe(404)
    const reactivate = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}/suspend`,
      { suspended: false },
    )
    expect(reactivate.statusCode, reactivate.body).toBe(200)
    expect(
      (await api(app, carol, 'GET', `/api/workspaces/${alice.workspaceId}/bootstrap`)).statusCode,
    ).toBe(200)
  })

  it('removeMembers permite expulsar miembros sin tocar a propietario ni administradores', async () => {
    const { alice, bob, carol, dave } = await setup()
    const remover = await createRole(alice, { name: 'Expulsor', permissions: ['removeMembers'] })
    expect((await assignRoles(alice, bob.user.id, [remover.id])).statusCode).toBe(200)
    expect(
      (
        await api(
          app,
          alice,
          'PATCH',
          `/api/workspaces/${alice.workspaceId}/members/${dave.user.id}`,
          { role: 'admin' },
        )
      ).statusCode,
    ).toBe(200)

    const denied = await api(
      app,
      carol,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/members/${dave.user.id}`,
    )
    expect(denied.statusCode).toBe(403)
    const removeAdmin = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/members/${dave.user.id}`,
    )
    expect(removeAdmin.statusCode).toBe(403)
    const removeOwner = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/members/${alice.user.id}`,
    )
    expect(removeOwner.statusCode).toBe(403)
    const removed = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/members/${carol.user.id}`,
    )
    expect(removed.statusCode, removed.body).toBe(200)
    expect(
      (await api(app, carol, 'GET', `/api/workspaces/${alice.workspaceId}/bootstrap`)).statusCode,
    ).toBe(404)
  })

  it('createInvites permite gestionar invitaciones y deniega al resto', async () => {
    const { alice, bob, carol } = await setup()
    const inviter = await createRole(alice, { name: 'Invitador', permissions: ['createInvites'] })
    expect((await assignRoles(alice, bob.user.id, [inviter.id])).statusCode).toBe(200)

    expect(
      (await api(app, carol, 'GET', `/api/workspaces/${alice.workspaceId}/invites`)).statusCode,
    ).toBe(403)
    expect(
      (
        await api(app, carol, 'POST', `/api/workspaces/${alice.workspaceId}/invites`, {
          label: 'No',
        })
      ).statusCode,
    ).toBe(403)
    const created = await api(app, bob, 'POST', `/api/workspaces/${alice.workspaceId}/invites`, {
      label: 'Equipo',
      maxUses: 3,
    })
    expect(created.statusCode, created.body).toBe(201)
    const invite = (created.json() as { invite: { id: string } }).invite
    const listed = await api(app, bob, 'GET', `/api/workspaces/${alice.workspaceId}/invites`)
    expect(listed.statusCode).toBe(200)
    expect(
      (listed.json() as { invites: Array<{ id: string }> }).invites.map((item) => item.id),
    ).toContain(invite.id)
    expect(
      (await api(app, bob, 'DELETE', `/api/workspaces/${alice.workspaceId}/invites/${invite.id}`))
        .statusCode,
    ).toBe(200)
  })

  it('manageAgents permite crear, editar y rotar tokens de agentes y deniega al resto', async () => {
    const { alice, bob, carol, general } = await setup()
    const agentManager = await createRole(alice, { name: 'Agentes', permissions: ['manageAgents'] })
    expect((await assignRoles(alice, bob.user.id, [agentManager.id])).statusCode).toBe(200)

    const denied = await api(app, carol, 'POST', `/api/workspaces/${alice.workspaceId}/agents`, {
      name: 'Intruso',
      channelIds: [general.id],
    })
    expect(denied.statusCode).toBe(403)
    const created = await api(app, bob, 'POST', `/api/workspaces/${alice.workspaceId}/agents`, {
      name: 'Bot de prueba',
      channelIds: [general.id],
    })
    expect(created.statusCode, created.body).toBe(201)
    const agent = (created.json() as { agent: AgentSummary }).agent
    const patched = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/agents/${agent.id}`,
      { title: 'Asistente' },
    )
    expect(patched.statusCode, patched.body).toBe(200)
    const token = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/agents/${agent.id}/token`,
    )
    expect(token.statusCode, token.body).toBe(200)
    expect(typeof (token.json() as { token: string }).token).toBe('string')
  })

  it('moderateMessages permite borrar mensajes ajenos y deniega al resto', async () => {
    const { alice, bob, carol, dave, general } = await setup()
    const moderator = await createRole(alice, {
      name: 'Moderador',
      permissions: ['moderateMessages'],
    })
    const messageByDave = await sendMessage(dave, general.id, 'Mensaje a moderar')
    expect(messageByDave.statusCode, messageByDave.body).toBe(201)
    const first = await sendMessage(carol, general.id, 'Carol intenta moderar')
    const firstId = (first.json() as { id: string }).id
    expect((await api(app, carol, 'DELETE', `/api/messages/${firstId}`)).statusCode).toBe(200)

    const second = await sendMessage(dave, general.id, 'Otro mensaje')
    const secondId = (second.json() as { id: string }).id
    const denied = await api(app, carol, 'DELETE', `/api/messages/${secondId}`)
    expect(denied.statusCode).toBe(403)

    expect((await assignRoles(alice, bob.user.id, [moderator.id])).statusCode).toBe(200)
    const allowed = await api(app, bob, 'DELETE', `/api/messages/${secondId}`)
    expect(allowed.statusCode, allowed.body).toBe(200)
  })

  it('viewAudit permite ver la auditoría y limita el resto de secciones de administración', async () => {
    const { alice, bob, carol, general } = await setup()
    await sendMessage(alice, general.id, 'Hola')
    const auditor = await createRole(alice, { name: 'Auditor', permissions: ['viewAudit'] })
    expect((await assignRoles(alice, bob.user.id, [auditor.id])).statusCode).toBe(200)

    expect(
      (await api(app, carol, 'GET', `/api/workspaces/${alice.workspaceId}/audit`)).statusCode,
    ).toBe(403)
    const audit = await api(app, bob, 'GET', `/api/workspaces/${alice.workspaceId}/audit`)
    expect(audit.statusCode).toBe(200)
    expect((audit.json() as { entries: unknown[] }).entries.length).toBeGreaterThan(0)
    const overview = await adminOverview(bob)
    expect(overview.audit.length).toBeGreaterThan(0)
    expect(overview.invites).toEqual([])
    expect(overview.channels).toEqual([])
    expect(overview.emojis).toEqual([])
    expect(overview.myPermissions).toEqual(expect.arrayContaining(['viewAudit', 'useCalls']))
    expect(overview.myPermissions).not.toContain('manageAgents')
  })

  it('el propietario usa llamadas aunque su rol base no tenga useCalls y un miembro sin permiso no', async () => {
    const { alice, bob, general } = await setup()
    const roles = await rolesOf(alice)
    const raw = new DatabaseSync(path.join(tempDir, 'nexo-test.db'))
    raw
      .prepare('UPDATE workspace_roles SET permissions = ? WHERE id = ?')
      .run('[]', roleByKey(roles, 'owner').id)
    raw
      .prepare('UPDATE workspace_roles SET permissions = ? WHERE id = ?')
      .run('[]', roleByKey(roles, 'member').id)
    raw.close()
    expect((await bootstrap(app, alice)).myPermissions).toEqual([...WORKSPACE_PERMISSION_KEYS])
    expect((await bootstrap(app, bob)).myPermissions).not.toContain('useCalls')

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const aliceWs = new WsClient(wsUrl, alice.cookie)
    await aliceWs.waitFor('hello')
    aliceWs.send({ type: 'call.join', channelId: general.id })
    const ownerJoined = await aliceWs.waitFor('call.joined')
    expect(ownerJoined.call.channelId).toBe(general.id)
    expect(
      (ownerJoined.call.participants as Array<{ userId: string }>).some(
        (participant) => participant.userId === alice.user.id,
      ),
    ).toBe(true)

    const bobWs = new WsClient(wsUrl, bob.cookie)
    await bobWs.waitFor('hello')
    bobWs.send({ type: 'call.join', channelId: general.id })
    const denied = await bobWs.waitFor('call.error')
    expect(denied).toMatchObject({ channelId: general.id, code: 'forbidden' })

    aliceWs.send({ type: 'call.leave', channelId: general.id })
    aliceWs.close()
    bobWs.close()
  })

  it('useCalls controla llamadas en el servidor y el rol de miembro se puede editar', async () => {
    const { alice, bob, carol, general } = await setup()
    const roles = await rolesOf(alice)
    const memberRole = roleByKey(roles, 'member')
    const edited = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/roles/${memberRole.id}`,
      { permissions: [] },
    )
    expect(edited.statusCode, edited.body).toBe(200)
    expect((await bootstrap(app, bob)).myPermissions).not.toContain('useCalls')

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const bobWs = new WsClient(wsUrl, bob.cookie)
    await bobWs.waitFor('hello')
    bobWs.send({ type: 'call.join', channelId: general.id })
    const denied = await bobWs.waitFor('call.error')
    expect(denied).toMatchObject({ channelId: general.id, code: 'forbidden' })
    expect((await api(app, bob, 'GET', '/api/calls')).statusCode).toBe(200)

    const caller = await createRole(alice, { name: 'Llamadas', permissions: ['useCalls'] })
    expect((await assignRoles(alice, bob.user.id, [caller.id])).statusCode).toBe(200)
    bobWs.send({ type: 'call.join', channelId: general.id })
    const joined = await bobWs.waitFor('call.joined')
    expect(joined.call.channelId).toBe(general.id)
    const listed = await api(app, bob, 'GET', '/api/calls')
    expect(
      (listed.json() as { calls: Array<{ channelId: string }> }).calls.map(
        (call) => call.channelId,
      ),
    ).toEqual([general.id])
    const carolCalls = await api(app, carol, 'GET', '/api/calls')
    expect((carolCalls.json() as { calls: unknown[] }).calls).toEqual([])
    bobWs.send({ type: 'call.leave', channelId: general.id })
    bobWs.close()
  })
})

describe('canales privados con personas y roles permitidos', () => {
  it('da acceso por rol o por persona, lo quita al cambiar el rol y respeta la privacidad', async () => {
    const { alice, bob, carol, dave } = await setup()
    const design = await createRole(alice, { name: 'Diseño', permissions: ['useCalls'] })
    expect((await assignRoles(alice, bob.user.id, [design.id])).statusCode).toBe(200)

    const secret = await createChannel(alice, 'secreto', {
      kind: 'private',
      accessRoleIds: [design.id],
      accessUserIds: [carol.user.id],
    })
    expect(secret.kind).toBe('private')
    expect(secret.accessRoleIds).toEqual([design.id])
    expect(secret.accessUserIds).toEqual(expect.arrayContaining([alice.user.id, carol.user.id]))

    const bobBoot = await bootstrap(app, bob)
    const carolBoot = await bootstrap(app, carol)
    const daveBoot = await bootstrap(app, dave)
    expect(bobBoot.channels.some((channel) => channel.id === secret.id)).toBe(true)
    expect(carolBoot.channels.some((channel) => channel.id === secret.id)).toBe(true)
    expect(daveBoot.channels.some((channel) => channel.id === secret.id)).toBe(false)
    expect(daveBoot.discover.some((channel) => channel.id === secret.id)).toBe(false)

    expect((await api(app, bob, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(200)
    expect((await api(app, carol, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(
      200,
    )
    expect((await api(app, dave, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(
      404,
    )
    expect((await sendMessage(bob, secret.id, 'Propuesta privada')).statusCode).toBe(201)
    expect((await sendMessage(dave, secret.id, 'No debería')).statusCode).toBe(404)

    // Quitar el rol retira el acceso; volver a asignarlo lo devuelve.
    expect((await assignRoles(alice, bob.user.id, [])).statusCode).toBe(200)
    expect((await api(app, bob, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(404)
    expect((await bootstrap(app, bob)).channels.some((channel) => channel.id === secret.id)).toBe(
      false,
    )
    expect((await assignRoles(alice, bob.user.id, [design.id])).statusCode).toBe(200)
    expect((await api(app, bob, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(200)

    // Sobrescribir la lista de acceso retira a Bob y conserva a Carol y a Alice.
    const updated = await patchChannelPermissions(alice, secret.id, {
      accessRoleIds: [],
      accessUserIds: [alice.user.id, carol.user.id],
    })
    expect(updated.statusCode, updated.body).toBe(200)
    expect((updated.json() as ChannelSummary).accessRoleIds).toEqual([])
    expect((await api(app, bob, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(404)
    expect((await api(app, carol, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(
      200,
    )

    // Añadir y quitar personas mantiene sincronizada la lista de acceso.
    const addDave = await api(app, alice, 'POST', `/api/channels/${secret.id}/members`, {
      userId: dave.user.id,
    })
    expect(addDave.statusCode, addDave.body).toBe(200)
    expect((addDave.json() as ChannelSummary).accessUserIds).toEqual(
      expect.arrayContaining([alice.user.id, carol.user.id, dave.user.id]),
    )
    expect((await api(app, dave, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(
      200,
    )
    const removeDave = await api(
      app,
      alice,
      'DELETE',
      `/api/channels/${secret.id}/members/${dave.user.id}`,
    )
    expect(removeDave.statusCode, removeDave.body).toBe(200)
    expect((await api(app, dave, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(
      404,
    )
    const afterRemoveDave = (await bootstrap(app, alice)).channels.find(
      (channel) => channel.id === secret.id,
    )
    expect(afterRemoveDave?.memberIds).not.toContain(dave.user.id)
    expect(afterRemoveDave?.accessUserIds).not.toContain(dave.user.id)

    // Al pasar a público se vacían las listas privadas y cualquier miembro puede unirse.
    const makePublic = await patchChannelPermissions(alice, secret.id, { kind: 'public' })
    expect(makePublic.statusCode, makePublic.body).toBe(200)
    const publicSummary = makePublic.json() as ChannelSummary
    expect(publicSummary.kind).toBe('public')
    expect(publicSummary.accessRoleIds).toEqual([])
    expect(publicSummary.accessUserIds).toEqual([])
    expect((await api(app, dave, 'POST', `/api/channels/${secret.id}/join`)).statusCode).toBe(200)
    expect((await api(app, dave, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(
      200,
    )

    const invalidRole = await patchChannelPermissions(alice, secret.id, {
      kind: 'private',
      accessRoleIds: ['no-existe'],
    })
    expect(invalidRole.statusCode).toBe(400)
    const invalidUser = await patchChannelPermissions(alice, secret.id, {
      kind: 'private',
      accessUserIds: ['no-existe'],
    })
    expect(invalidUser.statusCode).toBe(400)
  })

  it('permite expulsar de un canal privado a un miembro que tiene un rol con acceso', async () => {
    const { alice, bob, carol } = await setup()
    const design = await createRole(alice, { name: 'Diseño', permissions: [] })
    expect((await assignRoles(alice, bob.user.id, [design.id])).statusCode).toBe(200)
    const secret = await createChannel(alice, 'con-rol', {
      kind: 'private',
      accessRoleIds: [design.id],
      accessUserIds: [carol.user.id],
    })
    expect(secret.memberIds).toEqual(
      expect.arrayContaining([alice.user.id, bob.user.id, carol.user.id]),
    )

    const removeBob = await api(
      app,
      alice,
      'DELETE',
      `/api/channels/${secret.id}/members/${bob.user.id}`,
    )
    expect(removeBob.statusCode, removeBob.body).toBe(200)
    expect((await api(app, bob, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(404)
    const summary = (await bootstrap(app, alice)).channels.find(
      (channel) => channel.id === secret.id,
    )
    expect(summary?.memberIds).not.toContain(bob.user.id)
    expect(summary?.accessUserIds).not.toContain(bob.user.id)
    expect(summary?.memberIds).toEqual(expect.arrayContaining([alice.user.id, carol.user.id]))
    // El acceso por rol sigue configurado para el resto de personas con ese rol.
    expect(summary?.accessRoleIds).toContain(design.id)
  })

  it('añade a channel_members si la persona ya estaba en la lista de acceso de un canal privado', async () => {
    const { alice, carol } = await setup()
    const secret = await createChannel(alice, 'solo-acceso', {
      kind: 'private',
      accessUserIds: [carol.user.id],
    })
    // Simula una lista de acceso con la persona presente pero sin fila activa.
    const raw = new DatabaseSync(path.join(tempDir, 'nexo-test.db'))
    raw
      .prepare('DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?')
      .run(secret.id, carol.user.id)
    raw.close()
    expect((await bootstrap(app, carol)).channels.some((channel) => channel.id === secret.id)).toBe(
      false,
    )

    const added = await api(app, alice, 'POST', `/api/channels/${secret.id}/members`, {
      userId: carol.user.id,
    })
    expect(added.statusCode, added.body).toBe(200)
    const summary = added.json() as ChannelSummary
    expect(summary.memberIds).toContain(carol.user.id)
    expect(summary.accessUserIds).toContain(carol.user.id)
    expect((await bootstrap(app, carol)).channels.some((channel) => channel.id === secret.id)).toBe(
      true,
    )
  })

  it('añadir miembros no resincroniza los canales privados, pero cambiar sus accesos sí', async () => {
    const { alice, bob, invite } = await setup()
    const design = await createRole(alice, { name: 'Diseño para accesos', permissions: [] })
    expect((await assignRoles(alice, bob.user.id, [design.id])).statusCode).toBe(200)
    const secret = await createChannel(alice, 'sin-resync', {
      kind: 'private',
      accessRoleIds: [design.id],
    })
    const dbPath = path.join(tempDir, 'nexo-test.db')
    const raw = new DatabaseSync(dbPath)
    raw
      .prepare('DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?')
      .run(secret.id, bob.user.id)
    raw.close()
    const readIds = (table: 'channel_members' | 'channel_access_users') => {
      const connection = new DatabaseSync(dbPath)
      const rows = connection
        .prepare(`SELECT user_id FROM ${table} WHERE channel_id = ? ORDER BY user_id`)
        .all(secret.id) as Array<{ user_id: string }>
      connection.close()
      return rows.map((row) => row.user_id)
    }
    expect(readIds('channel_members')).toEqual([alice.user.id])
    const accessBefore = readIds('channel_access_users')

    const eva = await register(app, 'Eva', 'eva@example.com', invite)
    const fran = await register(app, 'Fran', 'fran@example.com', invite)
    expect(readIds('channel_members')).toEqual([alice.user.id])
    expect(readIds('channel_access_users')).toEqual(accessBefore)
    expect((await bootstrap(app, eva)).channels.some((channel) => channel.id === secret.id)).toBe(
      false,
    )
    expect((await bootstrap(app, fran)).channels.some((channel) => channel.id === secret.id)).toBe(
      false,
    )

    // Cambiar de forma explícita los roles de acceso vuelve a sincronizar el canal.
    const synced = await patchChannelPermissions(alice, secret.id, {
      accessRoleIds: [design.id],
    })
    expect(synced.statusCode, synced.body).toBe(200)
    const summary = synced.json() as ChannelSummary
    expect(summary.memberIds).toEqual(expect.arrayContaining([alice.user.id, bob.user.id]))
    expect((await api(app, bob, 'GET', `/api/channels/${secret.id}/messages`)).statusCode).toBe(200)
  })

  it('no da acceso automático al propietario en canales privados ajenos', async () => {
    const { alice, bob } = await setup()
    const bobPrivate = await createChannel(bob, 'privado-de-bob', { kind: 'private' })
    expect(bobPrivate.memberIds).toEqual([bob.user.id])
    expect(
      (await api(app, alice, 'GET', `/api/channels/${bobPrivate.id}/messages`)).statusCode,
    ).toBe(404)
    expect(
      (await bootstrap(app, alice)).channels.some((channel) => channel.id === bobPrivate.id),
    ).toBe(false)
    expect((await api(app, bob, 'GET', `/api/channels/${bobPrivate.id}/messages`)).statusCode).toBe(
      200,
    )
  })
})

describe('permisos por canal: herencia, sobrescritura y denegaciones', () => {
  it('hereda permisos del espacio y permite sobrescribir escribir, reaccionar, hilos, invitar y gestionar', async () => {
    const { alice, bob, carol, dave, invite } = await setup()
    const eve = await register(app, 'Eve', 'eve@example.com', invite)
    const staff = await createRole(alice, { name: 'Equipo del canal', permissions: [] })
    expect((await assignRoles(alice, bob.user.id, [staff.id])).statusCode).toBe(200)
    expect(
      (
        await api(
          app,
          alice,
          'PATCH',
          `/api/workspaces/${alice.workspaceId}/members/${dave.user.id}`,
          { role: 'admin' },
        )
      ).statusCode,
    ).toBe(200)

    const channel = await createChannel(alice, 'proyecto')
    for (const client of [bob, carol, dave]) {
      expect((await api(app, client, 'POST', `/api/channels/${channel.id}/join`)).statusCode).toBe(
        200,
      )
    }
    const ownerMessage = await sendMessage(alice, channel.id, 'Mensaje inicial')
    expect(ownerMessage.statusCode, ownerMessage.body).toBe(201)
    const messageId = (ownerMessage.json() as { id: string }).id

    // Herencia: cualquier miembro con acceso puede escribir, reaccionar, abrir hilos e invitar.
    const inheritedWrite = await sendMessage(bob, channel.id, 'Hola con herencia')
    expect(inheritedWrite.statusCode, inheritedWrite.body).toBe(201)
    expect(
      (await api(app, carol, 'POST', `/api/messages/${messageId}/reactions`, { emoji: '👍' }))
        .statusCode,
    ).toBe(200)
    const inheritedThread = await sendMessage(carol, channel.id, 'Respuesta en hilo', {
      parentId: messageId,
    })
    expect(inheritedThread.statusCode, inheritedThread.body).toBe(201)
    const inheritedInvite = await api(app, bob, 'POST', `/api/channels/${channel.id}/members`, {
      userId: eve.user.id,
    })
    expect(inheritedInvite.statusCode, inheritedInvite.body).toBe(200)
    expect((await api(app, dave, 'POST', `/api/channels/${channel.id}/archive`)).statusCode).toBe(
      200,
    )
    expect((await api(app, dave, 'POST', `/api/channels/${channel.id}/unarchive`)).statusCode).toBe(
      200,
    )

    // Escribir: solo el rol permitido; ni siquiera un administrador entra si no está en la regla.
    const writeOverride = await patchChannelPermissions(alice, channel.id, {
      permissionOverrides: { write: { roleIds: [staff.id], userIds: [carol.user.id] } },
    })
    expect(writeOverride.statusCode, writeOverride.body).toBe(200)
    expect((await sendMessage(bob, channel.id, 'Bob puede escribir')).statusCode).toBe(201)
    expect((await sendMessage(carol, channel.id, 'Carol puede escribir')).statusCode).toBe(201)
    expect((await sendMessage(dave, channel.id, 'Admin sin permiso')).statusCode).toBe(403)
    expect((await sendMessage(alice, channel.id, 'Propietaria siempre')).statusCode).toBe(201)
    const carolBoot = await bootstrap(app, carol)
    expect(carolBoot.channels.find((item) => item.id === channel.id)?.myPermissions).toMatchObject({
      write: true,
      manageChannel: false,
    })

    // Reaccionar: solo Carol por persona; Bob y el administrador quedan fuera.
    expect(
      (
        await patchChannelPermissions(alice, channel.id, {
          permissionOverrides: { react: { roleIds: [], userIds: [carol.user.id] } },
        })
      ).statusCode,
    ).toBe(200)
    expect(
      (await api(app, carol, 'POST', `/api/messages/${messageId}/reactions`, { emoji: '🎉' }))
        .statusCode,
    ).toBe(200)
    expect(
      (await api(app, bob, 'POST', `/api/messages/${messageId}/reactions`, { emoji: '🎉' }))
        .statusCode,
    ).toBe(403)
    expect(
      (await api(app, dave, 'POST', `/api/messages/${messageId}/reactions`, { emoji: '🎉' }))
        .statusCode,
    ).toBe(403)

    // Abrir hilos: solo el rol Equipo; Carol puede escribir pero no abrir hilos.
    expect(
      (
        await patchChannelPermissions(alice, channel.id, {
          permissionOverrides: { openThreads: { roleIds: [staff.id], userIds: [] } },
        })
      ).statusCode,
    ).toBe(200)
    expect(
      (await sendMessage(bob, channel.id, 'Bob abre hilo', { parentId: messageId })).statusCode,
    ).toBe(201)
    expect(
      (await sendMessage(carol, channel.id, 'Carol no abre hilo', { parentId: messageId }))
        .statusCode,
    ).toBe(403)

    // Invitar: solo Carol; Bob queda denegado.
    expect(
      (
        await patchChannelPermissions(alice, channel.id, {
          permissionOverrides: { invite: { roleIds: [], userIds: [carol.user.id] } },
        })
      ).statusCode,
    ).toBe(200)
    const bobInvite = await api(app, bob, 'POST', `/api/channels/${channel.id}/members`, {
      userId: eve.user.id,
    })
    expect(bobInvite.statusCode).toBe(403)
    const carolInvite = await api(app, carol, 'POST', `/api/channels/${channel.id}/members`, {
      userId: eve.user.id,
    })
    expect(carolInvite.statusCode, carolInvite.body).toBe(200)

    // Gestionar el canal: solo el rol Equipo; el administrador Dave queda denegado.
    expect(
      (
        await patchChannelPermissions(alice, channel.id, {
          permissionOverrides: { manageChannel: { roleIds: [staff.id], userIds: [] } },
        })
      ).statusCode,
    ).toBe(200)
    expect((await api(app, dave, 'POST', `/api/channels/${channel.id}/archive`)).statusCode).toBe(
      403,
    )
    expect((await api(app, carol, 'POST', `/api/channels/${channel.id}/archive`)).statusCode).toBe(
      403,
    )
    expect(
      (
        await api(app, carol, 'PATCH', `/api/channels/${channel.id}/permissions`, {
          permissionOverrides: {},
        })
      ).statusCode,
    ).toBe(403)
    expect(
      (
        await api(app, dave, 'PATCH', `/api/channels/${channel.id}/permissions`, {
          permissionOverrides: {},
        })
      ).statusCode,
    ).toBe(403)
    expect((await api(app, bob, 'POST', `/api/channels/${channel.id}/archive`)).statusCode).toBe(
      200,
    )
    expect((await api(app, bob, 'POST', `/api/channels/${channel.id}/unarchive`)).statusCode).toBe(
      200,
    )

    // Volver a heredar: se limpian las sobrescrituras y todos vuelven a poder escribir.
    const reset = await patchChannelPermissions(bob, channel.id, { permissionOverrides: {} })
    expect(reset.statusCode, reset.body).toBe(200)
    expect((reset.json() as ChannelSummary).permissionOverrides).toEqual({})
    expect((await sendMessage(dave, channel.id, 'De vuelta con herencia')).statusCode).toBe(201)
    expect((await sendMessage(carol, channel.id, 'Hola otra vez')).statusCode).toBe(201)
    const bobBoot = await bootstrap(app, bob)
    expect(bobBoot.channels.find((item) => item.id === channel.id)?.myPermissions).toMatchObject({
      write: true,
      react: true,
      openThreads: true,
      invite: true,
      manageChannel: false,
    })

    // Validación de reglas.
    const invalidKey = await api(app, alice, 'PATCH', `/api/channels/${channel.id}/permissions`, {
      permissionOverrides: { volar: { roleIds: [], userIds: [] } },
    })
    expect(invalidKey.statusCode).toBe(400)
    const invalidRole = await patchChannelPermissions(alice, channel.id, {
      permissionOverrides: { write: { roleIds: ['no-existe'], userIds: [] } },
    })
    expect(invalidRole.statusCode).toBe(400)
    const invalidUser = await patchChannelPermissions(alice, channel.id, {
      permissionOverrides: { write: { roleIds: [], userIds: ['no-existe'] } },
    })
    expect(invalidUser.statusCode).toBe(400)
  })

  it('crear temas de foro exige write y responder exige openThreads', async () => {
    const { alice, bob } = await setup()
    const forum = await createChannel(alice, 'foro-permisos', { channelType: 'forum' })
    expect((await api(app, bob, 'POST', `/api/channels/${forum.id}/join`)).statusCode).toBe(200)

    // Bob puede escribir pero no abrir hilos: crea un tema y no puede responder.
    const threadsOnlyOwner = await patchChannelPermissions(alice, forum.id, {
      permissionOverrides: { openThreads: { roleIds: [], userIds: [alice.user.id] } },
    })
    expect(threadsOnlyOwner.statusCode, threadsOnlyOwner.body).toBe(200)
    const topic = await api(app, bob, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'Tema sin permiso de hilos',
      content: 'Bob puede abrir el tema porque tiene write.',
    })
    expect(topic.statusCode, topic.body).toBe(201)
    const postId = (topic.json() as { post: { id: string } }).post.id
    const reply = await api(app, bob, 'POST', `/api/channels/${forum.id}/messages`, {
      parentId: postId,
      content: 'Respuesta bloqueada por openThreads',
    })
    expect(reply.statusCode).toBe(403)

    // Sin write, ni siquiera con openThreads permitido, no puede crear temas.
    const writeOnlyOwner = await patchChannelPermissions(alice, forum.id, {
      permissionOverrides: {
        write: { roleIds: [], userIds: [alice.user.id] },
        openThreads: { roleIds: [], userIds: [alice.user.id, bob.user.id] },
      },
    })
    expect(writeOnlyOwner.statusCode, writeOnlyOwner.body).toBe(200)
    const blockedTopic = await api(app, bob, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'Tema sin write',
      content: 'No debería crearse.',
    })
    expect(blockedTopic.statusCode).toBe(403)
  })

  it('el creador no administrador modera su foro y otro miembro sin permiso no', async () => {
    const { alice, bob, carol } = await setup()
    const forum = await createChannel(bob, 'foro-de-bob', { channelType: 'forum' })
    const restricted = await patchChannelPermissions(alice, forum.id, {
      permissionOverrides: { manageChannel: { roleIds: [], userIds: [alice.user.id] } },
    })
    expect(restricted.statusCode, restricted.body).toBe(200)
    const topic = await api(app, bob, 'POST', `/api/channels/${forum.id}/forum/topics`, {
      title: 'Tema del creador',
      content: 'Bob crea y modera su propio foro.',
    })
    expect(topic.statusCode, topic.body).toBe(201)
    const topicId = (topic.json() as { topic: { id: string } }).topic.id

    expect((await api(app, carol, 'POST', `/api/channels/${forum.id}/join`)).statusCode).toBe(200)
    const carolClose = await api(app, carol, 'PATCH', `/api/forum/topics/${topicId}/state`, {
      state: 'closed',
    })
    expect(carolClose.statusCode).toBe(403)
    const bobClose = await api(app, bob, 'PATCH', `/api/forum/topics/${topicId}/state`, {
      state: 'closed',
    })
    expect(bobClose.statusCode, bobClose.body).toBe(200)
    expect((bobClose.json() as { topic: { state: string } }).topic.state).toBe('closed')
  })

  it('comprueba permisos de canal para agentes como miembros en el servicio de mensajes', () => {
    const db = openDatabase(':memory:')
    const now = '2026-12-20T10:00:00.000Z'
    for (const [id, email, name] of [
      ['u-owner', 'owner@example.com', 'Owner'],
      ['u-agent', 'agent@example.com', 'Agente'],
    ] as const) {
      db.prepare(
        `INSERT INTO users (id, email, name, avatar_color, password_hash, created_at)
         VALUES (?, ?, ?, '#2f8f7a', 'x', ?)`,
      ).run(id, email, name, now)
    }
    db.prepare(
      `INSERT INTO workspaces (id, name, slug, description, invite_code, created_by, created_at, color, allow_member_channel_creation, updated_at)
       VALUES ('w-1', 'Espacio', 'espacio-1', '', 'CODE1', 'u-owner', ?, '#2f8f7a', 1, ?)`,
    ).run(now, now)
    db.prepare(
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES
        ('w-1', 'u-owner', 'owner', ?), ('w-1', 'u-agent', 'member', ?)`,
    ).run(now, now)
    db.prepare(
      `INSERT INTO channels (id, workspace_id, name, description, kind, created_by, created_at)
       VALUES ('c-1', 'w-1', 'general', '', 'public', 'u-owner', ?)`,
    ).run(now)
    db.prepare(
      `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES
        ('c-1', 'u-owner', 'owner', ?), ('c-1', 'u-agent', 'member', ?)`,
    ).run(now, now)
    db.prepare(
      `INSERT INTO workspace_roles (id, workspace_id, name, color, permissions, builtin_key, created_at, updated_at)
       VALUES
        ('r-owner', 'w-1', 'Propietario', '#2f8f7a', '["manageChannels","manageMembers","removeMembers","createInvites","manageAgents","moderateMessages","viewAudit","useCalls"]', 'owner', ?, ?),
        ('r-admin', 'w-1', 'Administrador', '#5b7fc7', '["manageChannels","manageMembers","removeMembers","createInvites","manageAgents","moderateMessages","viewAudit","useCalls"]', 'admin', ?, ?),
        ('r-member', 'w-1', 'Miembro', '#6b7280', '["useCalls"]', 'member', ?, ?)`,
    ).run(now, now, now, now, now, now)
    db.prepare(
      `INSERT INTO workspace_member_roles (workspace_id, user_id, role_id, assigned_at) VALUES
        ('w-1', 'u-owner', 'r-owner', ?), ('w-1', 'u-agent', 'r-member', ?)`,
    ).run(now, now)
    db.prepare(
      `INSERT INTO workspace_roles (id, workspace_id, name, color, permissions, builtin_key, created_at, updated_at)
       VALUES ('r-agent', 'w-1', 'Agente de canal', '#d07a4a', '[]', NULL, ?, ?)`,
    ).run(now, now)
    db.prepare(
      `INSERT INTO workspace_member_roles (workspace_id, user_id, role_id, assigned_at)
       VALUES ('w-1', 'u-agent', 'r-agent', ?)`,
    ).run(now)

    const hub = new RealtimeHub(db)
    const agentUser = db
      .prepare("SELECT * FROM users WHERE id = 'u-agent'")
      .get() as unknown as Parameters<typeof createMessage>[3]['user']
    const channel = () =>
      db.prepare("SELECT * FROM channels WHERE id = 'c-1'").get() as Parameters<
        typeof effectiveChannelPermission
      >[1]

    // Con herencia, el agente puede escribir.
    const first = createMessage(db, hub, {} as AgentManager, {
      channelId: 'c-1',
      user: agentUser,
      content: 'Hola desde el agente',
    })
    expect(first.message.content).toBe('Hola desde el agente')

    // Sobrescribir escribir para otro rol deja al agente fuera; el propietario sigue dentro.
    db.prepare(`UPDATE channels SET permission_overrides = ? WHERE id = 'c-1'`).run(
      JSON.stringify({ write: { roleIds: ['r-owner'], userIds: [] } }),
    )
    expect(effectiveChannelPermission(db, channel(), 'u-agent', 'write')).toBe(false)
    expect(effectiveChannelPermission(db, channel(), 'u-owner', 'write')).toBe(true)
    expect(() =>
      createMessage(db, hub, {} as AgentManager, {
        channelId: 'c-1',
        user: agentUser,
        content: 'No debería pasar',
      }),
    ).toThrowError(/No tienes permiso para escribir/)
    expect(
      (db.prepare('SELECT COUNT(*) AS count FROM messages').get() as { count: number }).count,
    ).toBe(1)

    // Incluir el rol del agente le devuelve el permiso.
    db.prepare(`UPDATE channels SET permission_overrides = ? WHERE id = 'c-1'`).run(
      JSON.stringify({ write: { roleIds: ['r-agent'], userIds: [] } }),
    )
    expect(effectiveChannelPermission(db, channel(), 'u-agent', 'write')).toBe(true)
    const second = createMessage(db, hub, {} as AgentManager, {
      channelId: 'c-1',
      user: agentUser,
      content: 'Ahora sí',
    })
    expect(second.message.content).toBe('Ahora sí')

    // En un canal privado, el rol permitido da acceso y al quitarlo lo retira.
    db.prepare(`UPDATE channels SET kind = 'private' WHERE id = 'c-1'`).run()
    db.prepare(
      `INSERT INTO channel_access_roles (channel_id, role_id) VALUES ('c-1', 'r-agent')`,
    ).run()
    syncPrivateChannelMembers(db, 'c-1', now)
    expect(
      db
        .prepare(
          "SELECT 1 AS present FROM channel_members WHERE channel_id = 'c-1' AND user_id = 'u-agent'",
        )
        .get(),
    ).toBeTruthy()
    db.prepare(`DELETE FROM channel_access_roles WHERE channel_id = 'c-1'`).run()
    syncPrivateChannelMembers(db, 'c-1', now)
    expect(
      db
        .prepare(
          "SELECT 1 AS present FROM channel_members WHERE channel_id = 'c-1' AND user_id = 'u-agent'",
        )
        .get(),
    ).toBeUndefined()
    hub.closeAll()
    db.close()
  })
})
