import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  ActivityResponse,
  BootstrapResponse,
  ChannelMessagesResponse,
  ChannelSummary,
  Draft,
  DraftSummary,
  Message,
  NotificationsOverviewResponse,
  SearchResponse,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { api, bootstrap, type Client, register } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-dms-drafts-test-'))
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
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

async function createGroup(
  client: Client,
  userIds: string[],
  extra: { name?: string; color?: string } = {},
) {
  return api(app, client, 'POST', `/api/workspaces/${client.workspaceId}/dm-groups`, {
    userIds,
    ...extra,
  })
}

async function send(
  client: Client,
  channelId: string,
  payload: { content?: string; parentId?: string },
) {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/messages`, payload)
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as Message
}

function dmOf(boot: BootstrapResponse, channelId: string): ChannelSummary | undefined {
  return boot.dms.find((dm) => dm.id === channelId)
}

async function createWorkspaceGroup(alice: Client, inviteCode: string) {
  const bob = await register(app, 'Bob Ríos', 'bob@example.com', inviteCode)
  const carol = await register(app, 'Carol Díaz', 'carol@example.com', inviteCode)
  const dave = await register(app, 'Dave Soto', 'dave@example.com', inviteCode)
  const response = await createGroup(alice, [bob.user.id, carol.user.id])
  expect(response.statusCode, response.body).toBe(201)
  const { channelId } = response.json() as { channelId: string }
  return { bob, carol, dave, channelId }
}

describe('mensajes directos de grupo', () => {
  it('crea un grupo con dos o más personas, nombre generado y aislamiento', async () => {
    const alice = await register(app, 'Alice Fuentes', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob Ríos', 'bob@example.com', inviteCode)
    const carol = await register(app, 'Carol Díaz', 'carol@example.com', inviteCode)
    const dave = await register(app, 'Dave Soto', 'dave@example.com', inviteCode)

    const one = await createGroup(alice, [bob.user.id])
    expect(one.statusCode).toBe(400)
    const repeated = await createGroup(alice, [bob.user.id, bob.user.id])
    expect(repeated.statusCode).toBe(400)

    const response = await createGroup(alice, [bob.user.id, carol.user.id])
    expect(response.statusCode, response.body).toBe(201)
    const { channelId } = response.json() as { channelId: string }

    const aliceDm = dmOf(await bootstrap(app, alice), channelId)
    expect(aliceDm).toMatchObject({
      kind: 'dm',
      dmGroup: true,
      dmUser: null,
      dmUserId: null,
      dmName: null,
      dmOwnerId: alice.user.id,
      memberCount: 3,
      name: 'Bob, Carol',
    })
    expect(aliceDm?.dmColor).toMatch(/^#[0-9a-f]{6}$/)
    expect(aliceDm?.memberIds.sort()).toEqual([alice.user.id, bob.user.id, carol.user.id].sort())

    expect(dmOf(await bootstrap(app, bob), channelId)?.name).toBe('Alice, Carol')
    expect(dmOf(await bootstrap(app, carol), channelId)?.name).toBe('Alice, Bob')
    expect(dmOf(await bootstrap(app, dave), channelId)).toBeUndefined()

    const outsider = await register(app, 'Elena Otra', 'elena@example.com')
    const mixed = await createGroup(alice, [bob.user.id, outsider.user.id])
    expect(mixed.statusCode).toBe(404)

    // Ajenos al grupo: no leen, no escriben, no editan ni ven borradores.
    expect((await api(app, dave, 'GET', `/api/channels/${channelId}/messages`)).statusCode).toBe(
      404,
    )
    expect(
      (await api(app, dave, 'PATCH', `/api/channels/${channelId}/dm`, { name: 'Mío' })).statusCode,
    ).toBe(404)
    expect(
      (await api(app, dave, 'POST', `/api/channels/${channelId}/messages`, { content: 'Hola' }))
        .statusCode,
    ).toBe(404)
    expect((await api(app, dave, 'GET', `/api/channels/${channelId}/drafts`)).statusCode).toBe(404)
    expect(
      (await api(app, dave, 'PUT', `/api/channels/${channelId}/drafts`, { content: 'Intruso' }))
        .statusCode,
    ).toBe(404)
    expect(
      (await api(app, dave, 'POST', `/api/channels/${channelId}/members`, { userId: dave.user.id }))
        .statusCode,
    ).toBe(404)
    expect(
      (await api(app, outsider, 'GET', `/api/channels/${channelId}/messages`)).statusCode,
    ).toBe(404)
  })

  it('permite renombrar, cambiar el color y volver al nombre generado', async () => {
    const alice = await register(app, 'Alice Fuentes', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const { bob, carol, dave, channelId } = await createWorkspaceGroup(alice, inviteCode)

    const renamed = await api(app, bob, 'PATCH', `/api/channels/${channelId}/dm`, {
      name: 'Lanzamiento',
    })
    expect(renamed.statusCode, renamed.body).toBe(200)
    expect((renamed.json() as ChannelSummary).name).toBe('Lanzamiento')
    expect((renamed.json() as ChannelSummary).dmName).toBe('Lanzamiento')
    expect(dmOf(await bootstrap(app, alice), channelId)?.name).toBe('Lanzamiento')

    const colored = await api(app, carol, 'PATCH', `/api/channels/${channelId}/dm`, {
      color: '#3b6fb6',
    })
    expect(colored.statusCode).toBe(200)
    expect((colored.json() as ChannelSummary).dmColor).toBe('#3b6fb6')

    const badColor = await api(app, alice, 'PATCH', `/api/channels/${channelId}/dm`, {
      color: 'azul',
    })
    expect(badColor.statusCode).toBe(400)
    const longName = await api(app, alice, 'PATCH', `/api/channels/${channelId}/dm`, {
      name: 'x'.repeat(61),
    })
    expect(longName.statusCode).toBe(400)
    expect(
      (await api(app, dave, 'PATCH', `/api/channels/${channelId}/dm`, { name: 'No' })).statusCode,
    ).toBe(404)

    const reset = await api(app, alice, 'PATCH', `/api/channels/${channelId}/dm`, { name: '' })
    expect(reset.statusCode).toBe(200)
    expect((reset.json() as ChannelSummary).name).toBe('Bob, Carol')
    expect(dmOf(await bootstrap(app, bob), channelId)?.name).toBe('Alice, Carol')

    // El DM 1:1 no se convierte en grupo ni admite estos cambios.
    const direct = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/dms`, {
      userId: bob.user.id,
    })
    const directId = (direct.json() as { channelId: string }).channelId
    expect(
      (await api(app, alice, 'PATCH', `/api/channels/${directId}/dm`, { name: 'Pareja' }))
        .statusCode,
    ).toBe(400)
    expect(dmOf(await bootstrap(app, alice), directId)?.dmGroup).toBe(false)
  })

  it('añade, quita y abandona miembros respetando permisos', async () => {
    const alice = await register(app, 'Alice Fuentes', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const { bob, carol, dave, channelId } = await createWorkspaceGroup(alice, inviteCode)
    const outsider = await register(app, 'Elena Otra', 'elena@example.com')

    // Cualquier miembro del grupo puede añadir a alguien del espacio.
    const added = await api(app, bob, 'POST', `/api/channels/${channelId}/members`, {
      userId: dave.user.id,
    })
    expect(added.statusCode, added.body).toBe(200)
    expect((added.json() as ChannelSummary).memberCount).toBe(4)
    expect(dmOf(await bootstrap(app, dave), channelId)?.name).toBe('Alice, Bob, Carol')
    expect(
      (
        await api(app, bob, 'POST', `/api/channels/${channelId}/members`, {
          userId: outsider.user.id,
        })
      ).statusCode,
    ).toBe(404)
    expect(
      (await api(app, bob, 'POST', `/api/channels/${channelId}/members`, { userId: dave.user.id }))
        .statusCode,
    ).toBe(200)

    // Un miembro normal no puede quitar a otra persona; el creador sí.
    expect(
      (await api(app, bob, 'DELETE', `/api/channels/${channelId}/members/${carol.user.id}`))
        .statusCode,
    ).toBe(403)
    expect(
      (await api(app, bob, 'DELETE', `/api/channels/${channelId}/members/${alice.user.id}`))
        .statusCode,
    ).toBe(403)
    const removed = await api(
      app,
      alice,
      'DELETE',
      `/api/channels/${channelId}/members/${carol.user.id}`,
    )
    expect(removed.statusCode, removed.body).toBe(200)
    expect(dmOf(await bootstrap(app, carol), channelId)).toBeUndefined()
    expect((await api(app, carol, 'GET', `/api/channels/${channelId}/messages`)).statusCode).toBe(
      404,
    )

    // La persona creadora sale: la propiedad pasa a otra persona del grupo.
    const left = await api(
      app,
      alice,
      'DELETE',
      `/api/channels/${channelId}/members/${alice.user.id}`,
    )
    expect(left.statusCode).toBe(200)
    expect(dmOf(await bootstrap(app, alice), channelId)).toBeUndefined()
    expect(dmOf(await bootstrap(app, bob), channelId)?.dmOwnerId).toBe(bob.user.id)
    const bobCanRemove = await api(
      app,
      bob,
      'DELETE',
      `/api/channels/${channelId}/members/${dave.user.id}`,
    )
    expect(bobCanRemove.statusCode).toBe(200)

    // Al salir la última persona, el grupo desaparece.
    expect(dmOf(await bootstrap(app, bob), channelId)?.memberCount).toBe(1)
    expect(
      (await api(app, bob, 'DELETE', `/api/channels/${channelId}/members/${bob.user.id}`))
        .statusCode,
    ).toBe(200)
    expect(dmOf(await bootstrap(app, bob), channelId)).toBeUndefined()
    expect((await api(app, bob, 'GET', `/api/channels/${channelId}/messages`)).statusCode).toBe(404)

    // El DM 1:1 sigue sin admitir añadir ni quitar personas.
    const direct = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/dms`, {
      userId: bob.user.id,
    })
    const directId = (direct.json() as { channelId: string }).channelId
    expect(
      (
        await api(app, alice, 'POST', `/api/channels/${directId}/members`, {
          userId: carol.user.id,
        })
      ).statusCode,
    ).toBe(400)
    expect(
      (await api(app, alice, 'DELETE', `/api/channels/${directId}/members/${alice.user.id}`))
        .statusCode,
    ).toBe(400)
  })

  it('funciona como conversación: no leídos, menciones, actividad y búsqueda', async () => {
    const alice = await register(app, 'Alice Fuentes', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const { bob, carol, dave, channelId } = await createWorkspaceGroup(alice, inviteCode)

    await send(alice, channelId, { content: 'Hola equipo, primer mensaje' })
    const bobBoot = await bootstrap(app, bob)
    const bobDm = dmOf(bobBoot, channelId)
    expect(bobDm?.unreadCount).toBe(1)
    expect(bobDm?.lastMessagePreview).toBe('Hola equipo, primer mensaje')

    await send(alice, channelId, { content: '@Carol revisa el plan del grupo' })

    const carolNotifications = (
      await api(app, carol, 'GET', `/api/workspaces/${carol.workspaceId}/notifications`)
    ).json() as NotificationsOverviewResponse
    const mention = carolNotifications.notifications.find((item) => item.channel?.id === channelId)
    expect(mention?.kind).toBe('mention')
    expect(mention?.channel).toMatchObject({ kind: 'dm', dmGroup: true, name: 'Alice, Bob' })

    const carolActivity = (
      await api(app, carol, 'GET', `/api/workspaces/${carol.workspaceId}/activity`)
    ).json() as ActivityResponse
    expect(carolActivity.counts.mentions).toBeGreaterThanOrEqual(1)
    expect(
      carolActivity.items.some(
        (item) => item.channel.id === channelId && item.channel.name === 'Alice, Bob',
      ),
    ).toBe(true)

    const carolSearch = (
      await api(app, carol, 'GET', `/api/workspaces/${carol.workspaceId}/search?q=plan`)
    ).json() as SearchResponse
    const hit = carolSearch.results.find(
      (result) => result.type === 'message' && result.channel?.id === channelId,
    )
    expect(hit?.channel).toMatchObject({ kind: 'dm', dmGroup: true, name: 'Alice, Bob' })

    const daveSearch = (
      await api(app, dave, 'GET', `/api/workspaces/${dave.workspaceId}/search?q=plan`)
    ).json() as SearchResponse
    expect(daveSearch.results.some((result) => result.channel?.id === channelId)).toBe(false)

    const messages = (
      await api(app, bob, 'GET', `/api/channels/${channelId}/messages`)
    ).json() as ChannelMessagesResponse
    expect(messages.messages).toHaveLength(2)
  })
})

describe('borradores', () => {
  it('guarda, actualiza, restaura y borra borradores por persona y conversación', async () => {
    const alice = await register(app, 'Alice Fuentes', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const { bob, carol, dave, channelId: groupId } = await createWorkspaceGroup(alice, inviteCode)
    const general = (await bootstrap(app, alice)).channels.find(
      (channel) => channel.name === 'general',
    )
    if (!general) throw new Error('Sin #general.')
    const direct = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/dms`, {
      userId: bob.user.id,
    })
    const directId = (direct.json() as { channelId: string }).channelId
    const root = await send(alice, general.id, { content: 'Mensaje raíz para el hilo' })

    const saved = await api(app, alice, 'PUT', `/api/channels/${general.id}/drafts`, {
      content: 'Hola borrador',
    })
    expect(saved.statusCode, saved.body).toBe(200)
    const mainDraft = (saved.json() as { draft: DraftSummary }).draft
    expect(mainDraft).toMatchObject({
      channelId: general.id,
      threadId: null,
      preview: 'Hola borrador',
    })

    const threadSaved = await api(app, alice, 'PUT', `/api/channels/${general.id}/drafts`, {
      threadId: root.id,
      content: 'Respuesta a medias',
    })
    expect(threadSaved.statusCode, threadSaved.body).toBe(200)
    expect((threadSaved.json() as { draft: DraftSummary }).draft.threadId).toBe(root.id)

    const drafts = (await api(app, alice, 'GET', `/api/channels/${general.id}/drafts`)).json() as {
      drafts: Draft[]
    }
    expect(drafts.drafts).toHaveLength(2)
    expect(drafts.drafts.find((draft) => draft.threadId === null)?.content).toBe('Hola borrador')
    expect(drafts.drafts.find((draft) => draft.threadId === root.id)?.content).toBe(
      'Respuesta a medias',
    )

    // Cada persona tiene los suyos y el grupo y el DM también guardan los suyos.
    expect(((await bootstrap(app, bob)).drafts ?? []).length).toBe(0)
    await api(app, alice, 'PUT', `/api/channels/${groupId}/drafts`, { content: 'Para el grupo' })
    await api(app, alice, 'PUT', `/api/channels/${directId}/drafts`, { content: 'Para Bob' })

    const boot = await bootstrap(app, alice)
    expect(boot.drafts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channelId: general.id,
          threadId: null,
          preview: 'Hola borrador',
        }),
        expect.objectContaining({
          channelId: general.id,
          threadId: root.id,
          preview: 'Respuesta a medias',
        }),
        expect.objectContaining({ channelId: groupId, threadId: null, preview: 'Para el grupo' }),
        expect.objectContaining({ channelId: directId, threadId: null, preview: 'Para Bob' }),
      ]),
    )
    expect((await bootstrap(app, bob)).drafts?.some((draft) => draft.channelId === directId)).toBe(
      false,
    )
    expect(
      (await bootstrap(app, bob)).drafts?.some((draft) => draft.channelId === general.id),
    ).toBe(false)
    await api(app, bob, 'PUT', `/api/channels/${directId}/drafts`, { content: 'Respuesta de Bob' })
    expect(
      (await bootstrap(app, bob)).drafts?.some(
        (draft) => draft.channelId === directId && draft.preview === 'Respuesta de Bob',
      ),
    ).toBe(true)
    expect(
      (await bootstrap(app, alice)).drafts?.some(
        (draft) => draft.channelId === directId && draft.preview === 'Para Bob',
      ),
    ).toBe(true)

    // Actualizar reemplaza el mismo borrador; vaciarlo lo elimina.
    await api(app, alice, 'PUT', `/api/channels/${general.id}/drafts`, {
      content: 'Hola borrador actualizado',
    })
    const afterUpdate = (
      await api(app, alice, 'GET', `/api/channels/${general.id}/drafts`)
    ).json() as { drafts: Draft[] }
    expect(afterUpdate.drafts.find((draft) => draft.threadId === null)?.content).toBe(
      'Hola borrador actualizado',
    )

    const cleared = await api(app, alice, 'PUT', `/api/channels/${general.id}/drafts`, {
      content: '   ',
    })
    expect(cleared.statusCode).toBe(200)
    expect((cleared.json() as { draft: DraftSummary | null }).draft).toBeNull()
    const afterClear = (
      await api(app, alice, 'GET', `/api/channels/${general.id}/drafts`)
    ).json() as { drafts: Draft[] }
    expect(afterClear.drafts).toHaveLength(1)
    expect(afterClear.drafts[0]?.threadId).toBe(root.id)
    expect(
      (await bootstrap(app, alice)).drafts?.some(
        (draft) => draft.channelId === general.id && draft.threadId === null,
      ),
    ).toBe(false)

    // Límites, hilos ajenos y aislamiento.
    const tooLong = await api(app, alice, 'PUT', `/api/channels/${general.id}/drafts`, {
      content: 'x'.repeat(4001),
    })
    expect(tooLong.statusCode).toBe(400)
    const badThread = await api(app, alice, 'PUT', `/api/channels/${general.id}/drafts`, {
      threadId: 'no-existe',
      content: 'Hilo perdido',
    })
    expect(badThread.statusCode).toBe(400)
    expect((await api(app, dave, 'GET', `/api/channels/${groupId}/drafts`)).statusCode).toBe(404)
    expect(
      (await api(app, dave, 'PUT', `/api/channels/${groupId}/drafts`, { content: 'Ajeno' }))
        .statusCode,
    ).toBe(404)

    // Enviar el mensaje limpia el borrador de ese compositor (principal o hilo).
    await api(app, alice, 'PUT', `/api/channels/${general.id}/drafts`, { content: 'Lo envío ya' })
    await send(alice, general.id, { content: 'Lo envío ya' })
    await send(alice, general.id, { content: 'Respuesta final', parentId: root.id })
    const finalDrafts = (
      await api(app, alice, 'GET', `/api/channels/${general.id}/drafts`)
    ).json() as { drafts: Draft[] }
    expect(finalDrafts.drafts).toHaveLength(0)
    expect(carol.workspaceId).toBe(alice.workspaceId)
  })
})
