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
  AGENT_DEFAULT_LIMITS,
  type AgentApproval,
  type AgentApprovalOption,
  type AgentApprovalPolicy,
  type AgentApprovalRule,
  type AgentCredentialsResponse,
  type AgentLimitAlert,
  type AgentLimits,
  type AgentSummary,
  type AgentsOverviewResponse,
  type AgentToolPreview,
  type AgentTurnState,
  type AgentTurnTool,
  MESSAGE_MAX_LENGTH,
  NEXO_VERSION,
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
import { channelPromptLabel, type PromptFinding } from './context.js'
import * as repo from './repository.js'
import { findCrossAgentMentions } from './security.js'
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
  /** Reloj inyectable para pruebas de ventanas de límites. */
  now?: () => Date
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
  /** En modo de prueba la aprobación humana se atiende, pero al agente se le rechaza la herramienta. */
  simulate?: boolean
  rejectResponse?: RequestPermissionResponse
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
  testMode: boolean
  turnTimeoutSeconds: number
  previews: AgentToolPreview[]
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; costUsd: number }
  timeoutTimer?: ReturnType<typeof setTimeout>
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
  testMode?: boolean
  limits?: Partial<AgentLimits>
  approvalRules?: AgentApprovalRule[]
}

export interface UpdateAgentInput {
  name?: string
  title?: string
  description?: string
  channelIds?: string[]
  testMode?: boolean
  limits?: Partial<AgentLimits>
  approvalRules?: AgentApprovalRule[]
}

const AGENT_CAPABILITIES_NOTE = 'No tienes acceso a otros canales.'
const READ_ONLY_TOOL_KINDS = new Set(['read', 'search', 'think'])
const APPROVAL_POLICIES = new Set<AgentApprovalPolicy>(['always', 'never', 'outside_test'])

function isReadOnlyKind(kind: string | null | undefined): boolean {
  return Boolean(kind && READ_ONLY_TOOL_KINDS.has(kind.trim().toLowerCase()))
}

function finiteNonNegative(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return null
}

function formatSeconds(value: number): string {
  return String(Number(value.toFixed(2)))
}

function describeLimitAlert(alert: AgentLimitAlert): string {
  switch (alert.kind) {
    case 'turns_hour':
      return `${alert.limit} ${alert.limit === 1 ? 'turno' : 'turnos'} por hora`
    case 'turns_day':
      return `${alert.limit} ${alert.limit === 1 ? 'turno' : 'turnos'} al día`
    case 'tokens_day':
      return `${alert.limit.toLocaleString('es-ES')} tokens al día`
    case 'cost_day':
      return `${alert.limit} USD al día`
  }
}

function findingSourceLabel(source: PromptFinding['source']): string {
  switch (source) {
    case 'message':
      return 'mensaje actual'
    case 'history':
      return 'historial'
    case 'author':
      return 'nombre de autor'
    case 'file':
      return 'nombre de archivo'
    case 'channel':
      return 'nombre de canal'
    case 'topic':
      return 'título de tema'
    case 'workspace':
      return 'nombre de espacio'
    case 'agent':
      return 'nombre de agente'
  }
}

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
  private readonly now: () => Date
  private readonly log: AgentManagerLogger
  private readonly limitNotices = new Map<string, string>()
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
    this.now = options.now ?? (() => new Date())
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
      now: this.now(),
    })
  }

  private validateLimits(candidate: AgentLimits): AgentLimits {
    const values = [
      candidate.maxTurnsPerHour,
      candidate.maxTurnsPerDay,
      candidate.maxTokensPerDay,
      candidate.maxCostPerDayUsd,
      candidate.turnTimeoutSeconds,
    ]
    if (values.some((value) => !Number.isFinite(value) || value <= 0)) {
      throw new HttpError(400, 'Los límites del agente deben ser mayores que cero.')
    }
    return {
      maxTurnsPerHour: Math.max(1, Math.floor(candidate.maxTurnsPerHour)),
      maxTurnsPerDay: Math.max(1, Math.floor(candidate.maxTurnsPerDay)),
      maxTokensPerDay: Math.max(1, Math.floor(candidate.maxTokensPerDay)),
      maxCostPerDayUsd: candidate.maxCostPerDayUsd,
      turnTimeoutSeconds: candidate.turnTimeoutSeconds,
    }
  }

  private resolveApprovalRules(
    workspaceId: string,
    rules: AgentApprovalRule[],
  ): AgentApprovalRule[] {
    const byKey = new Map<string, AgentApprovalRule>()
    for (const rule of rules) {
      const channelId = rule.channelId?.trim() ? rule.channelId.trim() : null
      if (channelId) {
        const channel = getChannelById(this.db, channelId)
        if (!channel || channel.workspace_id !== workspaceId) {
          throw new HttpError(400, 'La regla de aprobación apunta a un canal que no existe.')
        }
        if (channel.kind === 'dm') {
          throw new HttpError(
            400,
            'Las reglas de aprobación se aplican a canales, no a mensajes directos.',
          )
        }
      }
      const toolKind = (rule.toolKind.trim().toLowerCase() || '*').slice(0, 40)
      if (!/^(\*|[a-z][a-z0-9_]*)$/.test(toolKind)) {
        throw new HttpError(400, 'Herramienta no válida en la regla de aprobación.')
      }
      if (!APPROVAL_POLICIES.has(rule.policy)) {
        throw new HttpError(400, 'Política de aprobación no válida.')
      }
      const normalized: AgentApprovalRule = { channelId, toolKind, policy: rule.policy }
      byKey.set(`${channelId ?? ''}|${toolKind}`, normalized)
    }
    return [...byKey.values()]
  }

  listAgents(workspaceId: string): AgentSummary[] {
    return repo.listAgentRows(this.db, workspaceId).map((row) => this.summarizeAgent(row))
  }

  isAgentOnline(agentId: string): boolean {
    const connection = this.connections.get(agentId)
    return Boolean(connection?.ready && !connection.closed)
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
    const limits = this.validateLimits({
      ...AGENT_DEFAULT_LIMITS,
      ...(input.limits ?? {}),
    })
    const approvalRules = input.approvalRules
      ? this.resolveApprovalRules(workspaceId, input.approvalRules)
      : []
    const { agentId, token } = repo.createAgentRecords(this.db, {
      workspaceId,
      actorId: actor.id,
      name: input.name,
      title: input.title ?? '',
      description: input.description ?? '',
      adapterName: input.adapterName ?? null,
      adapterVersion: input.adapterVersion ?? null,
      channelIds,
      testMode: input.testMode ?? false,
      limits,
      approvalRules,
    })
    repo.logAgentAudit(this.db, {
      workspaceId,
      agentId,
      type: 'agent.created',
      summary: `Agente creado: ${input.name}${input.testMode ? ' (modo de prueba)' : ''}`,
      data: {
        by: actor.name,
        channelIds,
        adapterName: input.adapterName ?? null,
        testMode: input.testMode ?? false,
        limits,
        approvalRules: approvalRules.length,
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
    const limits = input.limits
      ? this.validateLimits({ ...repo.agentLimitsFromRow(row), ...input.limits })
      : undefined
    const approvalRules = input.approvalRules
      ? this.resolveApprovalRules(workspaceId, input.approvalRules)
      : undefined
    repo.updateAgentRecords(this.db, agentId, {
      workspaceId,
      name,
      title: input.title,
      description: input.description,
      testMode: input.testMode,
      limits,
      approvalRules,
      addChannelIds: added,
      removeChannelIds: removed,
    })
    for (const channelId of removed) this.cancelAgentTurnsInChannel(agentId, channelId, actor.id)
    if (input.limits || input.testMode !== undefined) {
      for (const key of [...this.limitNotices.keys()]) {
        if (key.startsWith(`${agentId}:`)) this.limitNotices.delete(key)
      }
    }
    const updated = repo.getAgentRow(this.db, workspaceId, agentId)
    if (!updated) throw new HttpError(404, 'Agente no encontrado.')
    const previousTestMode = row.test_mode === 1
    const nextTestMode = updated.test_mode === 1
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
      summary:
        previousTestMode !== nextTestMode
          ? `Agente actualizado: ${updated.name} (modo de prueba ${nextTestMode ? 'activado' : 'desactivado'})`
          : `Agente actualizado: ${updated.name}`,
      data: {
        by: actor.name,
        addedChannelIds: added,
        removedChannelIds: removed,
        previousTestMode,
        testMode: nextTestMode,
        limits: repo.agentLimitsFromRow(updated),
        ...(approvalRules ? { approvalRules } : {}),
      },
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
      const info = await conn.client.initialize({ name: 'Nexo', version: NEXO_VERSION })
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
      // En un DM 1:1 el agente responde siempre; en un grupo solo si lo mencionan.
      const isDirectDm = input.channel.kind === 'dm' && input.channel.dm_group !== 1
      if (!isDirectDm && !messageMentionsUser(input.message.content, agent.name)) continue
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

    const limits = repo.agentLimitsFromRow(agent)
    const usage = repo.getAgentUsage(this.db, request.agentId, this.now())
    const limitStatus = repo.computeLimitStatus(limits, usage)
    const blocking = limitStatus.alerts.find((alert) => alert.level === 'reached')
    if (blocking) {
      this.blockTurnForLimit(agent, request, blocking)
      return
    }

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

    const testMode = agent.test_mode === 1
    const prompt = repo.buildTurnPrompt(this.db, {
      workspace,
      channel,
      agentId: request.agentId,
      agentName: agent.name,
      trigger,
      testMode,
    })

    const turnId = randomUUID()
    const createdAt = this.now().toISOString()
    repo.createAgentTurnRecord(this.db, {
      id: turnId,
      workspaceId: request.workspaceId,
      channelId: request.channelId,
      agentId: request.agentId,
      triggerMessageId: request.triggerMessageId,
      parentId: request.parentId,
      createdAt,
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
      testMode,
      turnTimeoutSeconds: limits.turnTimeoutSeconds,
      previews: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
    }
    this.activeTurns.set(turnId, turn)
    this.activeTurnByAgent.set(turn.agentId, turnId)
    conn.currentTurnId = turnId
    this.emitTurnSnapshot(turn)
    this.startTyping(turn)
    if (limits.turnTimeoutSeconds > 0) {
      turn.timeoutTimer = setTimeout(
        () => this.handleTurnTimeout(turn),
        Math.max(10, limits.turnTimeoutSeconds * 1000),
      )
      turn.timeoutTimer.unref?.()
    }
    repo.logAgentAudit(this.db, {
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      turnId: turn.id,
      type: 'turn.started',
      summary: `Turno iniciado en ${channelPromptLabel(this.db, channel, turn.agentId)}${testMode ? ' (modo de prueba)' : ''}`,
      data: {
        triggerMessageId: request.triggerMessageId,
        parentId: turn.parentId,
        testMode,
        turnTimeoutSeconds: limits.turnTimeoutSeconds,
      },
    })
    for (const finding of prompt.findings.slice(0, 12)) {
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'security.injection_detected',
        summary: `Intento de inyección bloqueado en ${findingSourceLabel(finding.source)}: ${finding.label}`,
        data: {
          source: finding.source,
          messageId: finding.messageId ?? null,
          category: finding.category,
          label: finding.label,
          match: finding.match,
          neutralized: true,
        },
      })
    }

    try {
      const response = await conn.client.prompt(turn.sessionId, prompt.text)
      if (turn.finished) return
      this.applyTurnUsage(turn, response as unknown as Record<string, unknown>)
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

  // --- Límites de uso ---------------------------------------------------------

  private limitNoticeKey(alert: AgentLimitAlert): string {
    return alert.resetsAt ?? 'window'
  }

  private formatLimitNotice(alert: AgentLimitAlert, duringTurn: boolean): string {
    const reset = alert.resetsAt
      ? ` (se reinicia el ${new Date(alert.resetsAt).toLocaleString('es-ES', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })})`
      : ''
    const description = describeLimitAlert(alert)
    if (duringTurn) {
      return `He alcanzado el límite de ${description} durante este turno y lo he detenido. No responderé a más mensajes hasta que se reinicie la ventana${reset}.`
    }
    return `He alcanzado el límite de ${description}. No responderé a más mensajes hasta que se reinicie la ventana${reset}.`
  }

  private blockTurnForLimit(
    agent: repo.AgentRow,
    request: TurnRequest,
    alert: AgentLimitAlert,
  ): void {
    const key = `${agent.user_id}:${alert.kind}`
    const windowKey = this.limitNoticeKey(alert)
    if (this.limitNotices.get(key) === windowKey) return
    this.limitNotices.set(key, windowKey)
    const content = this.formatLimitNotice(alert, false)
    let message: ReturnType<typeof serializeMessage> | null = null
    try {
      message = this.persistAgentMessageFor({
        workspaceId: request.workspaceId,
        channelId: request.channelId,
        agentId: agent.user_id,
        parentId: request.parentId,
        content,
      })
    } catch (persistError) {
      this.log.error(`No se pudo guardar el aviso de límite: ${errorMessage(persistError)}`)
    }
    repo.logAgentAudit(this.db, {
      workspaceId: request.workspaceId,
      channelId: request.channelId,
      agentId: agent.user_id,
      type: 'limit.reached',
      summary: `Límite alcanzado: ${describeLimitAlert(alert)}`,
      data: {
        ...alert,
        blocked: true,
        turnId: null,
        noticeMessageId: message?.id ?? null,
      },
    })
    if (message) {
      this.hub.emitToChannel(request.channelId, { type: 'message.created', message })
      this.hub.emitToWorkspace(request.workspaceId, { type: 'agents.refresh' })
    }
  }

  private applyTurnUsage(turn: ActiveTurn, raw: Record<string, unknown>): void {
    if (turn.finished) return
    const nested =
      raw.usage && typeof raw.usage === 'object' ? (raw.usage as Record<string, unknown>) : null
    const source = nested ?? raw
    const pick = (...keys: string[]): number | null => {
      for (const key of keys) {
        const value = finiteNonNegative(source[key])
        if (value !== null) return value
      }
      for (const key of keys) {
        const value = finiteNonNegative(raw[key])
        if (value !== null) return value
      }
      return null
    }
    const input = pick('inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens')
    const output = pick('outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens')
    const total =
      pick('totalTokens', 'total_tokens', 'tokens') ??
      (input !== null || output !== null ? (input ?? 0) + (output ?? 0) : null)
    const cost = pick('costUsd', 'estimatedCostUsd', 'cost_usd', 'totalCostUsd', 'cost')
    if (input === null && output === null && total === null && cost === null) return
    turn.usage = {
      inputTokens: Math.max(turn.usage.inputTokens, Math.round(input ?? 0)),
      outputTokens: Math.max(turn.usage.outputTokens, Math.round(output ?? 0)),
      totalTokens: Math.max(turn.usage.totalTokens, Math.round(total ?? 0)),
      costUsd: Math.max(turn.usage.costUsd, cost ?? 0),
    }
    try {
      repo.updateAgentTurnUsage(this.db, turn.id, turn.usage)
    } catch {
      return
    }
    const agent = repo.getAgentRowById(this.db, turn.agentId)
    if (!agent) return
    const limits = repo.agentLimitsFromRow(agent)
    const usage = repo.getAgentUsage(this.db, turn.agentId, this.now())
    const status = repo.computeLimitStatus(limits, usage)
    const alert = status.alerts.find(
      (candidate) =>
        candidate.level === 'reached' &&
        (candidate.kind === 'tokens_day' || candidate.kind === 'cost_day'),
    )
    if (!alert) return
    turn.aborted = true
    const conn = this.connections.get(turn.agentId)
    if (conn && !conn.closed) conn.client.cancel(turn.sessionId)
    this.limitNotices.set(`${turn.agentId}:${alert.kind}`, this.limitNoticeKey(alert))
    this.finishTurn(turn, 'failed', null, this.formatLimitNotice(alert, true), {
      limitAlert: alert,
    })
  }

  private handleTurnTimeout(turn: ActiveTurn): void {
    if (turn.finished) return
    turn.aborted = true
    const conn = this.connections.get(turn.agentId)
    if (conn && !conn.closed) conn.client.cancel(turn.sessionId)
    const error = `Tiempo agotado: el turno superó el límite de ${formatSeconds(turn.turnTimeoutSeconds)} s y se detuvo.`
    this.finishTurn(turn, 'failed', null, error, { timedOut: true })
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
      testMode: turn.testMode,
      previews: turn.previews.map((preview) => ({ ...preview })),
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
    const rawUpdate = update as unknown as Record<string, unknown>
    const updateType = rawUpdate.sessionUpdate
    if (updateType === 'usage' || updateType === 'usage_update' || updateType === 'token_usage') {
      this.applyTurnUsage(turn, rawUpdate)
      return
    }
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

  private addTestPreview(turn: ActiveTurn, preview: AgentToolPreview): void {
    if (
      turn.previews.some(
        (existing) =>
          existing.toolCallId === preview.toolCallId && existing.title === preview.title,
      )
    ) {
      return
    }
    turn.previews.push(preview)
    repo.logAgentAudit(this.db, {
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      turnId: turn.id,
      type: 'test.simulated',
      summary: `Acción simulada en modo de prueba: ${preview.title}`,
      data: {
        toolCallId: preview.toolCallId,
        title: preview.title,
        kind: preview.kind,
        policy: preview.policy,
        input: preview.input ?? null,
        executed: false,
      },
    })
  }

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
      typeof toolCall.kind === 'string' && toolCall.kind.trim()
        ? toolCall.kind.trim().slice(0, 40)
        : (turn.tool?.kind ?? null)
    const input = toolCall.rawInput ?? null
    const normalizedKind = repo.normalizeToolKind(kind ?? turn.tool?.kind)
    const readOnly = isReadOnlyKind(normalizedKind)
    const policy = repo.resolveApprovalPolicy(
      this.db,
      turn.agentId,
      turn.channelId,
      kind ?? turn.tool?.kind,
    )
    const allowOption = options.find((option) => option.kind.startsWith('allow'))
    const rejectOption =
      options.find((option) => option.kind.startsWith('reject_once')) ??
      options.find((option) => option.kind.startsWith('reject'))
    const rejectResponse: RequestPermissionResponse = rejectOption
      ? { outcome: { outcome: 'selected', optionId: rejectOption.optionId } }
      : cancelled

    // Modo de prueba + herramienta con efecto + política no obligatoria:
    // se simula en el servidor y se rechaza al agente sin ejecutar nada.
    if (turn.testMode && !readOnly && policy !== 'always') {
      this.addTestPreview(turn, {
        toolCallId,
        title,
        kind: normalizedKind,
        input,
        policy,
      })
      turn.tool = { toolCallId, title, kind: normalizedKind, status: 'simulated' }
      this.emitTurnSnapshot(turn)
      return rejectResponse
    }

    // Política 'never' (cualquier modo) o 'outside_test' dentro del modo de prueba
    // para herramientas de solo lectura: se concede sin molestar a una persona.
    if (policy === 'never' || (turn.testMode && policy === 'outside_test')) {
      if (!allowOption) return cancelled
      const allowResponse: RequestPermissionResponse = {
        outcome: { outcome: 'selected', optionId: allowOption.optionId },
      }
      if (turn.tool && turn.tool.toolCallId === toolCallId) {
        turn.tool = { ...turn.tool, title, kind: normalizedKind, status: 'in_progress' }
      } else {
        turn.tool = { toolCallId, title, kind: normalizedKind, status: 'in_progress' }
      }
      this.emitTurnSnapshot(turn)
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'approval.auto_allowed',
        summary: `Permiso concedido automáticamente por política: ${title}`,
        data: {
          toolCallId,
          kind: normalizedKind,
          policy,
          testMode: turn.testMode,
          optionKind: allowOption.kind,
        },
      })
      return allowResponse
    }

    const simulated = turn.testMode && policy === 'always' && !readOnly
    if (simulated) {
      this.addTestPreview(turn, {
        toolCallId,
        title,
        kind: normalizedKind,
        input,
        policy,
      })
    }

    const approvalId = randomUUID()
    const view = repo.createApprovalRecord(this.db, {
      id: approvalId,
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      turnId: turn.id,
      toolCallId,
      title,
      kind: normalizedKind,
      input,
      options,
      simulated,
    })
    const approval = repo.serializeApproval(view)
    turn.status = 'waiting_approval'
    if (turn.tool && turn.tool.toolCallId === toolCallId) {
      turn.tool = { ...turn.tool, title, kind: normalizedKind, status: 'pending' }
    } else {
      turn.tool = { toolCallId, title, kind: normalizedKind, status: 'pending' }
    }
    this.emitTurnSnapshot(turn)
    this.hub.emitToChannel(turn.channelId, { type: 'agent.approval', approval })
    repo.logAgentAudit(this.db, {
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      turnId: turn.id,
      type: 'approval.requested',
      summary: `Permiso solicitado${simulated ? ' (modo de prueba, no se ejecutará)' : ''}: ${title}`,
      data: {
        approvalId,
        toolCallId,
        kind: normalizedKind,
        options: options.map((option) => option.kind),
        policy,
        simulated,
      },
    })

    return new Promise<RequestPermissionResponse>((resolve) => {
      turn.pendingApprovals.set(approvalId, {
        resolve,
        toolCallId,
        options,
        ...(simulated ? { simulate: true, rejectResponse } : {}),
      })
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

    const pending = activeTurn.pendingApprovals.get(approvalId)
    const updatedView = repo.resolveApprovalRecord(this.db, approvalId, decision, optionId, userId)
    if (!updatedView) throw new HttpError(500, 'No se pudo resolver la aprobación.')
    const updated = repo.serializeApproval(updatedView)

    activeTurn.pendingApprovals.delete(approvalId)
    if (pending?.simulate) {
      pending.resolve(pending.rejectResponse ?? { outcome: { outcome: 'cancelled' } })
    } else {
      pending?.resolve({ outcome: { outcome: 'selected', optionId } })
    }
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
          ? `Aprobación concedida${updated.simulated ? ' en modo de prueba (sin ejecutar)' : ''}: ${updated.title} (${option.name})`
          : `Aprobación rechazada: ${updated.title} (${option.name})`,
      data: {
        approvalId,
        decision,
        optionId,
        optionName: option.name,
        optionKind: option.kind,
        decidedBy: updated.decidedByName,
        simulated: Boolean(pending?.simulate),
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

  private persistAgentMessageFor(input: {
    workspaceId: string
    channelId: string
    agentId: string
    parentId: string | null
    content: string
  }): ReturnType<typeof serializeMessage> | null {
    return tx(this.db, () => {
      const channel = get<ChannelRow>(
        this.db,
        'SELECT * FROM channels WHERE id = ?',
        input.channelId,
      )
      if (!channel) return null
      if (input.parentId) {
        const parent = get<MessageRow>(
          this.db,
          'SELECT * FROM messages WHERE id = ?',
          input.parentId,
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
        input.workspaceId,
        input.agentId,
        input.parentId,
        input.content,
        seq,
        now,
      )
      run(
        this.db,
        `UPDATE channel_members SET last_read_seq = ?
         WHERE channel_id = ? AND user_id = ? AND last_read_seq < ?`,
        seq,
        channel.id,
        input.agentId,
        seq,
      )
      if (channel.channel_type === 'forum' && input.parentId) {
        const topic = get<{ id: string }>(
          this.db,
          'SELECT id FROM forum_topics WHERE message_id = ?',
          input.parentId,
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
      return row ? serializeMessage(this.db, row, input.agentId) : null
    })
  }

  private persistAgentMessage(
    turn: ActiveTurn,
    content: string,
  ): ReturnType<typeof serializeMessage> | null {
    return this.persistAgentMessageFor({
      workspaceId: turn.workspaceId,
      channelId: turn.channelId,
      agentId: turn.agentId,
      parentId: turn.parentId,
      content,
    })
  }

  private finishTurn(
    turn: ActiveTurn,
    status: 'completed' | 'cancelled' | 'failed',
    stopReason: string | null,
    error?: string,
    meta: { forced?: boolean; timedOut?: boolean; limitAlert?: AgentLimitAlert } = {},
  ): void {
    if (turn.finished) return
    turn.finished = true
    if (turn.cancelTimer) clearTimeout(turn.cancelTimer)
    if (turn.timeoutTimer) clearTimeout(turn.timeoutTimer)
    this.stopTyping(turn)
    this.cancelPendingApprovals(turn)
    this.activeTurns.delete(turn.id)
    if (this.activeTurnByAgent.get(turn.agentId) === turn.id)
      this.activeTurnByAgent.delete(turn.agentId)
    if (turn.connection.currentTurnId === turn.id) turn.connection.currentTurnId = null

    const cleanText = turn.text.trim()
    const blocks: string[] = []
    if (cleanText) blocks.push(cleanText)
    const limitText = meta.limitAlert ? this.formatLimitNotice(meta.limitAlert, true) : null
    const timeoutText = meta.timedOut
      ? `Tiempo agotado: el turno superó el límite de ${formatSeconds(turn.turnTimeoutSeconds)} s y se detuvo.`
      : null
    if (status === 'failed' && limitText) {
      blocks.push(cleanText ? `_(${limitText})_` : `_${limitText}_`)
    } else if (status === 'failed' && timeoutText) {
      blocks.push(cleanText ? `_(${timeoutText})_` : `_${timeoutText}_`)
    } else if (cleanText) {
      if (status === 'cancelled') blocks.push('_(Turno detenido antes de terminar.)_')
      else if (status === 'failed') blocks.push('_(El turno falló antes de terminar.)_')
    }
    if (turn.previews.length > 0) {
      const previewLines = turn.previews.map(
        (preview) =>
          `_Modo de prueba: habría hecho «${preview.title}» (${preview.kind ?? 'other'}). No se ejecutó._`,
      )
      blocks.push(previewLines.join('\n'))
    }
    let content = blocks.join('\n\n')
    if (content.length > MESSAGE_MAX_LENGTH) content = content.slice(0, MESSAGE_MAX_LENGTH)

    const otherAgents = all<{ id: string; name: string }>(
      this.db,
      `SELECT a.user_id AS id, u.name AS name FROM agents a
       JOIN users u ON u.id = a.user_id
       WHERE a.workspace_id = ? AND a.user_id != ?`,
      turn.workspaceId,
      turn.agentId,
    )
    const crossTargets = content ? findCrossAgentMentions(content, otherAgents) : []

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

    if (status === 'failed' && meta.limitAlert) {
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'limit.reached',
        summary: `Límite alcanzado durante el turno: ${describeLimitAlert(meta.limitAlert)}`,
        data: {
          ...meta.limitAlert,
          turnId: turn.id,
          replyMessageId,
          partial: Boolean(cleanText),
          stoppedTurn: true,
        },
      })
    } else if (status === 'failed' && meta.timedOut) {
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'turn.timeout',
        summary: `Turno agotado tras ${formatSeconds(turn.turnTimeoutSeconds)} s`,
        data: {
          timeoutSeconds: turn.turnTimeoutSeconds,
          replyMessageId,
          partial: Boolean(cleanText),
        },
      })
    } else if (status === 'completed') {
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
          testMode: turn.testMode,
          simulatedActions: turn.previews.length,
          usage: turn.usage,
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
          testMode: turn.testMode,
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
        data: {
          error: error ?? null,
          partial: Boolean(cleanText),
          replyMessageId,
          testMode: turn.testMode,
        },
      })
    }

    if (crossTargets.length > 0) {
      repo.logAgentAudit(this.db, {
        workspaceId: turn.workspaceId,
        channelId: turn.channelId,
        agentId: turn.agentId,
        turnId: turn.id,
        type: 'security.cross_agent_blocked',
        summary: `Mención cruzada entre agentes bloqueada: ${turn.agentName} intentó activar a ${crossTargets.map((target) => target.name).join(', ')}`,
        data: {
          targets: crossTargets,
          replyMessageId,
          activated: false,
          testMode: turn.testMode,
        },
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
