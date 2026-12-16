import { randomUUID } from 'node:crypto'
import {
  AcpClient,
  AcpPeer,
  extractText,
  type InitializeResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionNotification,
} from '@nexo/acp'
import {
  type AgentApproval,
  type AgentApprovalOption,
  type AgentCredentialsResponse,
  type AgentSummary,
  type AgentsOverviewResponse,
  type AgentTurnState,
  type AgentTurnTool,
  MESSAGE_MAX_LENGTH,
} from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { all, type Db, get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import type { RealtimeHub } from '../realtime.js'
import {
  type ChannelRow,
  getChannelById,
  getUserById,
  getWorkspaceById,
  isChannelMember,
  type MessageRow,
  messageMentionsUser,
  serializeMessage,
  toUserSummary,
  type UserRow,
} from '../store.js'
import { channelPromptLabel } from './context.js'
import * as repo from './repository.js'
import { hashAgentToken } from './tokens.js'

export interface AgentManagerLogger {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

export interface AgentManagerOptions {
  /** Directorio de trabajo que se pasa en session/new. */
  agentCwd?: string
  /** Espera máxima a que un agente conecte antes de descartar un turno encolado. */
  connectWaitMs?: number
  /** Margen para que el agente confirme la cancelación antes de forzarla. */
  cancelGraceMs?: number
  initializeTimeoutMs?: number
  typingIntervalMs?: number
  logger?: AgentManagerLogger
}

export interface AcpUpgradeRequest {
  headers: { authorization?: string }
  query?: unknown
}

interface AgentConnection {
  agentId: string
  workspaceId: string
  agentName: string
  socket: WebSocket
  peer: AcpPeer
  client: AcpClient
  info: InitializeResponse | null
  sessionId: string | null
  ready: boolean
  closed: boolean
  currentTurnId: string | null
  handshakeTimer?: ReturnType<typeof setTimeout>
}

interface PendingApproval {
  resolve: (response: RequestPermissionResponse) => void
  toolCallId: string
  options: AgentApprovalOption[]
}

interface ActiveTurn {
  id: string
  agentId: string
  agentName: string
  workspaceId: string
  channelId: string
  parentId: string | null
  connection: AgentConnection
  sessionId: string
  createdAt: string
  text: string
  status: 'running' | 'waiting_approval'
  tool: AgentTurnTool | null
  sawDelta: boolean
  aborted: boolean
  cancelledBy: string | null
  finished: boolean
  pendingApprovals: Map<string, PendingApproval>
  typingTimer?: ReturnType<typeof setInterval>
  typingActive: boolean
  cancelTimer?: ReturnType<typeof setTimeout>
}

interface TurnRequest {
  agentId: string
  workspaceId: string
  channelId: string
  triggerMessageId: string
  parentId: string | null
}

export interface CreateAgentInput {
  name: string
  title?: string
  description?: string
  adapterName?: string | null
  adapterVersion?: string | null
  channelIds?: string[]
}

export interface UpdateAgentInput {
  name?: string
  title?: string
  description?: string
  channelIds?: string[]
}

const AGENT_CAPABILITIES_NOTE = 'No tienes acceso a otros canales.'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function silentLogger(): AgentManagerLogger {
  return { info: () => undefined, warn: () => undefined, error: () => undefined }
}

function extractToken(request: AcpUpgradeRequest): string | null {
  const header = request.headers.authorization
  if (typeof header === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(header.trim())
    if (match?.[1]) return match[1].trim()
  }
  const query = request.query as Record<string, unknown> | undefined
  if (query && typeof query.token === 'string' && query.token.trim()) return query.token.trim()
  return null
}

function numericEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

/**
 * Gestiona agentes ACP: conexiones del puente WebSocket, turnos en cola por
 * agente, streaming, aprobaciones humanas y cancelación.
 */
export class AgentManager {
  private readonly connections = new Map<string, AgentConnection>()
  private readonly connectionWaiters = new Map<string, Set<() => void>>()
  private readonly activeTurns = new Map<string, ActiveTurn>()
  private readonly activeTurnByAgent = new Map<string, string>()
  private readonly queues = new Map<string, Promise<void>>()
  private readonly agentCwd: string
  private readonly connectWaitMs: number
  private readonly cancelGraceMs: number
  private readonly initializeTimeoutMs: number
  private readonly typingIntervalMs: number
  private readonly log: AgentManagerLogger
  private closed = false

  constructor(
    private readonly db: Db,
    private readonly hub: RealtimeHub,
    options: AgentManagerOptions = {},
  ) {
    this.agentCwd = options.agentCwd ?? process.env.NEXO_AGENT_CWD ?? process.cwd()
    this.connectWaitMs = options.connectWaitMs ?? numericEnv('NEXO_AGENT_CONNECT_WAIT_MS', 1500)
    this.cancelGraceMs = options.cancelGraceMs ?? numericEnv('NEXO_AGENT_CANCEL_GRACE_MS', 4000)
    this.initializeTimeoutMs = options.initializeTimeoutMs ?? 15_000
    this.typingIntervalMs = options.typingIntervalMs ?? 2500
    const quiet = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST)
    this.log =
      options.logger ??
      (quiet
        ? silentLogger()
        : {
            info: (message) => console.error(`[agentes] ${message}`),
            warn: (message) => console.error(`[agentes] ${message}`),
            error: (message) => console.error(`[agentes] ${message}`),
          })
    repo.cancelOrphanAgentWork(this.db)
  }

  /** Cierra conexiones y turnos activos (al apagar el servidor). */
  close(): void {
    if (this.closed) return
    this.closed = true
    for (const set of this.connectionWaiters.values()) set.clear()
    this.connectionWaiters.clear()
    for (const conn of [...this.connections.values()]) {
      this.dropConnection(conn, 'Servidor cerrado', 1001)
    }
    for (const turn of [...this.activeTurns.values()]) {
      if (!turn.finished) this.finishTurn(turn, 'cancelled', 'cancelled', 'Servidor cerrado.')
    }
  }

  // --- Gestión de agentes (REST) -------------------------------------------

  private summarizeAgent(row: repo.AgentViewRow): AgentSummary {
    return repo.serializeAgentSummary(this.db, row, {
      online: this.hub.isOnline(row.user_id),
      activeTurnId: this.activeTurnByAgent.get(row.user_id) ?? null,
    })
  }

  listAgents(workspaceId: string): AgentSummary[] {
    return repo.listAgentRows(this.db, workspaceId).map((row) => this.summarizeAgent(row))
  }

  getOverview(workspaceId: string, viewerId: string): AgentsOverviewResponse {
    return {
      agents: this.listAgents(workspaceId),
      pendingApprovals: repo.listPendingApprovalsForViewer(this.db, workspaceId, viewerId),
      audit: repo.listAgentAudit(this.db, workspaceId, viewerId, 40),
    }
  }

  createAgent(
    actor: UserRow,
    workspaceId: string,
    input: CreateAgentInput,
  ): AgentCredentialsResponse {
    const workspace = getWorkspaceById(this.db, workspaceId)
    if (!workspace) throw new HttpError(404, 'Espacio no encontrado.')
    const channelIds = repo.validateAgentChannels(
      this.db,
      workspaceId,
      actor.id,
      input.channelIds ?? [],
    )
    const { agentId, token } = repo.createAgentRecords(this.db, {
      workspaceId,
      actorId: actor.id,
      name: input.name,
      title: input.title ?? '',
      description: input.description ?? '',
      adapterName: input.adapterName ?? null,
      adapterVersion: input.adapterVersion ?? null,
      channelIds,
    })
    repo.logAgentAudit(this.db, {
      workspaceId,
      agentId,
      type: 'agent.created',
      summary: `Agente creado: ${input.name}`,
      data: {
        by: actor.name,
        channelIds,
        adapterName: input.adapterName ?? null,
      },
    })
    this.hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    this.hub.emitToWorkspace(workspaceId, { type: 'agents.refresh' })
    const row = repo.getAgentRow(this.db, workspaceId, agentId)
    if (!row) throw new HttpError(500, 'No se pudo crear el agente.')
    return { agent: this.summarizeAgent(row), token }
  }

  updateAgent(
    actor: UserRow,
    workspaceId: string,
    agentId: string,
    input: UpdateAgentInput,
  ): AgentSummary {
    const row = repo.getAgentRow(this.db, workspaceId, agentId)
    if (!row) throw new HttpError(404, 'Agente no encontrado.')
    const existingChannels = repo.agentChannelIds(this.db, agentId)
    const nextChannels = input.channelIds
      ? repo.validateAgentChannels(
          this.db,
          workspaceId,
          actor.id,
          input.channelIds,
          existingChannels,
        )
      : existingChannels
    const added = nextChannels.filter((id) => !existingChannels.includes(id))
    const removed = existingChannels.filter((id) => !nextChannels.includes(id))
    const name = input.name?.trim()
    if (input.name !== undefined && !name) {
      throw new HttpError(400, 'Escribe un nombre para el agente.')
    }
    repo.updateAgentRecords(this.db, agentId, {
      name,
      title: input.title,
      description: input.description,
      addChannelIds: added,
      removeChannelIds: removed,
    })
    for (const channelId of removed) this.cancelAgentTurnsInChannel(agentId, channelId, actor.id)
    const updated = repo.getAgentRow(this.db, workspaceId, agentId)
    if (!updated) throw new HttpError(404, 'Agente no encontrado.')
    const userRow = getUserById(this.db, agentId)
    if (userRow) {
      this.hub.emitToWorkspace(workspaceId, {
        type: 'member.updated',
        user: toUserSummary(userRow),
      })
    }
    this.hub.emitToWorkspace(workspaceId, { type: 'workspace.refresh' })
    this.hub.emitToWorkspace(workspaceId, { type: 'agents.refresh' })
    repo.logAgentAudit(this.db, {
      workspaceId,
      agentId,
      type: 'agent.updated',
      summary: `Agente actualizado: ${updated.name}`,
      data: { by: actor.name, addedChannelIds: added, removedChannelIds: removed },
    })
    return this.summarizeAgent(updated)
  }

  rotateAgentToken(actor: UserRow, workspaceId: string, agentId: string): AgentCredentialsResponse {
    const row = repo.getAgentRow(this.db, workspaceId, agentId)
    if (!row) throw new HttpError(404, 'Agente no encontrado.')
    const token = repo.rotateAgentTokenRecord(this.db, agentId)
    this.cancelPendingApprovalsForAgent(agentId)
    const conn = this.connections.get(agentId)
    if (conn) this.dropConnection(conn, 'Token rotado', 4001)
    this.hub.emitToWorkspace(workspaceId, { type: 'agents.refresh' })
    repo.logAgentAudit(this.db, {
      workspaceId,
      agentId,
      type: 'agent.token_rotated',
      summary: `Token rotado: ${row.name}`,
      data: { by: actor.name },
    })
    const updated = repo.getAgentRow(this.db, workspaceId, agentId)
    if (!updated) throw new HttpError(500, 'No se pudo rotar el token.')
    return { agent: this.summarizeAgent(updated), token }
  }

  // --- Puente WebSocket ACP --------------------------------------------------

  handleSocket(socket: WebSocket, request: AcpUpgradeRequest): void {
    if (this.closed) {
      socket.close(1001, 'Servidor cerrado')
      return
    }
    const token = extractToken(request)
    if (!token) {
      socket.close(4401, 'Falta el token del agente')
      return
    }
    const row = repo.getAgentRowByTokenHash(this.db, hashAgentToken(token))
    if (!row) {
      socket.close(4401, 'Token de agente no válido')
      return
    }

    const previous = this.connections.get(row.user_id)
    if (previous) this.dropConnection(previous, 'Conexión reemplazada por otra nueva', 4000)

    const peer = new AcpPeer({
      send: (raw) => {
        if (socket.readyState === 1) socket.send(raw)
      },
    })
    const conn: AgentConnection = {
      agentId: row.user_id,
      workspaceId: row.workspace_id,
      agentName: row.name,
      socket,
      peer,
      client: new AcpClient(peer, {
        onSessionUpdate: (notification) => this.handleSessionUpdate(conn, notification),
        onPermissionRequest: (permissionRequest) =>
          this.handlePermissionRequest(conn, permissionRequest),
      }),
      info: null,
      sessionId: null,
      ready: false,
      closed: false,
      currentTurnId: null,
    }
    peer.onClosed((error) => this.handleConnectionClosed(conn, error?.message))
    this.connections.set(conn.agentId, conn)

    socket.on('message', (raw) => peer.receive(raw.toString()))
    socket.on('close', () => peer.close('Conexión cerrada por el agente'))
    socket.on('error', () => peer.close('Error en la conexión del agente'))

    void this.initializeConnection(conn)
  }

  private async initializeConnection(conn: AgentConnection): Promise<void> {
    conn.handshakeTimer = setTimeout(() => {
      if (!conn.ready && !conn.closed) {
        this.log.warn(`Tiempo agotado esperando initialize/session/new de ${conn.agentName}.`)
        this.dropConnection(conn, 'Tiempo agotado en initialize/session/new', 1011)
      }
    }, this.initializeTimeoutMs)
    conn.handshakeTimer.unref?.()
    try {
      const info = await conn.client.initialize({ name: 'Nexo', version: '0.1.0' })
      const session = await conn.client.newSession({ cwd: this.agentCwd, mcpServers: [] })
      if (conn.closed) return
      conn.info = info
      conn.sessionId = session.sessionId
      conn.ready = true
      if (conn.handshakeTimer) clearTimeout(conn.handshakeTimer)
      const adapterName = info.agentInfo?.name ?? null
      const adapterVersion = info.agentInfo?.version ?? null
      repo.setAgentAdapterInfo(this.db, conn.agentId, adapterName, adapterVersion)
      this.hub.markExternalOnline(conn.agentId)
      repo.logAgentAudit(this.db, {
        workspaceId: conn.workspaceId,
        agentId: conn.agentId,
        type: 'agent.connected',
        summary: `Agente conectado (${adapterName ?? 'ACP'}${adapterVersion ? ` ${adapterVersion}` : ''})`,
        data: { adapterName, adapterVersion, protocolVersion: info.protocolVersion },
      })
      this.hub.emitToWorkspace(conn.workspaceId, { type: 'agents.refresh' })
      this.log.info(
        `Agente ${conn.agentName} conectado por ACP (${adapterName ?? 'adaptador'}${adapterVersion ? ` ${adapterVersion}` : ''}).`,
      )
      this.flushConnectionWaiters(conn.agentId)
    } catch (error) {
      if (conn.closed) return
      this.log.warn(`No se pudo iniciar la sesión ACP de ${conn.agentName}: ${errorMessage(error)}`)
      this.dropConnection(conn, 'No se pudo iniciar la sesión ACP', 1011)
    }
  }

  private dropConnection(conn: AgentConnection, reason: string, code = 1000): void {
    conn.peer.close(reason)
    try {
      if (conn.socket.readyState === 0 || conn.socket.readyState === 1) {
        conn.socket.close(code, reason.slice(0, 120))
      } else {
        conn.socket.terminate()
      }
    } catch {
      try {
        conn.socket.terminate()
      } catch {
        // Ya estaba cerrado.
      }
    }
  }

  private handleConnectionClosed(conn: AgentConnection, reason?: string): void {
    if (conn.closed) return
    conn.closed = true
    if (conn.handshakeTimer) clearTimeout(conn.handshakeTimer)

    if (conn.currentTurnId) {
      const turn = this.activeTurns.get(conn.currentTurnId)
      if (turn && !turn.finished) {
        this.finishTurn(
          turn,
          'failed',
          null,
          `El agente se desconectó (${reason ?? 'conexión cerrada'}).`,
        )
      }
    }

    if (this.connections.get(conn.agentId) === conn) {
      this.connections.delete(conn.agentId)
      this.hub.markExternalOffline(conn.agentId)
      if (conn.ready) {
        repo.logAgentAudit(this.db, {
          workspaceId: conn.workspaceId,
          agentId: conn.agentId,
          type: 'agent.disconnected',
          summary: `Agente desconectado (${reason ?? 'conexión cerrada'})`,
        })
        this.hub.emitToWorkspace(conn.workspaceId, { type: 'agents.refresh' })
        this.log.info(`Agente ${conn.agentName} desconectado.`)
      }
    }
  }

  // --- Entrada de mensajes humanos -------------------------------------------

  /** Decide si un mensaje humano debe activar a algún agente del canal. */
  onHumanMessage(input: {
    channel: ChannelRow
    message: { id: string; parentId: string | null; content: string; author: { isAgent: boolean } }
  }): void {
    if (input.message.author.isAgent) return
    const rows = all<{ user_id: string }>(
      this.db,
      `SELECT a.user_id FROM agents a
       JOIN channel_members cm ON cm.channel_id = ? AND cm.user_id = a.user_id
       WHERE a.workspace_id = ?`,
      input.channel.id,
      input.channel.workspace_id,
    )
    for (const row of rows) {
      const agent = repo.getAgentRowById(this.db, row.user_id)
      if (!agent) continue
      const isDm = input.channel.kind === 'dm'
      if (!isDm && !messageMentionsUser(input.message.content, agent.name)) continue
      // En un foro, la mención en el mensaje inicial del tema responde dentro del tema.
      const forumParentId =
        input.channel.channel_type === 'forum' && !input.message.parentId ? input.message.id : null
      this.enqueueTurn({
        agentId: agent.user_id,
        workspaceId: input.channel.workspace_id,
        channelId: input.channel.id,
        triggerMessageId: input.message.id,
        parentId: input.message.parentId ?? forumParentId,
      })
    }
  }

  private enqueueTurn(request: TurnRequest): void {
    const previous = this.queues.get(request.agentId) ?? Promise.resolve()
    const next = previous
      .then(() => this.runTurn(request))
      .catch((error) => {
        this.log.error(`Error en la cola del agente ${request.agentId}: ${errorMessage(error)}`)
      })
    this.queues.set(request.agentId, next)
    void next.finally(() => {
      if (this.queues.get(request.agentId) === next) this.queues.delete(request.agentId)
    })
  }

  private async waitForConnection(agentId: string): Promise<AgentConnection | null> {
    const current = this.connections.get(agentId)
    if (current?.ready && !current.closed) return current
    if (this.connectWaitMs <= 0 || this.closed) return null
    return new Promise<AgentConnection | null>((resolve) => {
      let waiterSet = this.connectionWaiters.get(agentId)
      if (!waiterSet) {
        waiterSet = new Set()
        this.connectionWaiters.set(agentId, waiterSet)
      }
      const set = waiterSet
      const onReady = (): void => {
        const conn = this.connections.get(agentId)
        if (conn?.ready && !conn.closed) {
          cleanup()
          resolve(conn)
        }
      }
      const cleanup = (): void => {
        clearTimeout(timer)
        set.delete(onReady)
      }
      const timer = setTimeout(() => {
        cleanup()
        resolve(null)
      }, this.connectWaitMs)
      timer.unref?.()
      set.add(onReady)
    })
  }

  private flushConnectionWaiters(agentId: string): void {
    const set = this.connectionWaiters.get(agentId)
    if (!set) return
    for (const waiter of [...set]) waiter()
    if (set.size === 0) this.connectionWaiters.delete(agentId)
  }

  private async runTurn(request: TurnRequest): Promise<void> {
    if (this.closed) return
    const agent = repo.getAgentRowById(this.db, request.agentId)
    if (!agent || agent.workspace_id !== request.workspaceId) return
    const channel = getChannelById(this.db, request.channelId)
    if (!channel || channel.workspace_id !== request.workspaceId) return
    if (!isChannelMember(this.db, request.channelId, request.agentId)) return

    const conn = await this.waitForConnection(request.agentId)
    if (!conn || conn.closed || !conn.ready || !conn.sessionId) return
    if (this.connections.get(request.agentId) !== conn) return
    if (this.closed) return
    if (!isChannelMember(this.db, request.channelId, request.agentId)) return

    const trigger = get<MessageRow>(
      this.db,
      'SELECT * FROM messages WHERE id = ?',
      request.triggerMessageId,
    )
    if (!trigger || trigger.deleted_at || trigger.channel_id !== request.channelId) return
    const workspace = getWorkspaceById(this.db, request.workspaceId)
    if (!workspace) return

    const promptText = repo.buildTurnPrompt(this.db, {
      workspace,
      channel,
      agentId: request.agentId,
      agentName: agent.name,
      trigger,
    })

    const turnId = randomUUID()
    const createdAt = new Date().toISOString()
    repo.createAgentTurnRecord(this.db, {
      id: turnId,
      workspaceId: request.workspaceId,
      channelId: request.channelId,
      agentId: request.agentId,
      triggerMessageId: request.triggerMessageId,
      parentId: request.parentId,
    })

    const turn: ActiveTurn = {
      id: turnId,
      agentId: request.agentId,
      agentName: agent.name,
      workspaceId: request.workspaceId,
      channelId: request.channelId,
      parentId: request.parentId,
      connection: conn,
      sessionId: conn.sessionId,
      createdAt,
      text: '',
      status: 'running',
      tool: null,
      sawDelta: false,
      aborted: false,
      cancelledBy: null,
      finished: false,
      pendingApprovals: new Map(),
      typingActive: false,
    }
    this.activeTurns.set(turnId, turn)
    this.activeTurnByAgent.set(turn.agentId, turnId)
    conn.currentTurnId = turnId
    this.emitTurnSnapshot(turn)
    this.startTyping(turn)
    repo.logAgentAudit(this.db, {
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      turnId: turn.id,
      type: 'turn.started',
      summary: `Turno iniciado en ${channelPromptLabel(this.db, channel, turn.agentId)}`,
      data: { triggerMessageId: request.triggerMessageId, parentId: turn.parentId },
    })

    try {
      const response = await conn.client.prompt(turn.sessionId, promptText)
      if (turn.finished) return
      if (turn.aborted || response.stopReason === 'cancelled') {
        this.finishTurn(
          turn,
          'cancelled',
          response.stopReason === 'cancelled' ? 'cancelled' : response.stopReason,
        )
      } else {
        this.finishTurn(turn, 'completed', response.stopReason)
      }
    } catch (error) {
      if (turn.finished) return
      if (turn.aborted) {
        this.finishTurn(turn, 'cancelled', 'cancelled')
      } else {
        this.finishTurn(turn, 'failed', null, errorMessage(error))
      }
    }
  }

  // --- Streaming y herramientas ----------------------------------------------

  private emitTurnSnapshot(turn: ActiveTurn): void {
    const snapshot: AgentTurnState = {
      id: turn.id,
      agentId: turn.agentId,
      channelId: turn.channelId,
      parentId: turn.parentId,
      status: turn.status,
      tool: turn.tool ? { ...turn.tool } : null,
      createdAt: turn.createdAt,
    }
    this.hub.emitToChannel(turn.channelId, { type: 'agent.turn', turn: snapshot })
  }

  private startTyping(turn: ActiveTurn): void {
    const emitTyping = (): void => {
      this.hub.emitToChannel(
        turn.channelId,
        { type: 'typing.started', channelId: turn.channelId, userId: turn.agentId },
        { exceptUserId: turn.agentId },
      )
    }
    emitTyping()
    turn.typingActive = true
    turn.typingTimer = setInterval(() => {
      if (!turn.sawDelta && !turn.finished && !turn.aborted) emitTyping()
    }, this.typingIntervalMs)
    turn.typingTimer.unref?.()
  }

  private stopTyping(turn: ActiveTurn): void {
    if (turn.typingTimer) {
      clearInterval(turn.typingTimer)
      turn.typingTimer = undefined
    }
    if (!turn.typingActive) return
    turn.typingActive = false
    this.hub.emitToChannel(
      turn.channelId,
      { type: 'typing.stopped', channelId: turn.channelId, userId: turn.agentId },
      { exceptUserId: turn.agentId },
    )
  }

  private turnForConnection(conn: AgentConnection): ActiveTurn | undefined {
    if (!conn.currentTurnId) return undefined
    const turn = this.activeTurns.get(conn.currentTurnId)
    if (!turn || turn.finished || turn.agentId !== conn.agentId) return undefined
    return turn
  }

  private handleSessionUpdate(conn: AgentConnection, notification: SessionNotification): void {
    const turn = this.turnForConnection(conn)
    if (!turn || turn.sessionId !== notification.sessionId || turn.aborted) return
    const update = notification.update
    if (!update || typeof update !== 'object') return
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const delta = extractText(update.content)
        if (!delta) return
        if (!turn.sawDelta) {
          turn.sawDelta = true
          this.stopTyping(turn)
        }
        turn.text += delta
        this.hub.emitToChannel(turn.channelId, {
          type: 'agent.turn.delta',
          turnId: turn.id,
          agentId: turn.agentId,
          channelId: turn.channelId,
          parentId: turn.parentId,
          delta,
        })
        return
      }
      case 'tool_call': {
        const raw = update as {
          toolCallId?: unknown
          title?: unknown
          kind?: unknown
          status?: unknown
        }
        const toolCallId =
          typeof raw.toolCallId === 'string' && raw.toolCallId
            ? raw.toolCallId
            : `tool-${randomUUID()}`
        const title =
          typeof raw.title === 'string' && raw.title.trim()
            ? raw.title.trim().slice(0, 160)
            : 'Herramienta'
        const kind = typeof raw.kind === 'string' ? raw.kind : null
        const status = typeof raw.status === 'string' ? raw.status : 'pending'
        turn.tool = { toolCallId, title, kind, status }
        this.emitTurnSnapshot(turn)
        repo.logAgentAudit(this.db, {
          workspaceId: turn.workspaceId,
          channelId: turn.channelId,
          agentId: turn.agentId,
          turnId: turn.id,
          type: 'tool.call',
          summary: `Herramienta: ${title}`,
          data: { toolCallId, kind, status },
        })
        return
      }
      case 'tool_call_update': {
        const raw = update as {
          toolCallId?: unknown
          title?: unknown
          kind?: unknown
          status?: unknown
        }
        const toolCallId = typeof raw.toolCallId === 'string' ? raw.toolCallId : ''
        if (!toolCallId) return
        const title =
          typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 160) : null
        const kind = typeof raw.kind === 'string' ? raw.kind : null
        const status = typeof raw.status === 'string' ? raw.status : null
        if (turn.tool && turn.tool.toolCallId === toolCallId) {
          turn.tool = {
            toolCallId,
            title: title ?? turn.tool.title,
            kind: kind ?? turn.tool.kind,
            status: status ?? turn.tool.status,
          }
        } else if (title) {
          turn.tool = { toolCallId, title, kind, status: status ?? 'pending' }
        } else {
          return
        }
        this.emitTurnSnapshot(turn)
        if (status === 'completed' || status === 'failed') {
          repo.logAgentAudit(this.db, {
            workspaceId: turn.workspaceId,
            channelId: turn.channelId,
            agentId: turn.agentId,
            turnId: turn.id,
            type: 'tool.update',
            summary: `Herramienta ${status === 'completed' ? 'completada' : 'fallida'}: ${turn.tool.title}`,
            data: { toolCallId, status },
          })
        }
        return
      }
      default:
        return
    }
  }

  // --- Aprobaciones -----------------------------------------------------------

  private handlePermissionRequest(
    conn: AgentConnection,
    request: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> | RequestPermissionResponse {
    const cancelled: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }
    const turn = this.turnForConnection(conn)
    if (!turn || turn.aborted || request.sessionId !== turn.sessionId) return cancelled

    const options: AgentApprovalOption[] = (Array.isArray(request.options) ? request.options : [])
      .filter(
        (option) =>
          option &&
          typeof option.optionId === 'string' &&
          typeof option.name === 'string' &&
          typeof option.kind === 'string',
      )
      .slice(0, 10)
      .map((option) => ({
        optionId: option.optionId.slice(0, 80),
        name: option.name.slice(0, 80),
        kind: option.kind.slice(0, 40),
      }))
    if (options.length === 0) return cancelled

    const toolCall = (request.toolCall ?? {}) as {
      toolCallId?: unknown
      title?: unknown
      kind?: unknown
      rawInput?: unknown
    }
    const toolCallId =
      typeof toolCall.toolCallId === 'string' && toolCall.toolCallId
        ? toolCall.toolCallId.slice(0, 80)
        : `tool-${randomUUID()}`
    const title =
      typeof toolCall.title === 'string' && toolCall.title.trim()
        ? toolCall.title.trim().slice(0, 160)
        : (turn.tool?.title ?? 'Acción sensible')
    const kind =
      typeof toolCall.kind === 'string' ? toolCall.kind.slice(0, 40) : (turn.tool?.kind ?? null)
    const input = toolCall.rawInput ?? null

    const approvalId = randomUUID()
    const view = repo.createApprovalRecord(this.db, {
      id: approvalId,
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      turnId: turn.id,
      toolCallId,
      title,
      kind,
      input,
      options,
    })
    const approval = repo.serializeApproval(view)
    turn.status = 'waiting_approval'
    if (turn.tool && turn.tool.toolCallId === toolCallId) {
      turn.tool = { ...turn.tool, title, kind, status: 'pending' }
    } else {
      turn.tool = { toolCallId, title, kind, status: 'pending' }
    }
    this.emitTurnSnapshot(turn)
    this.hub.emitToChannel(turn.channelId, { type: 'agent.approval', approval })
    repo.logAgentAudit(this.db, {
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      turnId: turn.id,
      type: 'approval.requested',
      summary: `Permiso solicitado: ${title}`,
      data: { approvalId, toolCallId, kind, options: options.map((option) => option.kind) },
    })

    return new Promise<RequestPermissionResponse>((resolve) => {
      turn.pendingApprovals.set(approvalId, { resolve, toolCallId, options })
    })
  }

  decideApproval(approvalId: string, userId: string, optionId: string): AgentApproval {
    const view = repo.getApprovalView(this.db, approvalId)
    if (!view || !isChannelMember(this.db, view.channel_id, userId)) {
      throw new HttpError(404, 'Aprobación no encontrada o sin acceso.')
    }
    if (view.status !== 'pending') {
      throw new HttpError(409, 'Esta aprobación ya se ha resuelto.')
    }
    const options = repo.serializeApproval(view).options
    const option = options.find((candidate) => candidate.optionId === optionId)
    if (!option) throw new HttpError(400, 'La opción elegida no es válida.')
    if (!option.kind.startsWith('allow') && !option.kind.startsWith('reject')) {
      throw new HttpError(400, 'La opción elegida no permite decidir la aprobación.')
    }
    const decision = option.kind.startsWith('allow') ? 'approved' : 'rejected'

    let activeTurn: ActiveTurn | undefined
    for (const turn of this.activeTurns.values()) {
      if (turn.pendingApprovals.has(approvalId)) {
        activeTurn = turn
        break
      }
    }
    if (!activeTurn) {
      const stale = repo.resolveApprovalRecord(this.db, approvalId, 'cancelled', null, null)
      if (stale)
        this.hub.emitToChannel(stale.channel_id, {
          type: 'agent.approval',
          approval: repo.serializeApproval(stale),
        })
      throw new HttpError(409, 'El turno ya no está activo.')
    }

    const updatedView = repo.resolveApprovalRecord(this.db, approvalId, decision, optionId, userId)
    if (!updatedView) throw new HttpError(500, 'No se pudo resolver la aprobación.')
    const updated = repo.serializeApproval(updatedView)

    const pending = activeTurn.pendingApprovals.get(approvalId)
    activeTurn.pendingApprovals.delete(approvalId)
    pending?.resolve({ outcome: { outcome: 'selected', optionId } })
    if (activeTurn.pendingApprovals.size === 0 && !activeTurn.finished) {
      activeTurn.status = 'running'
      repo.setAgentTurnStatus(this.db, activeTurn.id, 'running')
      this.emitTurnSnapshot(activeTurn)
    }
    this.hub.emitToChannel(updated.channelId, { type: 'agent.approval', approval: updated })
    repo.logAgentAudit(this.db, {
      workspaceId: updated.workspaceId,
      channelId: updated.channelId,
      agentId: updated.agentId,
      turnId: updated.turnId,
      type: 'approval.decided',
      summary:
        decision === 'approved'
          ? `Aprobación concedida: ${updated.title} (${option.name})`
          : `Aprobación rechazada: ${updated.title} (${option.name})`,
      data: {
        approvalId,
        decision,
        optionId,
        optionName: option.name,
        optionKind: option.kind,
        decidedBy: updated.decidedByName,
      },
    })
    return updated
  }

  private resolveApprovalAsCancelled(
    turn: ActiveTurn,
    approvalId: string,
    pending: PendingApproval,
  ): void {
    turn.pendingApprovals.delete(approvalId)
    pending.resolve({ outcome: { outcome: 'cancelled' } })
    const view = repo.resolveApprovalRecord(this.db, approvalId, 'cancelled', null, null)
    if (!view) return
    const approval = repo.serializeApproval(view)
    this.hub.emitToChannel(approval.channelId, { type: 'agent.approval', approval })
    repo.logAgentAudit(this.db, {
      workspaceId: approval.workspaceId,
      channelId: approval.channelId,
      agentId: approval.agentId,
      turnId: turn.id,
      type: 'approval.cancelled',
      summary: `Aprobación cancelada: ${approval.title}`,
      data: { approvalId, reason: turn.aborted ? 'turno_cancelado' : 'turno_terminado' },
    })
  }

  private cancelPendingApprovals(turn: ActiveTurn): void {
    for (const [approvalId, pending] of [...turn.pendingApprovals.entries()]) {
      this.resolveApprovalAsCancelled(turn, approvalId, pending)
    }
  }

  private cancelPendingApprovalsForAgent(agentId: string): void {
    const ids = repo.listPendingApprovalIdsForAgent(this.db, agentId)
    for (const approvalId of ids) {
      for (const turn of this.activeTurns.values()) {
        const pending = turn.pendingApprovals.get(approvalId)
        if (pending) {
          this.resolveApprovalAsCancelled(turn, approvalId, pending)
          break
        }
      }
      const view = repo.resolveApprovalRecord(this.db, approvalId, 'cancelled', null, null)
      if (view) {
        this.hub.emitToChannel(view.channel_id, {
          type: 'agent.approval',
          approval: repo.serializeApproval(view),
        })
      }
    }
  }

  // --- Cancelación -------------------------------------------------------------

  cancelTurn(turnId: string, userId: string): { ok: true } {
    const row = repo.getAgentTurnRow(this.db, turnId)
    if (!row || !isChannelMember(this.db, row.channel_id, userId)) {
      throw new HttpError(404, 'Turno no encontrado.')
    }
    const turn = this.activeTurns.get(turnId)
    if (!turn || turn.finished) {
      throw new HttpError(409, 'El turno ya ha terminado.')
    }
    this.requestCancel(turn, userId)
    return { ok: true }
  }

  private cancelAgentTurnsInChannel(agentId: string, channelId: string, userId: string): void {
    for (const turn of [...this.activeTurns.values()]) {
      if (turn.agentId === agentId && turn.channelId === channelId && !turn.finished) {
        this.requestCancel(turn, userId)
      }
    }
  }

  private requestCancel(turn: ActiveTurn, userId: string): void {
    if (turn.finished || turn.aborted) return
    turn.aborted = true
    turn.cancelledBy = userId
    this.cancelPendingApprovals(turn)
    this.stopTyping(turn)
    const conn = this.connections.get(turn.agentId)
    if (conn && !conn.closed) conn.client.cancel(turn.sessionId)
    if (!conn || conn.closed) {
      this.finishTurn(turn, 'cancelled', 'cancelled')
      return
    }
    turn.cancelTimer = setTimeout(() => {
      if (!turn.finished)
        this.finishTurn(turn, 'cancelled', 'cancelled', undefined, { forced: true })
    }, this.cancelGraceMs)
    turn.cancelTimer.unref?.()
  }

  // --- Fin de turno y persistencia -----------------------------------------------

  private persistAgentMessage(
    turn: ActiveTurn,
    content: string,
  ): ReturnType<typeof serializeMessage> | null {
    return tx(this.db, () => {
      const channel = get<ChannelRow>(
        this.db,
        'SELECT * FROM channels WHERE id = ?',
        turn.channelId,
      )
      if (!channel) return null
      if (turn.parentId) {
        const parent = get<MessageRow>(
          this.db,
          'SELECT * FROM messages WHERE id = ?',
          turn.parentId,
        )
        if (!parent || parent.deleted_at) return null
      }
      const seq = channel.last_seq + 1
      run(this.db, 'UPDATE channels SET last_seq = ? WHERE id = ?', seq, channel.id)
      const messageId = randomUUID()
      const now = new Date().toISOString()
      run(
        this.db,
        `INSERT INTO messages (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        messageId,
        channel.id,
        turn.workspaceId,
        turn.agentId,
        turn.parentId,
        content,
        seq,
        now,
      )
      run(
        this.db,
        `UPDATE channel_members SET last_read_seq = ?
         WHERE channel_id = ? AND user_id = ? AND last_read_seq < ?`,
        seq,
        channel.id,
        turn.agentId,
        seq,
      )
      if (channel.channel_type === 'forum' && turn.parentId) {
        const topic = get<{ id: string }>(
          this.db,
          'SELECT id FROM forum_topics WHERE message_id = ?',
          turn.parentId,
        )
        if (topic) {
          run(
            this.db,
            `INSERT INTO forum_reply_meta (message_id, topic_id, quote_message_id, created_at)
             VALUES (?, ?, NULL, ?)`,
            messageId,
            topic.id,
            now,
          )
          run(this.db, 'UPDATE forum_topics SET last_activity_at = ? WHERE id = ?', now, topic.id)
        }
      }
      const row = get<MessageRow>(this.db, 'SELECT * FROM messages WHERE id = ?', messageId)
      return row ? serializeMessage(this.db, row, turn.agentId) : null
    })
  }

  private finishTurn(
    turn: ActiveTurn,
    status: 'completed' | 'cancelled' | 'failed',
    stopReason: string | null,
    error?: string,
    meta: { forced?: boolean } = {},
  ): void {
    if (turn.finished) return
    turn.finished = true
    if (turn.cancelTimer) clearTimeout(turn.cancelTimer)
    this.stopTyping(turn)
    this.cancelPendingApprovals(turn)
    this.activeTurns.delete(turn.id)
    if (this.activeTurnByAgent.get(turn.agentId) === turn.id)
      this.activeTurnByAgent.delete(turn.agentId)
    if (turn.connection.currentTurnId === turn.id) turn.connection.currentTurnId = null

    const cleanText = turn.text.trim()
    let content = ''
    if (cleanText) {
      if (status === 'cancelled') content = `${cleanText}\n\n_(Turno detenido antes de terminar.)_`
      else if (status === 'failed')
        content = `${cleanText}\n\n_(El turno falló antes de terminar.)_`
      else content = cleanText
    }
    if (content.length > MESSAGE_MAX_LENGTH) content = content.slice(0, MESSAGE_MAX_LENGTH)

    let replyMessageId: string | null = null
    let message: ReturnType<typeof serializeMessage> | null = null
    if (content) {
      try {
        message = this.persistAgentMessage(turn, content)
        replyMessageId = message?.id ?? null
      } catch (persistError) {
        this.log.error(`No se pudo guardar la respuesta del agente: ${errorMessage(persistError)}`)
      }
    }

    try {
      repo.finishAgentTurnRecord(this.db, turn.id, {
        status,
        stopReason: status === 'failed' ? null : stopReason,
        error: error ?? null,
        replyMessageId,
      })
    } catch {
      // El turno pudo desaparecer si se eliminó el canal mientras tanto.
    }

    this.hub.emitToChannel(turn.channelId, {
      type: 'agent.turn.finished',
      turnId: turn.id,
      agentId: turn.agentId,
      channelId: turn.channelId,
      parentId: turn.parentId,
      status,
      ...(error ? { error } : {}),
    })
    if (message) {
      this.hub.emitToChannel(turn.channelId, { type: 'message.created', message })
    }

    if (status === 'completed') {
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'turn.completed',
        summary: `Turno completado (${stopReason ?? 'end_turn'})`,
        data: {
          stopReason,
          replyMessageId,
          characters: turn.text.length,
          tool: turn.tool?.title ?? null,
        },
      })
    } else if (status === 'cancelled') {
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'turn.cancelled',
        summary: `Turno cancelado${turn.cancelledBy ? ' por una persona' : ''}`,
        data: {
          partial: Boolean(cleanText),
          replyMessageId,
          cancelledBy: turn.cancelledBy,
          forced: meta.forced ?? false,
          graceMs: this.cancelGraceMs,
        },
      })
    } else {
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'turn.failed',
        summary: `Turno fallido: ${error ?? 'error desconocido'}`,
        data: { error: error ?? null, partial: Boolean(cleanText), replyMessageId },
      })
    }
  }
}

export function registerAcpRoute(app: FastifyInstance, manager: AgentManager): void {
  app.get('/acp', { websocket: true }, (socket, request) => {
    manager.handleSocket(socket, request)
  })
}

// Evita que el import de AGENT_CAPABILITIES_NOTE quede sin usar si cambia el contexto.
void AGENT_CAPABILITIES_NOTE
