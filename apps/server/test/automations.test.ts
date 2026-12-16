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
  AgentsOverviewResponse,
  AutomationPreviewResponse,
  AutomationRule,
  AutomationRun,
  AutomationsOverviewResponse,
  ChannelMessagesResponse,
  ChannelSummary,
  ForumTopicDetailResponse,
  ListDetail,
  Message,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { buildApp } from '../src/app.js'
import { api, bootstrap, type Client, generalOf, register, sleep, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string
let clock = Date.now()

const PERMISSION_OPTIONS: PermissionOption[] = [
  { optionId: 'permitir', name: 'Permitir una vez', kind: 'allow_once' },
  { optionId: 'rechazar', name: 'Rechazar', kind: 'reject_once' },
]

beforeEach(async () => {
  clock = Date.now()
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-automations-test-'))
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
    automationIntervalMs: 40,
    automationNow: () => new Date(clock),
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

async function waitUntil<T>(
  check: () => Promise<T | undefined | false | null> | T | undefined | false | null,
  timeoutMs = 5000,
  label = 'condición',
): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await check()
    if (value) return value
    await sleep(20)
  }
  throw new Error(`Tiempo agotado esperando ${label}.`)
}

async function createChannel(
  client: Client,
  name: string,
  options: { kind?: 'public' | 'private'; channelType?: 'chat' | 'forum' } = {},
): Promise<ChannelSummary> {
  const response = await api(
    app,
    client,
    'POST',
    `/api/workspaces/${client.workspaceId}/channels`,
    {
      name,
      kind: options.kind ?? 'public',
      channelType: options.channelType ?? 'chat',
    },
  )
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as ChannelSummary
}

async function joinChannel(client: Client, channelId: string): Promise<void> {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/join`)
  expect([200, 201], response.body).toContain(response.statusCode)
}

async function sendMessage(
  client: Client,
  channelId: string,
  content: string,
  parentId?: string,
): Promise<Message> {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/messages`, {
    content,
    ...(parentId ? { parentId } : {}),
  })
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as Message
}

async function channelMessages(client: Client, channelId: string): Promise<Message[]> {
  const response = await api(app, client, 'GET', `/api/channels/${channelId}/messages?limit=100`)
  expect(response.statusCode, response.body).toBe(200)
  return (response.json() as ChannelMessagesResponse).messages
}

async function createList(client: Client, channelId: string, title: string): Promise<ListDetail> {
  const response = await api(app, client, 'POST', `/api/channels/${channelId}/lists`, {
    title,
    template: 'tasks',
  })
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as ListDetail
}

async function createRule(
  client: Client,
  payload: Record<string, unknown>,
): Promise<AutomationRule> {
  const response = await api(
    app,
    client,
    'POST',
    `/api/workspaces/${client.workspaceId}/automations`,
    payload,
  )
  expect(response.statusCode, response.body).toBe(201)
  return (response.json() as { rule: AutomationRule }).rule
}

async function overview(client: Client): Promise<AutomationsOverviewResponse> {
  const response = await api(
    app,
    client,
    'GET',
    `/api/workspaces/${client.workspaceId}/automations`,
  )
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as AutomationsOverviewResponse
}

async function ruleRuns(client: Client, ruleId: string): Promise<AutomationRun[]> {
  const response = await api(
    app,
    client,
    'GET',
    `/api/workspaces/${client.workspaceId}/automations/${ruleId}/runs`,
  )
  expect(response.statusCode, response.body).toBe(200)
  return (response.json() as { runs: AutomationRun[] }).runs
}

async function createAgent(
  client: Client,
  payload: Record<string, unknown>,
): Promise<AgentCredentialsResponse> {
  const response = await api(
    app,
    client,
    'POST',
    `/api/workspaces/${client.workspaceId}/agents`,
    payload,
  )
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as AgentCredentialsResponse
}

async function agentList(client: Client): Promise<AgentSummary[]> {
  const response = await api(app, client, 'GET', `/api/workspaces/${client.workspaceId}/agents`)
  expect(response.statusCode, response.body).toBe(200)
  return (response.json() as { agents: AgentSummary[] }).agents
}

async function agentOverview(client: Client): Promise<AgentsOverviewResponse> {
  const response = await api(
    app,
    client,
    'GET',
    `/api/workspaces/${client.workspaceId}/agents/activity`,
  )
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as AgentsOverviewResponse
}

interface FakeAgentHandle {
  socket: WebSocket
  prompts: Array<{ text: string; context: AgentTurnContext }>
  close: () => void
}

function connectFakeAgent(
  wsBaseUrl: string,
  token: string,
  onPrompt: (context: AgentTurnContext, text: string) => Promise<StopReason | void>,
): FakeAgentHandle {
  const socket = new WebSocket(`${wsBaseUrl}/acp`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const prompts: Array<{ text: string; context: AgentTurnContext }> = []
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
        prompts.push({ text, context })
        return onPrompt(context, text)
      },
    })
  })
  return {
    socket,
    prompts,
    close: () => socket.close(1000),
  }
}

describe('automatizaciones', () => {
  it('permite crear, previsualizar, editar, duplicar, activar, pausar y borrar solo a administradores, con historial y auditoría', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const invite = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', invite)
    const general = generalOf(await bootstrap(app, alice))
    const destino = await createChannel(alice, 'destino')

    const draft = {
      name: 'Aviso urgente',
      description: 'Reenvía mensajes urgentes a #destino.',
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'urgente' },
      actions: [
        {
          type: 'send_message',
          config: {
            channelId: destino.id,
            text: 'Aviso de {{autor}} en {{canal}}: {{texto}} · {{enlace}}',
          },
        },
      ],
    }

    const deniedCreate = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${bob.workspaceId}/automations`,
      draft,
    )
    expect(deniedCreate.statusCode).toBe(403)
    const deniedPreview = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${bob.workspaceId}/automations/preview`,
      draft,
    )
    expect(deniedPreview.statusCode).toBe(403)
    const memberOverview = await overview(bob)
    expect(memberOverview.rules).toHaveLength(0)

    const previewResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/automations/preview`,
      draft,
    )
    expect(previewResponse.statusCode, previewResponse.body).toBe(200)
    const preview = previewResponse.json() as AutomationPreviewResponse
    expect(preview.valid).toBe(true)
    expect(preview.steps).toHaveLength(1)
    expect(preview.steps[0]?.summary).toContain('Alice')
    expect(preview.steps[0]?.summary).toContain('#general')
    expect(preview.steps[0]?.summary).toContain('Mensaje de ejemplo con urgente')
    expect(preview.steps[0]?.target).toBe('#destino')

    const rule = await createRule(alice, draft)
    expect(rule.enabled).toBe(false)
    expect(rule.createdBy?.name).toBe('Alice')
    expect(rule.actions).toHaveLength(1)

    const updatedResponse = await api(
      app,
      alice,
      'PATCH',
      `/api/workspaces/${alice.workspaceId}/automations/${rule.id}`,
      { name: 'Aviso urgente v2', description: 'Descripción editada.' },
    )
    expect(updatedResponse.statusCode, updatedResponse.body).toBe(200)
    expect((updatedResponse.json() as { rule: AutomationRule }).rule.name).toBe('Aviso urgente v2')

    const duplicateResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/automations/${rule.id}/duplicate`,
    )
    expect(duplicateResponse.statusCode, duplicateResponse.body).toBe(201)
    const duplicate = (duplicateResponse.json() as { rule: AutomationRule }).rule
    expect(duplicate.name).toBe('Aviso urgente v2 (copia)')
    expect(duplicate.enabled).toBe(false)
    expect(duplicate.actions[0]?.id).not.toBe(rule.actions[0]?.id)

    const toggleResponse = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/automations/${rule.id}/toggle`,
      { enabled: true },
    )
    expect(toggleResponse.statusCode, toggleResponse.body).toBe(200)
    expect((toggleResponse.json() as { rule: AutomationRule }).rule.enabled).toBe(true)

    const deniedToggle = await api(
      app,
      bob,
      'POST',
      `/api/workspaces/${bob.workspaceId}/automations/${rule.id}/toggle`,
      { enabled: false },
    )
    expect(deniedToggle.statusCode).toBe(403)
    const deniedDelete = await api(
      app,
      bob,
      'DELETE',
      `/api/workspaces/${bob.workspaceId}/automations/${rule.id}`,
    )
    expect(deniedDelete.statusCode).toBe(403)

    const deleteDuplicate = await api(
      app,
      alice,
      'DELETE',
      `/api/workspaces/${alice.workspaceId}/automations/${duplicate.id}`,
    )
    expect(deleteDuplicate.statusCode, deleteDuplicate.body).toBe(200)

    const message = await sendMessage(alice, general.id, 'Esto es urgente de verdad')
    const destinoMessages = await channelMessages(alice, destino.id)
    expect(destinoMessages).toHaveLength(1)
    expect(destinoMessages[0]?.content).toBe(
      `Aviso de Alice en #general: Esto es urgente de verdad · /m/${message.id}`,
    )

    const runs = await ruleRuns(alice, rule.id)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      status: 'success',
      ruleName: 'Aviso urgente v2',
      error: null,
    })
    expect(runs[0]?.triggerSummary).toContain('Esto es urgente de verdad')
    expect(runs[0]?.steps[0]).toMatchObject({ type: 'send_message', status: 'success' })
    expect(runs[0]?.startedAt).toBeTruthy()

    const data = await overview(alice)
    expect(data.rules.map((item) => item.id)).toEqual([rule.id])
    expect(data.runs).toHaveLength(1)
    const types = new Set(data.audit.map((entry) => entry.type))
    for (const expected of [
      'rule.previewed',
      'rule.created',
      'rule.updated',
      'rule.duplicated',
      'rule.enabled',
      'rule.deleted',
      'run.completed',
    ]) {
      expect(types.has(expected), `Falta auditoría ${expected}`).toBe(true)
    }

    // Validaciones básicas de seguridad y configuración.
    const noCondition = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/automations`,
      { ...draft, name: 'Sin condición', triggerConfig: { channelId: general.id } },
    )
    expect(noCondition.statusCode).toBe(400)
    const noActions = await api(
      app,
      alice,
      'POST',
      `/api/workspaces/${alice.workspaceId}/automations`,
      { ...draft, name: 'Sin acciones', actions: [] },
    )
    expect(noActions.statusCode).toBe(400)
    const past = await api(app, alice, 'POST', `/api/workspaces/${alice.workspaceId}/automations`, {
      name: 'Pasada',
      triggerType: 'schedule_once',
      triggerConfig: { at: new Date(clock - 60_000).toISOString() },
      actions: draft.actions,
    })
    expect(past.statusCode).toBe(400)
  })

  it('dispara por mensaje con palabra, persona y etiqueta, y ejecuta mensaje, aviso y mención a un agente', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const invite = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob Molina', 'bob@example.com', invite)
    const general = generalOf(await bootstrap(app, alice))
    const destino = await createChannel(alice, 'destino')
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsBaseUrl = address.replace('http', 'ws')

    const { agent, token } = await createAgent(alice, {
      name: 'Demo',
      channelIds: [general.id, destino.id],
    })
    const fake = connectFakeAgent(wsBaseUrl, token, async (context, text) => {
      context.sessionUpdate({
        sessionUpdate: 'agent_message_chunk',
        content: {
          type: 'text',
          text: `Respuesta a: ${text.includes('servidor') ? 'servidor' : 'otro'}`,
        },
      })
      return 'end_turn'
    })
    await waitUntil(
      async () => (await agentList(alice)).find((item) => item.id === agent.id)?.online,
      4000,
      'agente en línea',
    )

    const bobWs = new WsClient(`${wsBaseUrl}/ws`, bob.cookie)
    await bobWs.waitFor('hello')

    const combined = await createRule(alice, {
      name: 'Incidente completo',
      enabled: true,
      triggerType: 'message',
      triggerConfig: {
        channelId: general.id,
        contains: 'urgente',
        authorId: bob.user.id,
        tag: 'incidente',
      },
      actions: [
        {
          type: 'send_message',
          config: {
            channelId: destino.id,
            text: '{{autor}}|{{canal}}|{{texto}}|{{enlace}}',
          },
        },
        {
          type: 'notify_person',
          config: { userId: bob.user.id, text: 'Aviso: {{texto}}' },
        },
        {
          type: 'mention_agent',
          config: {
            agentId: agent.id,
            channelId: destino.id,
            text: 'Contexto: {{autor}} en {{canal}} dijo {{texto}} ({{enlace}})',
          },
        },
      ],
    })

    const triggerMessage = await sendMessage(
      bob,
      general.id,
      '#incidente urgente: se cayó el servidor',
    )
    const notification = await bobWs.waitFor(
      'automation.notification',
      (event) => event.ruleId === combined.id,
    )
    expect(notification.text).toBe('Aviso: #incidente urgente: se cayó el servidor')

    const destinoMessages = await channelMessages(alice, destino.id)
    expect(
      destinoMessages.some(
        (item) =>
          item.content ===
          `Bob Molina|#general|#incidente urgente: se cayó el servidor|/m/${triggerMessage.id}`,
      ),
    ).toBe(true)
    const mentionMessage = destinoMessages.find((item) => item.content.startsWith('Contexto:'))
    expect(mentionMessage?.content).toContain('Bob Molina en #general dijo #incidente urgente')
    expect(mentionMessage?.content).toContain(`/m/${triggerMessage.id}`)
    expect(mentionMessage?.content).toContain('@Demo')

    const reply = await waitUntil(
      async () =>
        (await channelMessages(alice, destino.id)).find(
          (item) => item.author.id === agent.id && item.content === 'Respuesta a: servidor',
        ),
      4000,
      'respuesta del agente',
    )
    expect(reply.content).toBe('Respuesta a: servidor')
    expect(fake.prompts).toHaveLength(1)
    expect(fake.prompts[0]?.text).toContain(
      'Contexto: Bob Molina en #general dijo #incidente urgente',
    )
    expect(fake.prompts[0]?.text).toContain(`/m/${triggerMessage.id}`)

    const bobBoot = await bootstrap(app, bob)
    const dm = bobBoot.dms.find((item) => item.dmUser?.id === alice.user.id)
    expect(dm).toBeTruthy()
    if (dm) {
      const dmMessages = await channelMessages(bob, dm.id)
      expect(
        dmMessages.some(
          (item) => item.content === 'Aviso: #incidente urgente: se cayó el servidor',
        ),
      ).toBe(true)
    }

    const runs = await ruleRuns(alice, combined.id)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.status).toBe('success')
    expect(runs[0]?.steps.map((step) => step.type)).toEqual([
      'send_message',
      'notify_person',
      'mention_agent',
    ])
    expect(runs[0]?.steps.every((step) => step.status === 'success')).toBe(true)

    // No coincide si falta una condición (persona, etiqueta o palabra).
    await sendMessage(alice, general.id, '#incidente urgente de Alice')
    await sendMessage(bob, general.id, 'urgente sin etiqueta')
    await sendMessage(bob, general.id, '#incidente sin palabra clave')
    expect(await ruleRuns(alice, combined.id)).toHaveLength(1)

    // Condiciones individuales: palabra, persona y etiqueta.
    const onlyWord = await createRule(alice, {
      name: 'Solo palabra',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'palabra' },
      actions: [
        { type: 'send_message', config: { channelId: destino.id, text: 'Palabra: {{texto}}' } },
      ],
    })
    const onlyAuthor = await createRule(alice, {
      name: 'Solo persona',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, authorId: alice.user.id },
      actions: [
        { type: 'send_message', config: { channelId: destino.id, text: 'Persona: {{autor}}' } },
      ],
    })
    const onlyTag = await createRule(alice, {
      name: 'Solo etiqueta',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, tag: 'aviso' },
      actions: [
        { type: 'send_message', config: { channelId: destino.id, text: 'Etiqueta: {{texto}}' } },
      ],
    })
    await sendMessage(alice, general.id, 'una palabra clave')
    await sendMessage(alice, general.id, 'mensaje normal de Alice')
    await sendMessage(bob, general.id, '#aviso algo importante')
    expect((await ruleRuns(alice, onlyWord.id))[0]?.status).toBe('success')
    expect((await ruleRuns(alice, onlyAuthor.id))[0]?.status).toBe('success')
    expect((await ruleRuns(alice, onlyTag.id))[0]?.status).toBe('success')
    const finalMessages = await channelMessages(alice, destino.id)
    expect(finalMessages.some((item) => item.content === 'Palabra: una palabra clave')).toBe(true)
    expect(finalMessages.some((item) => item.content === 'Persona: Alice')).toBe(true)
    expect(finalMessages.some((item) => item.content === 'Etiqueta: #aviso algo importante')).toBe(
      true,
    )

    fake.close()
    bobWs.close()
  })

  it('dispara al abrir un tema, al responder y al crear o cambiar filas, y ejecuta crear tema y crear fila', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const invite = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', invite)
    const general = generalOf(await bootstrap(app, alice))
    const destino = await createChannel(alice, 'destino')
    const foro = await createChannel(alice, 'foro', { channelType: 'forum' })
    await joinChannel(bob, foro.id)
    const list = await createList(alice, general.id, 'Tareas')
    const textColumn = list.columns.find((column) => column.kind === 'text')
    const statusColumn = list.columns.find((column) => column.kind === 'status')
    if (!textColumn || !statusColumn) throw new Error('Faltan columnas de la lista.')

    const forumTopicRule = await createRule(alice, {
      name: 'Nuevo tema',
      enabled: true,
      triggerType: 'forum_topic',
      triggerConfig: { channelId: foro.id },
      actions: [
        {
          type: 'send_message',
          config: {
            channelId: destino.id,
            text: 'Tema: {{titulo}} por {{autor}} · {{enlace}}',
          },
        },
      ],
    })
    const forumReplyRule = await createRule(alice, {
      name: 'Nueva respuesta',
      enabled: true,
      triggerType: 'forum_reply',
      triggerConfig: { channelId: foro.id },
      actions: [
        {
          type: 'send_message',
          config: {
            channelId: destino.id,
            text: 'Respuesta de {{autor}} en {{tema}}: {{texto}} · {{enlace}}',
          },
        },
      ],
    })
    const openTopicRule = await createRule(alice, {
      name: 'Abrir tema desde mensaje',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'abrir-tema' },
      actions: [
        {
          type: 'create_forum_topic',
          config: {
            forumChannelId: foro.id,
            title: 'Incidencia: {{texto}}',
            content: 'Creado por {{autor}} en {{canal}}. Enlace: {{enlace}}',
            tags: ['automatico'],
          },
        },
      ],
    })
    const listAddedRule = await createRule(alice, {
      name: 'Fila añadida',
      enabled: true,
      triggerType: 'list_row_added',
      triggerConfig: { listId: list.list.id },
      actions: [
        {
          type: 'send_message',
          config: {
            channelId: destino.id,
            text: 'Fila añadida en {{lista}}: {{fila}} · {{enlace}}',
          },
        },
      ],
    })
    const listUpdatedRule = await createRule(alice, {
      name: 'Fila actualizada',
      enabled: true,
      triggerType: 'list_row_updated',
      triggerConfig: { listId: list.list.id },
      actions: [
        {
          type: 'send_message',
          config: { channelId: destino.id, text: 'Fila actualizada: {{fila}}' },
        },
      ],
    })
    const createRowRule = await createRule(alice, {
      name: 'Crear fila desde mensaje',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'crear-fila' },
      actions: [
        {
          type: 'create_list_row',
          config: {
            listId: list.list.id,
            cells: {
              [textColumn.id]: '{{texto}}',
              [statusColumn.id]: 'Pendiente',
            },
            dueDate: '2026-12-31',
          },
        },
      ],
    })

    const sourceMessage = await sendMessage(alice, general.id, 'abrir-tema caída del servicio')
    const topicRun = await waitUntil(
      async () => (await ruleRuns(alice, openTopicRule.id))[0],
      4000,
      'regla de crear tema',
    )
    expect(topicRun.status).toBe('success')
    expect(topicRun.steps[0]?.type).toBe('create_forum_topic')
    const topicsResponse = await api(app, alice, 'GET', `/api/channels/${foro.id}/forum/topics`)
    expect(topicsResponse.statusCode, topicsResponse.body).toBe(200)
    const topics = (
      topicsResponse.json() as {
        topics: Array<{ id: string; title: string; tags: string[]; messageId: string }>
      }
    ).topics
    const topic = topics.find((item) => item.title === 'Incidencia: abrir-tema caída del servicio')
    expect(topic).toBeTruthy()
    expect(topic?.tags).toContain('automatico')
    const topicDetailResponse = await api(app, alice, 'GET', `/api/forum/topics/${topic?.id}`)
    expect(topicDetailResponse.statusCode, topicDetailResponse.body).toBe(200)
    const topicDetail = topicDetailResponse.json() as ForumTopicDetailResponse
    expect(topicDetail.post.content).toBe(
      `Creado por Alice en #general. Enlace: /m/${sourceMessage.id}`,
    )

    const topicRuleRun = await waitUntil(
      async () => (await ruleRuns(alice, forumTopicRule.id))[0],
      4000,
      'regla de tema nuevo',
    )
    expect(topicRuleRun.status).toBe('success')
    expect(topicRuleRun.steps[0]?.summary).toBe('Mensaje enviado a #destino')
    const afterTopic = await channelMessages(alice, destino.id)
    expect(
      afterTopic.some(
        (item) =>
          item.content ===
          `Tema: Incidencia: abrir-tema caída del servicio por Alice · /forum/topics/${topic?.id}`,
      ),
    ).toBe(true)

    const reply = await sendMessage(bob, foro.id, 'Respuesta de Bob al tema', topic?.messageId)
    const replyRun = await waitUntil(
      async () => (await ruleRuns(alice, forumReplyRule.id))[0],
      4000,
      'regla de respuesta',
    )
    expect(replyRun.status).toBe('success')
    const afterReply = await channelMessages(alice, destino.id)
    expect(
      afterReply.some(
        (item) =>
          item.content ===
          `Respuesta de Bob en Incidencia: abrir-tema caída del servicio: Respuesta de Bob al tema · /m/${reply.id}`,
      ),
    ).toBe(true)

    await sendMessage(alice, general.id, 'crear-fila revisar contrato')
    const createRowRun = await waitUntil(
      async () => (await ruleRuns(alice, createRowRule.id))[0],
      4000,
      'regla de crear fila',
    )
    expect(createRowRun.status).toBe('success')
    expect(createRowRun.steps[0]?.type).toBe('create_list_row')
    const listDetailResponse = await api(app, alice, 'GET', `/api/lists/${list.list.id}`)
    expect(listDetailResponse.statusCode, listDetailResponse.body).toBe(200)
    const listDetail = listDetailResponse.json() as ListDetail
    const row = listDetail.rows.find(
      (item) => item.cells[textColumn.id] === 'crear-fila revisar contrato',
    )
    expect(row).toBeTruthy()
    expect(row?.cells[statusColumn.id]).toBe('Pendiente')
    expect(row?.dueDate).toBe('2026-12-31')

    const addedRun = await waitUntil(
      async () => (await ruleRuns(alice, listAddedRule.id))[0],
      4000,
      'regla de fila añadida',
    )
    expect(addedRun.status).toBe('success')
    expect(addedRun.steps[0]?.summary).toBe('Mensaje enviado a #destino')
    const afterRow = await channelMessages(alice, destino.id)
    expect(
      afterRow.some((item) =>
        item.content.includes('Fila añadida en Tareas: Tarea: crear-fila revisar contrato'),
      ),
    ).toBe(true)

    const updateResponse = await api(
      app,
      alice,
      'PATCH',
      `/api/lists/${list.list.id}/rows/${row?.id}`,
      { cells: { [textColumn.id]: 'Revisado' } },
    )
    expect(updateResponse.statusCode, updateResponse.body).toBe(200)
    const updatedRun = await waitUntil(
      async () => (await ruleRuns(alice, listUpdatedRule.id))[0],
      4000,
      'regla de fila actualizada',
    )
    expect(updatedRun.status).toBe('success')
    const afterUpdate = await channelMessages(alice, destino.id)
    expect(
      afterUpdate.some((item) => item.content.includes('Fila actualizada: Tarea: Revisado')),
    ).toBe(true)
    expect(await ruleRuns(alice, listAddedRule.id)).toHaveLength(1)
  })

  it('ejecuta reglas programadas una vez y cada día a la hora fijada', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))
    const destino = await createChannel(alice, 'destino')
    clock = Date.parse('2026-12-16T09:00:00.000Z')

    const once = await createRule(alice, {
      name: 'Aviso único',
      enabled: true,
      triggerType: 'schedule_once',
      triggerConfig: { at: '2026-12-16T09:01:00.000Z' },
      actions: [
        {
          type: 'send_message',
          config: { channelId: destino.id, text: 'Una vez: {{titulo}} · {{disparador}}' },
        },
      ],
    })
    const daily = await createRule(alice, {
      name: 'Resumen diario',
      enabled: true,
      triggerType: 'schedule_daily',
      triggerConfig: { time: '09:30', timezone: 'UTC' },
      actions: [
        {
          type: 'send_message',
          config: { channelId: destino.id, text: 'Diaria: {{disparador}} · {{titulo}}' },
        },
      ],
    })
    await sleep(120)
    expect(await ruleRuns(alice, once.id)).toHaveLength(0)
    expect(await ruleRuns(alice, daily.id)).toHaveLength(0)

    clock = Date.parse('2026-12-16T09:01:00.000Z')
    const onceRun = await waitUntil(
      async () => (await ruleRuns(alice, once.id))[0],
      4000,
      'regla de hora fija',
    )
    expect(onceRun.status).toBe('success')
    expect(onceRun.steps[0]?.summary).toBe('Mensaje enviado a #destino')
    let messages = await channelMessages(alice, destino.id)
    expect(messages.some((item) => item.content === 'Una vez: Aviso único · Hora fija')).toBe(true)
    expect(await ruleRuns(alice, daily.id)).toHaveLength(0)

    clock = Date.parse('2026-12-16T09:30:00.000Z')
    const dailyRun = await waitUntil(
      async () => (await ruleRuns(alice, daily.id))[0],
      4000,
      'regla diaria',
    )
    expect(dailyRun.status).toBe('success')
    messages = await channelMessages(alice, destino.id)
    expect(
      messages.some((item) => item.content === 'Diaria: Cada día a una hora · Resumen diario'),
    ).toBe(true)

    clock = Date.parse('2026-12-17T09:30:00.000Z')
    await waitUntil(
      async () => ((await ruleRuns(alice, daily.id)).length === 2 ? true : null),
      4000,
      'segunda ejecución diaria',
    )
    expect(await ruleRuns(alice, once.id)).toHaveLength(1)
    expect(await ruleRuns(alice, daily.id)).toHaveLength(2)
    expect(general.id).toBeTruthy()
  })

  it('evita bucles en cadena y limita las ejecuciones por minuto con auditoría', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))
    const destino = await createChannel(alice, 'destino')

    const loopRule = await createRule(alice, {
      name: 'Eco con bucle',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'bucle' },
      actions: [
        {
          type: 'send_message',
          config: { channelId: general.id, text: 'eco: {{texto}}' },
        },
      ],
    })
    await sendMessage(alice, general.id, 'bucle de prueba')
    const loopRuns = await ruleRuns(alice, loopRule.id)
    expect(loopRuns).toHaveLength(2)
    expect(loopRuns.filter((run) => run.status === 'success')).toHaveLength(1)
    const skipped = loopRuns.find((run) => run.status === 'skipped')
    expect(skipped?.error).toContain('Bucle evitado')
    const loopAudit = (await overview(alice)).audit.find(
      (entry) => entry.type === 'run.loop_blocked',
    )
    expect(loopAudit?.ruleId).toBe(loopRule.id)

    const limitedRule = await createRule(alice, {
      name: 'Limitada',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'limite' },
      actions: [
        {
          type: 'send_message',
          config: { channelId: destino.id, text: 'ok {{texto}}' },
        },
      ],
    })
    for (let index = 1; index <= 12; index += 1) {
      await sendMessage(alice, general.id, `limite ${index}`)
    }
    const limitedRuns = await ruleRuns(alice, limitedRule.id)
    expect(limitedRuns).toHaveLength(12)
    expect(limitedRuns.filter((run) => run.status === 'success')).toHaveLength(10)
    const rateSkipped = limitedRuns.filter((run) => run.status === 'skipped')
    expect(rateSkipped).toHaveLength(2)
    expect(rateSkipped.every((run) => run.error?.includes('10 ejecuciones por minuto'))).toBe(true)
    const rateAudit = (await overview(alice)).audit.filter(
      (entry) => entry.type === 'run.rate_limited',
    )
    expect(rateAudit).toHaveLength(2)
    const destinoMessages = await channelMessages(alice, destino.id)
    expect(destinoMessages).toHaveLength(10)
  })

  it('oculta reglas y ejecuciones de canales privados a quien no es miembro', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const invite = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', invite)
    const general = generalOf(await bootstrap(app, alice))
    const privado = await createChannel(alice, 'secreto', { kind: 'private' })
    const publicRule = await createRule(alice, {
      name: 'Pública',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'hola' },
      actions: [
        { type: 'send_message', config: { channelId: general.id, text: 'Saludo para {{autor}}' } },
      ],
    })
    const privateRule = await createRule(alice, {
      name: 'Privada',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: privado.id, contains: 'secreto' },
      actions: [
        { type: 'send_message', config: { channelId: privado.id, text: 'Recibido en privado' } },
      ],
    })
    await sendMessage(alice, general.id, 'hola equipo')
    await sendMessage(alice, privado.id, 'secreto interno')

    const bobOverview = await overview(bob)
    expect(bobOverview.rules.map((rule) => rule.id)).toEqual([publicRule.id])
    expect(bobOverview.runs.every((run) => run.ruleId === publicRule.id)).toBe(true)
    const bobPrivateRuns = await api(
      app,
      bob,
      'GET',
      `/api/workspaces/${bob.workspaceId}/automations/${privateRule.id}/runs`,
    )
    expect(bobPrivateRuns.statusCode).toBe(404)
    const bobPrivateUpdate = await api(
      app,
      bob,
      'PATCH',
      `/api/workspaces/${bob.workspaceId}/automations/${privateRule.id}`,
      { name: 'Intento' },
    )
    expect(bobPrivateUpdate.statusCode).toBe(403)
    const aliceOverview = await overview(alice)
    expect(aliceOverview.rules).toHaveLength(2)
    expect(aliceOverview.runs).toHaveLength(2)
  })

  it('respeta el modo de prueba, las políticas de aprobación y los límites del agente al mencionarlo desde una regla', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsBaseUrl = address.replace('http', 'ws')
    const { agent, token } = await createAgent(alice, {
      name: 'Demo',
      channelIds: [general.id],
      testMode: true,
      limits: { maxTurnsPerHour: 1 },
      approvalRules: [{ channelId: general.id, toolKind: 'edit', policy: 'always' }],
    })
    const outcomes: string[] = []
    const fake = connectFakeAgent(wsBaseUrl, token, async (context) => {
      context.sessionUpdate({
        sessionUpdate: 'tool_call',
        toolCallId: 'nota-1',
        title: 'Guardar nota en disco',
        kind: 'edit',
        status: 'pending',
        rawInput: { nota: 'hola' },
      })
      const decision = await context.requestPermission({
        toolCall: {
          toolCallId: 'nota-1',
          title: 'Guardar nota en disco',
          kind: 'edit',
          rawInput: { nota: 'hola' },
        },
        options: PERMISSION_OPTIONS,
      })
      outcomes.push(
        decision.outcome.outcome === 'selected'
          ? decision.outcome.optionId
          : decision.outcome.outcome,
      )
      context.sessionUpdate({
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'No ejecuté nada.' },
      })
      return 'end_turn'
    })
    await waitUntil(
      async () => (await agentList(alice)).find((item) => item.id === agent.id)?.online,
      4000,
      'agente en línea',
    )

    const rule = await createRule(alice, {
      name: 'Mencionar agente',
      enabled: true,
      triggerType: 'message',
      triggerConfig: { channelId: general.id, contains: 'agente' },
      actions: [
        {
          type: 'mention_agent',
          config: {
            agentId: agent.id,
            channelId: general.id,
            text: 'Contexto para el agente: {{texto}}',
          },
        },
      ],
    })

    await sendMessage(alice, general.id, 'agente revisa esto')
    const pending = await waitUntil(
      async () => (await agentOverview(alice)).pendingApprovals[0],
      4000,
      'aprobación simulada',
    )
    expect(pending).toMatchObject({ simulated: true, title: 'Guardar nota en disco' })
    const decided = await api(app, alice, 'POST', `/api/approvals/${pending.id}/decide`, {
      optionId: 'permitir',
    })
    expect(decided.statusCode, decided.body).toBe(200)
    const approval = (decided.json() as { approval: AgentApproval }).approval
    expect(approval).toMatchObject({ status: 'approved', simulated: true })
    const reply = await waitUntil(
      async () =>
        (await channelMessages(alice, general.id)).find(
          (item) => item.author.id === agent.id && item.content.includes('No ejecuté nada.'),
        ),
      4000,
      'respuesta del agente',
    )
    expect(reply.content).toContain('Modo de prueba')
    expect(outcomes).toEqual(['rechazar'])
    const activity = await agentOverview(alice)
    expect(activity.audit.some((entry) => entry.type === 'test.simulated')).toBe(true)
    expect(
      activity.audit.some(
        (entry) => entry.type === 'approval.requested' && entry.data?.simulated === true,
      ),
    ).toBe(true)
    expect((await ruleRuns(alice, rule.id))[0]?.status).toBe('success')

    // Segundo disparo: el límite de un turno por hora bloquea el turno del agente.
    await sendMessage(alice, general.id, 'agente otra vez')
    await waitUntil(
      async () =>
        (await agentOverview(alice)).audit.find(
          (entry) => entry.type === 'limit.reached' && entry.data?.blocked === true,
        ),
      4000,
      'límite del agente',
    )
    expect(fake.prompts).toHaveLength(1)
    const finalRuns = await ruleRuns(alice, rule.id)
    expect(finalRuns.filter((run) => run.status === 'success')).toHaveLength(2)
    expect(finalRuns.filter((run) => run.status === 'skipped')).toHaveLength(2)

    fake.close()
  })
})
