import { AcpError, type AcpPeer } from './peer.js'
import {
  ACP_PROTOCOL_VERSION,
  AGENT_METHODS,
  type AgentCapabilities,
  type AuthMethod,
  CLIENT_METHODS,
  type ClientCapabilities,
  type ContentBlock,
  type Implementation,
  type InitializeRequest,
  type InitializeResponse,
  isTextContentBlock,
  type NewSessionRequest,
  type PermissionOption,
  type PromptRequest,
  type PromptResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  RPC_ERRORS,
  type SessionNotification,
  type SessionUpdate,
  type StopReason,
  type ToolCallUpdate,
} from './types.js'

export interface AgentTurnContext {
  sessionId: string
  /** Se aborta cuando el cliente envía session/cancel. */
  signal: AbortSignal
  /** Indica si el turno ya fue cancelado por el cliente. */
  readonly cancelled: boolean
  /** Envía una notificación session/update al cliente. */
  sessionUpdate(update: SessionUpdate): void
  /** Pide permiso al cliente para una acción sensible. */
  requestPermission(params: {
    toolCall: ToolCallUpdate
    options: PermissionOption[]
  }): Promise<RequestPermissionResponse>
}

export interface AcpAgentOptions {
  agentInfo: Implementation
  capabilities?: AgentCapabilities
  authMethods?: AuthMethod[]
  /** Devuelve el id de sesión nuevo. Por defecto genera uno aleatorio. */
  onNewSession?: (params: NewSessionRequest) => Promise<string> | string
  /** Ejecuta un turno y devuelve el motivo de parada. */
  onPrompt: (context: AgentTurnContext, prompt: ContentBlock[]) => Promise<StopReason | void>
}

export interface AgentSession {
  sessionId: string
  cwd: string
}

interface ActiveTurn {
  controller: AbortController
  cancelled: boolean
  done: Promise<unknown>
}

function promptText(blocks: ContentBlock[]): string {
  return blocks
    .filter(isTextContentBlock)
    .map((block) => block.text)
    .join('\n')
}

/**
 * Lado agente de ACP. Lo usan el agente de demostración y cualquier adaptador
 * propio que hable el protocolo.
 */
export class AcpAgent {
  readonly peer: AcpPeer
  readonly options: AcpAgentOptions
  readonly sessions = new Map<string, AgentSession>()
  readonly clientCapabilities: ClientCapabilities = {}
  private readonly active = new Map<string, ActiveTurn>()
  private readonly queues = new Map<string, Promise<unknown>>()
  private sessionCounter = 0

  constructor(peer: AcpPeer, options: AcpAgentOptions) {
    this.peer = peer
    this.options = options
    peer.onRequest((method, params) => this.handleRequest(method, params))
    peer.onNotification((method, params) => this.handleNotification(method, params))
  }

  /** Texto plano de un prompt ACP (bloques de texto unidos). */
  static textOf(prompt: ContentBlock[]): string {
    return promptText(prompt)
  }

  private async handleRequest(method: string, rawParams: unknown): Promise<unknown> {
    const params = (rawParams ?? {}) as Record<string, unknown>
    switch (method) {
      case AGENT_METHODS.initialize: {
        const request = params as unknown as InitializeRequest
        if (request.clientCapabilities) {
          Object.assign(this.clientCapabilities, request.clientCapabilities)
        }
        const response: InitializeResponse = {
          protocolVersion: ACP_PROTOCOL_VERSION,
          agentCapabilities: {
            loadSession: false,
            promptCapabilities: { image: false, audio: false, embeddedContext: false },
            ...this.options.capabilities,
          },
          agentInfo: this.options.agentInfo,
          authMethods: this.options.authMethods ?? [],
        }
        return response
      }
      case AGENT_METHODS.authenticate:
        return {}
      case AGENT_METHODS.sessionNew: {
        const request = params as unknown as NewSessionRequest
        let sessionId = await this.options.onNewSession?.(request)
        if (!sessionId) {
          this.sessionCounter += 1
          sessionId = `sess_${Date.now().toString(36)}_${this.sessionCounter}`
        }
        this.sessions.set(sessionId, { sessionId, cwd: request.cwd ?? process.cwd() })
        return { sessionId }
      }
      case AGENT_METHODS.sessionPrompt: {
        const request = params as unknown as PromptRequest
        if (!request.sessionId || !Array.isArray(request.prompt)) {
          throw new AcpError(
            RPC_ERRORS.invalidParams,
            'session/prompt necesita sessionId y prompt.',
          )
        }
        return this.enqueuePrompt(request)
      }
      default:
        throw new AcpError(RPC_ERRORS.methodNotFound, `Método de agente no soportado: ${method}`)
    }
  }

  private handleNotification(method: string, rawParams: unknown): void {
    if (method !== AGENT_METHODS.sessionCancel) return
    const params = (rawParams ?? {}) as { sessionId?: unknown }
    if (typeof params.sessionId !== 'string') return
    const turn = this.active.get(params.sessionId)
    if (!turn) return
    turn.cancelled = true
    turn.controller.abort()
  }

  private enqueuePrompt(request: PromptRequest): Promise<PromptResponse> {
    const sessionId = request.sessionId
    const previous = this.queues.get(sessionId) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(() => this.runPrompt(request))
    this.queues.set(
      sessionId,
      run.catch(() => undefined),
    )
    return run
  }

  private async runPrompt(request: PromptRequest): Promise<PromptResponse> {
    const sessionId = request.sessionId
    const controller = new AbortController()
    const turn: ActiveTurn = {
      controller,
      cancelled: false,
      done: Promise.resolve(),
    }
    this.active.set(sessionId, turn)

    const context: AgentTurnContext = {
      sessionId,
      signal: controller.signal,
      get cancelled() {
        return turn.cancelled
      },
      sessionUpdate: (update) => {
        const notification: SessionNotification = { sessionId, update }
        this.peer.notify(CLIENT_METHODS.sessionUpdate, notification)
      },
      requestPermission: (permission) => {
        const payload: RequestPermissionRequest = { sessionId, ...permission }
        return this.peer.request<RequestPermissionResponse>(
          CLIENT_METHODS.requestPermission,
          payload,
        )
      },
    }

    try {
      const stopReason = await this.options.onPrompt(context, request.prompt)
      const finalReason: StopReason = turn.cancelled ? 'cancelled' : (stopReason ?? 'end_turn')
      return { stopReason: finalReason }
    } catch (error) {
      if (turn.cancelled) return { stopReason: 'cancelled' }
      if (error instanceof AcpError) throw error
      const message = error instanceof Error ? error.message : 'Error interno del agente.'
      throw new AcpError(RPC_ERRORS.internalError, message)
    } finally {
      if (this.active.get(sessionId) === turn) this.active.delete(sessionId)
    }
  }
}
