import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  type BootstrapResponse,
  CHANNEL_TEMPLATE_IDS,
  type ChannelCreationTemplate,
  type ChannelSummary,
  type ChannelTemplateData,
  type CreationTemplate,
  WORKSPACE_TEMPLATE_IDS,
  type WorkspaceCreationTemplate,
  type WorkspaceTemplateData,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { openDatabase } from '../src/db.js'
import { api, bootstrap, type Client, generalOf, register } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-templates-test-'))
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

async function joinWorkspace(invited: Client, workspaceId: string, inviteCode: string) {
  const response = await api(app, invited, 'POST', `/api/invites/${inviteCode}/accept`, {})
  expect(response.statusCode, response.body).toBe(200)
  expect(response.json()).toMatchObject({ workspaceId, joined: true })
}

async function addMember(owner: Client, name: string, email: string): Promise<Client> {
  const code = (await bootstrap(app, owner)).workspace.inviteCode
  const member = await register(app, name, email)
  await joinWorkspace(member, owner.workspaceId, code)
  return member
}

async function workspaceBootstrap(owner: Client, workspaceId: string): Promise<BootstrapResponse> {
  const response = await api(app, owner, 'GET', `/api/workspaces/${workspaceId}/bootstrap`)
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as BootstrapResponse
}

async function createWorkspace(client: Client, name: string, templateId?: string) {
  return api(app, client, 'POST', '/api/workspaces', { name, templateId })
}

async function createTemplate(
  client: Client,
  workspaceId: string,
  payload: {
    kind: 'workspace' | 'channel'
    scope: 'workspace' | 'user'
    name: string
    description?: string
    data: unknown
  },
) {
  return api(app, client, 'POST', `/api/workspaces/${workspaceId}/templates`, payload)
}

const CHANNEL_TEMPLATE_DATA: ChannelTemplateData = {
  suggestedName: 'anuncios-internos',
  description: 'Avisos internos del equipo.',
  color: '#2563eb',
  postPermission: 'moderators',
  pinnedMessages: ['Bienvenida a los avisos internos.'],
  guide: 'Publica avisos breves con fecha y enlace a los detalles.',
}

const WORKSPACE_TEMPLATE_DATA: WorkspaceTemplateData = {
  channels: [
    {
      name: 'general',
      description: 'Charlas',
      color: '#2f8f7a',
      kind: 'public',
      channelType: 'chat',
      postPermission: 'everyone',
      guide: 'Hola',
      pinnedMessages: [],
    },
  ],
  notes: [],
  lists: [],
}

describe('plantillas de espacio y canal en el servidor', () => {
  it('migra a la versión 16 con color de canal y tabla de plantillas', () => {
    const db = openDatabase(path.join(tempDir, 'migration.db'))
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(version.user_version).toBe(16)
    const columns = db.prepare('PRAGMA table_info(channels)').all() as Array<{
      name: string
      notnull: number
      dflt_value: string | null
    }>
    const color = columns.find((column) => column.name === 'color')
    expect(color).toMatchObject({ notnull: 1, dflt_value: "''" })
    const templates = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'creation_templates'",
      )
      .get()
    expect(templates).toBeTruthy()
    const indexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'creation_templates'",
      )
      .all() as Array<{ name: string }>
    expect(indexes.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        'idx_creation_templates_workspace',
        'idx_creation_templates_owner',
        'idx_creation_templates_workspace_name',
        'idx_creation_templates_user_name',
      ]),
    )
    db.close()
  })

  it('crea un espacio con «Proyecto de software» aplicando canales, colores, permisos, nota y listas', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const response = await createWorkspace(
      alice,
      'Producto',
      WORKSPACE_TEMPLATE_IDS.softwareProject,
    )
    expect(response.statusCode, response.body).toBe(201)
    const body = response.json() as {
      workspaceId: string
      applied: {
        createdChannels: string[]
        skippedChannels: string[]
        notesCreated: number
        listsCreated: number
      }
    }
    expect(body.applied).toEqual({
      createdChannels: ['anuncios', 'general', 'dev', 'bugs', 'preguntas', 'notas'],
      skippedChannels: [],
      notesCreated: 1,
      listsCreated: 2,
    })
    const boot = await workspaceBootstrap(alice, body.workspaceId)
    expect(boot.channels.map((channel) => channel.name).sort()).toEqual(
      ['anuncios', 'bugs', 'dev', 'general', 'notas', 'preguntas'].sort(),
    )
    const anuncios = boot.channels.find((channel) => channel.name === 'anuncios')
    const general = boot.channels.find((channel) => channel.name === 'general')
    expect(anuncios).toMatchObject({
      color: '#d97706',
      description: 'Anuncios y decisiones importantes del proyecto.',
      postPermission: 'moderators',
      channelType: 'chat',
      kind: 'public',
    })
    expect(general?.color).toBe('#2f8f7a')

    const notas = boot.channels.find((channel) => channel.name === 'notas')
    if (!notas) throw new Error('Sin #notas')
    const noteResponse = await api(
      app,
      alice,
      'GET',
      `/api/notes?scopeType=channel&scopeId=${notas.id}`,
    )
    expect(noteResponse.statusCode, noteResponse.body).toBe(200)
    const noteBody = noteResponse.json() as { note: { title: string; version: number } | null }
    expect(noteBody.note).toMatchObject({ title: 'Notas del proyecto', version: 1 })

    const bugs = boot.channels.find((channel) => channel.name === 'bugs')
    const dev = boot.channels.find((channel) => channel.name === 'dev')
    if (!bugs || !dev) throw new Error('Faltan canales')
    const bugLists = await api(app, alice, 'GET', `/api/channels/${bugs.id}/lists`)
    const devLists = await api(app, alice, 'GET', `/api/channels/${dev.id}/lists`)
    expect(
      (bugLists.json() as { lists: Array<{ title: string }> }).lists.map((list) => list.title),
    ).toEqual(['Bugs'])
    expect(
      (devLists.json() as { lists: Array<{ title: string }> }).lists.map((list) => list.title),
    ).toEqual(['Plan de trabajo'])

    const messages = await api(app, alice, 'GET', `/api/channels/${anuncios?.id}/messages`)
    expect(messages.statusCode, messages.body).toBe(200)
    const messageBody = messages.json() as { messages: Array<{ content: string }> }
    expect(messageBody.messages).toHaveLength(2)
    expect(messageBody.messages.some((message) => message.content.includes('Guía del canal'))).toBe(
      true,
    )
    expect(
      messageBody.messages.some((message) => message.content.includes('Bienvenida a #anuncios')),
    ).toBe(true)
  })

  it('aplica el resto de plantillas incluidas con sus canales, notas y listas', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const cases: Array<{
      id: string
      channels: string[]
      notesCreated: number
      listsCreated: number
    }> = [
      {
        id: WORKSPACE_TEMPLATE_IDS.smallTeam,
        channels: ['general', 'anuncios', 'random', 'ayuda'],
        notesCreated: 0,
        listsCreated: 1,
      },
      {
        id: WORKSPACE_TEMPLATE_IDS.openSource,
        channels: ['general', 'anuncios', 'ideas', 'ayuda', 'off-topic'],
        notesCreated: 1,
        listsCreated: 1,
      },
      {
        id: WORKSPACE_TEMPLATE_IDS.withAgents,
        channels: ['general', 'agentes', 'tareas', 'resultados', 'incidencias'],
        notesCreated: 1,
        listsCreated: 2,
      },
    ]
    for (const item of cases) {
      const response = await createWorkspace(alice, `Espacio ${item.channels.length}`, item.id)
      expect(response.statusCode, response.body).toBe(201)
      const body = response.json() as {
        workspaceId: string
        applied: {
          createdChannels: string[]
          skippedChannels: string[]
          notesCreated: number
          listsCreated: number
        }
      }
      expect(body.applied.createdChannels).toEqual(item.channels)
      expect(body.applied.skippedChannels).toEqual([])
      expect(body.applied.notesCreated).toBe(item.notesCreated)
      expect(body.applied.listsCreated).toBe(item.listsCreated)
      const boot = await workspaceBootstrap(alice, body.workspaceId)
      expect(boot.channels.map((channel) => channel.name).sort()).toEqual([...item.channels].sort())
      const anuncios = boot.channels.find((channel) => channel.name === 'anuncios')
      if (anuncios) {
        expect(anuncios.postPermission).toBe('moderators')
        expect(anuncios.color).toBe('#d97706')
      } else {
        expect(item.id).toBe(WORKSPACE_TEMPLATE_IDS.withAgents)
      }
    }
  })

  it('permite empezar en blanco con solo #general y sin plantilla aplicada', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const response = await createWorkspace(alice, 'En blanco')
    expect(response.statusCode, response.body).toBe(201)
    const body = response.json() as { workspaceId: string; applied?: unknown }
    expect(body.applied).toBeUndefined()
    const boot = await workspaceBootstrap(alice, body.workspaceId)
    expect(boot.channels.map((channel) => channel.name)).toEqual(['general'])
  })

  it('salta canales con nombre repetido en la plantilla y añade #general si falta', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const duplicateTemplate = await createTemplate(alice, alice.workspaceId, {
      kind: 'workspace',
      scope: 'workspace',
      name: 'Con repetidos',
      data: {
        channels: [
          { name: 'general', description: 'Principal' },
          { name: 'dev', description: 'Desarrollo' },
          { name: 'Dev', description: 'Repetido' },
          { name: 'ayuda', description: 'Ayuda' },
        ],
        notes: [{ channel: 'general', title: 'Bienvenida', content: 'Hola\nEquipo' }],
        lists: [],
      },
    })
    expect(duplicateTemplate.statusCode, duplicateTemplate.body).toBe(201)
    const first = duplicateTemplate.json() as { template: WorkspaceCreationTemplate }

    const firstResponse = await createWorkspace(alice, 'Con repetidos', first.template.id)
    expect(firstResponse.statusCode, firstResponse.body).toBe(201)
    const firstBody = firstResponse.json() as {
      workspaceId: string
      applied: { createdChannels: string[]; skippedChannels: string[]; notesCreated: number }
    }
    expect(firstBody.applied.createdChannels).toEqual(['general', 'dev', 'ayuda'])
    expect(firstBody.applied.skippedChannels).toEqual(['dev'])
    expect(firstBody.applied.notesCreated).toBe(1)
    const firstBoot = await workspaceBootstrap(alice, firstBody.workspaceId)
    expect(firstBoot.channels.map((channel) => channel.name).sort()).toEqual(
      ['ayuda', 'dev', 'general'].sort(),
    )

    const withoutGeneral = await createTemplate(alice, alice.workspaceId, {
      kind: 'workspace',
      scope: 'user',
      name: 'Sin general',
      data: {
        channels: [{ name: 'proyecto', description: 'Proyecto' }],
        notes: [],
        lists: [],
      },
    })
    expect(withoutGeneral.statusCode, withoutGeneral.body).toBe(201)
    const second = withoutGeneral.json() as { template: WorkspaceCreationTemplate }
    const secondResponse = await createWorkspace(alice, 'Sin general', second.template.id)
    expect(secondResponse.statusCode, secondResponse.body).toBe(201)
    const secondBody = secondResponse.json() as {
      workspaceId: string
      applied: { createdChannels: string[]; skippedChannels: string[] }
    }
    expect(secondBody.applied.createdChannels).toEqual(['general', 'proyecto'])
    expect(secondBody.applied.skippedChannels).toEqual([])
    const secondBoot = await workspaceBootstrap(alice, secondBody.workspaceId)
    expect(secondBoot.channels.map((channel) => channel.name).sort()).toEqual(
      ['general', 'proyecto'].sort(),
    )
  })

  it('gestiona plantillas del espacio y personales con permisos por rol', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const bob = await addMember(alice, 'Bob', 'bob@example.com')
    const carol = await register(app, 'Carol', 'carol@example.com')
    const workspaceId = alice.workspaceId

    // Cualquiera puede crear plantillas personales; solo administradores, las del espacio.
    const memberWorkspaceTemplate = await createTemplate(bob, workspaceId, {
      kind: 'channel',
      scope: 'workspace',
      name: 'No permitida',
      data: CHANNEL_TEMPLATE_DATA,
    })
    expect(memberWorkspaceTemplate.statusCode, memberWorkspaceTemplate.body).toBe(403)

    const memberPersonal = await createTemplate(bob, workspaceId, {
      kind: 'channel',
      scope: 'user',
      name: 'Mi plantilla',
      data: CHANNEL_TEMPLATE_DATA,
    })
    expect(memberPersonal.statusCode, memberPersonal.body).toBe(201)
    const bobTemplate = (memberPersonal.json() as { template: ChannelCreationTemplate }).template
    expect(bobTemplate.scope).toBe('user')

    const workspaceTemplate = await createTemplate(alice, workspaceId, {
      kind: 'workspace',
      scope: 'workspace',
      name: 'Plantilla del equipo',
      description: 'Para nuevos proyectos',
      data: WORKSPACE_TEMPLATE_DATA,
    })
    expect(workspaceTemplate.statusCode, workspaceTemplate.body).toBe(201)
    const sharedTemplate = (workspaceTemplate.json() as { template: WorkspaceCreationTemplate })
      .template
    expect(sharedTemplate).toMatchObject({ scope: 'workspace', kind: 'workspace' })

    // Listado: el espacio ve sus plantillas y cada persona solo las suyas.
    const aliceList = await api(app, alice, 'GET', `/api/workspaces/${workspaceId}/templates`)
    expect(aliceList.statusCode, aliceList.body).toBe(200)
    const aliceBody = aliceList.json() as {
      templates: CreationTemplate[]
      canManageWorkspace: boolean
    }
    expect(aliceBody.canManageWorkspace).toBe(true)
    expect(aliceBody.templates.map((template) => template.name)).toEqual(['Plantilla del equipo'])

    const bobList = await api(app, bob, 'GET', `/api/workspaces/${workspaceId}/templates`)
    expect(bobList.statusCode, bobList.body).toBe(200)
    const bobBody = bobList.json() as {
      templates: CreationTemplate[]
      canManageWorkspace: boolean
    }
    expect(bobBody.canManageWorkspace).toBe(false)
    expect(bobBody.templates.map((template) => template.name).sort()).toEqual(
      ['Mi plantilla', 'Plantilla del equipo'].sort(),
    )

    const carolList = await api(app, carol, 'GET', `/api/workspaces/${workspaceId}/templates`)
    expect(carolList.statusCode).toBe(404)

    // Nombres duplicados normalizados por ámbito y tipo.
    const duplicateWorkspace = await createTemplate(alice, workspaceId, {
      kind: 'workspace',
      scope: 'workspace',
      name: 'PLANTILLA DEL EQUIPO',
      data: WORKSPACE_TEMPLATE_DATA,
    })
    expect(duplicateWorkspace.statusCode, duplicateWorkspace.body).toBe(409)
    const duplicatePersonal = await createTemplate(bob, workspaceId, {
      kind: 'channel',
      scope: 'user',
      name: 'mi plantilla',
      data: CHANNEL_TEMPLATE_DATA,
    })
    expect(duplicatePersonal.statusCode, duplicatePersonal.body).toBe(409)
    const sameNameOtherScope = await createTemplate(alice, workspaceId, {
      kind: 'channel',
      scope: 'user',
      name: 'Mi plantilla',
      data: CHANNEL_TEMPLATE_DATA,
    })
    expect(sameNameOtherScope.statusCode, sameNameOtherScope.body).toBe(201)

    // Editar: el miembro no puede tocar las del espacio; el dueño de una personal sí.
    const memberPatch = await api(app, bob, 'PATCH', `/api/templates/${sharedTemplate.id}`, {
      name: 'Cambio ajeno',
    })
    expect(memberPatch.statusCode, memberPatch.body).toBe(403)
    const ownerPatch = await api(app, alice, 'PATCH', `/api/templates/${sharedTemplate.id}`, {
      name: 'Plantilla renombrada',
      description: 'Nueva descripción',
    })
    expect(ownerPatch.statusCode, ownerPatch.body).toBe(200)
    expect((ownerPatch.json() as { template: CreationTemplate }).template).toMatchObject({
      name: 'Plantilla renombrada',
      description: 'Nueva descripción',
    })
    const builtinPatch = await api(
      app,
      alice,
      'PATCH',
      '/api/templates/builtin-workspace-software-project',
      { name: 'No' },
    )
    expect(builtinPatch.statusCode).toBe(404)
    const bobPatchOwn = await api(app, bob, 'PATCH', `/api/templates/${bobTemplate.id}`, {
      description: 'Solo mía',
    })
    expect(bobPatchOwn.statusCode, bobPatchOwn.body).toBe(200)
    const alicePatchBob = await api(app, alice, 'PATCH', `/api/templates/${bobTemplate.id}`, {
      description: 'No debería',
    })
    expect(alicePatchBob.statusCode).toBe(404)
    const outsiderPatch = await api(app, carol, 'PATCH', `/api/templates/${sharedTemplate.id}`, {
      description: 'No debería',
    })
    expect(outsiderPatch.statusCode).toBe(404)

    // Borrar: mismas reglas.
    const memberDelete = await api(app, bob, 'DELETE', `/api/templates/${sharedTemplate.id}`)
    expect(memberDelete.statusCode, memberDelete.body).toBe(403)
    const aliceDeleteBob = await api(app, bob, 'DELETE', `/api/templates/${bobTemplate.id}`)
    expect(aliceDeleteBob.statusCode, aliceDeleteBob.body).toBe(200)
    const bobDeleteOwnAgain = await api(app, bob, 'DELETE', `/api/templates/${bobTemplate.id}`)
    expect(bobDeleteOwnAgain.statusCode).toBe(404)
    const ownerDelete = await api(app, alice, 'DELETE', `/api/templates/${sharedTemplate.id}`)
    expect(ownerDelete.statusCode, ownerDelete.body).toBe(200)
    const afterDelete = await api(app, alice, 'GET', `/api/workspaces/${workspaceId}/templates`)
    expect(
      (afterDelete.json() as { templates: CreationTemplate[] }).templates.map(
        (template) => template.name,
      ),
    ).toEqual(['Mi plantilla'])
  })

  it('valida los datos de las plantillas y rechaza plantillas de otro espacio o de otra persona', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const bob = await addMember(alice, 'Bob', 'bob@example.com')
    const invalidColor = await createTemplate(alice, alice.workspaceId, {
      kind: 'channel',
      scope: 'workspace',
      name: 'Color raro',
      data: { ...CHANNEL_TEMPLATE_DATA, color: 'rojo' },
    })
    expect(invalidColor.statusCode, invalidColor.body).toBe(400)
    const tooManyPins = await createTemplate(alice, alice.workspaceId, {
      kind: 'channel',
      scope: 'workspace',
      name: 'Muchos fijados',
      data: { ...CHANNEL_TEMPLATE_DATA, pinnedMessages: ['1', '2', '3', '4', '5'] },
    })
    expect(tooManyPins.statusCode, tooManyPins.body).toBe(400)
    const wrongKindData = await createTemplate(alice, alice.workspaceId, {
      kind: 'channel',
      scope: 'workspace',
      name: 'Datos de espacio',
      data: WORKSPACE_TEMPLATE_DATA,
    })
    expect(wrongKindData.statusCode, wrongKindData.body).toBe(400)

    const bobPersonal = await createTemplate(bob, alice.workspaceId, {
      kind: 'workspace',
      scope: 'user',
      name: 'Solo de Bob',
      data: WORKSPACE_TEMPLATE_DATA,
    })
    expect(bobPersonal.statusCode, bobPersonal.body).toBe(201)
    const bobTemplate = (bobPersonal.json() as { template: WorkspaceCreationTemplate }).template

    const aliceUsesBob = await createWorkspace(alice, 'No puede', bobTemplate.id)
    expect(aliceUsesBob.statusCode).toBe(404)
    const bobUsesOwn = await createWorkspace(bob, 'Sí puede', bobTemplate.id)
    expect(bobUsesOwn.statusCode, bobUsesOwn.body).toBe(201)

    const secondWorkspace = await register(app, 'Segundo', 'segundo@example.com')
    const channelTemplate = await createTemplate(alice, alice.workspaceId, {
      kind: 'channel',
      scope: 'workspace',
      name: 'Solo de este espacio',
      data: CHANNEL_TEMPLATE_DATA,
    })
    expect(channelTemplate.statusCode, channelTemplate.body).toBe(201)
    const templateId = (channelTemplate.json() as { template: ChannelCreationTemplate }).template.id
    const foreignUse = await api(
      app,
      secondWorkspace,
      'POST',
      `/api/workspaces/${secondWorkspace.workspaceId}/channels`,
      { name: 'anuncios-ajenos', templateId },
    )
    expect(foreignUse.statusCode).toBe(404)

    // Bob es miembro: puede usar una plantilla del espacio, aunque no editarla.
    const adminUpdate = await api(app, alice, 'PATCH', `/api/workspaces/${alice.workspaceId}`, {
      allowMemberChannelCreation: true,
    })
    expect(adminUpdate.statusCode, adminUpdate.body).toBe(200)
    const bobUsesShared = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${alice.workspaceId}/channels`,
      { name: 'anuncios-internos', templateId },
    )
    expect(bobUsesShared.statusCode, bobUsesShared.body).toBe(201)
    const created = bobUsesShared.json() as ChannelSummary
    expect(created).toMatchObject({
      name: 'anuncios-internos',
      color: CHANNEL_TEMPLATE_DATA.color,
      description: CHANNEL_TEMPLATE_DATA.description,
      postPermission: 'moderators',
    })
  })

  it('crea canales desde plantillas con fijados, guía y permiso de escritura; evita duplicados', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const bob = await addMember(alice, 'Bob', 'bob@example.com')
    const workspaceId = alice.workspaceId
    const created = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/channels`, {
      name: 'Anuncios',
      templateId: CHANNEL_TEMPLATE_IDS.announcements,
    })
    expect(created.statusCode, created.body).toBe(201)
    const channel = created.json() as ChannelSummary
    expect(channel).toMatchObject({
      name: 'anuncios',
      color: '#d97706',
      postPermission: 'moderators',
      channelType: 'chat',
    })

    const messagesResponse = await api(app, alice, 'GET', `/api/channels/${channel.id}/messages`)
    expect(messagesResponse.statusCode, messagesResponse.body).toBe(200)
    const messages = (messagesResponse.json() as { messages: Array<{ content: string }> }).messages
    expect(messages).toHaveLength(2)
    expect(messages[0]?.content).toContain('Bienvenida a #anuncios')
    expect(messages[1]?.content).toContain('**Guía del canal**')

    // Un miembro normal no puede escribir en un canal de solo administradores.
    const bobJoin = await api(app, bob, 'POST', `/api/channels/${channel.id}/join`, {})
    expect(bobJoin.statusCode, bobJoin.body).toBe(200)
    const memberPost = await api(app, bob, 'POST', `/api/channels/${channel.id}/messages`, {
      content: 'Hola, quiero publicar',
    })
    expect(memberPost.statusCode, memberPost.body).toBe(403)
    expect(memberPost.json()).toMatchObject({
      error: 'Solo los administradores del canal pueden escribir aquí.',
    })
    const adminPost = await api(app, alice, 'POST', `/api/channels/${channel.id}/messages`, {
      content: 'Aviso oficial',
    })
    expect(adminPost.statusCode, adminPost.body).toBe(201)

    const duplicate = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/channels`, {
      name: 'anuncios',
      templateId: CHANNEL_TEMPLATE_IDS.announcements,
    })
    expect(duplicate.statusCode, duplicate.body).toBe(409)
    const boot = await bootstrap(app, alice)
    expect(boot.channels.filter((item) => item.name === 'anuncios')).toHaveLength(1)

    // Plantillas abiertas: cualquier miembro escribe; en foros no se añaden mensajes de bienvenida.
    const openChannel = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/channels`, {
      name: 'Proyecto',
      templateId: CHANNEL_TEMPLATE_IDS.project,
    })
    expect(openChannel.statusCode, openChannel.body).toBe(201)
    const projectChannel = openChannel.json() as ChannelSummary
    expect(projectChannel).toMatchObject({ color: '#2563eb', postPermission: 'everyone' })
    const bobJoinProject = await api(
      app,
      bob,
      'POST',
      `/api/channels/${projectChannel.id}/join`,
      {},
    )
    expect(bobJoinProject.statusCode, bobJoinProject.body).toBe(200)
    const bobOpenPost = await api(app, bob, 'POST', `/api/channels/${projectChannel.id}/messages`, {
      content: 'Puedo escribir',
    })
    expect(bobOpenPost.statusCode, bobOpenPost.body).toBe(201)

    const forum = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/channels`, {
      name: 'Foro soporte',
      channelType: 'forum',
      templateId: CHANNEL_TEMPLATE_IDS.support,
    })
    expect(forum.statusCode, forum.body).toBe(201)
    const forumChannel = forum.json() as ChannelSummary
    expect(forumChannel).toMatchObject({
      name: 'foro-soporte',
      channelType: 'forum',
      color: '#7c3aed',
    })
    const forumMessages = await api(app, alice, 'GET', `/api/channels/${forumChannel.id}/messages`)
    expect(forumMessages.statusCode, forumMessages.body).toBe(200)
    expect((forumMessages.json() as { messages: unknown[] }).messages).toHaveLength(0)

    // La guía de un canal normal no se puede saltar con un nombre existente.
    const general = generalOf(boot)
    const generalBefore = await api(app, alice, 'GET', `/api/channels/${general.id}/messages`)
    const countBefore = (generalBefore.json() as { messages: unknown[] }).messages.length
    const clash = await api(app, alice, 'POST', `/api/workspaces/${workspaceId}/channels`, {
      name: 'General',
      templateId: CHANNEL_TEMPLATE_IDS.project,
    })
    expect(clash.statusCode).toBe(409)
    const generalAfter = await api(app, alice, 'GET', `/api/channels/${general.id}/messages`)
    expect((generalAfter.json() as { messages: unknown[] }).messages.length).toBe(countBefore)
  })
})
