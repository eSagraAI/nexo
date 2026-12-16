import { AcpError, type AcpPeer } from './peer.js'
import {
  ACP_PROTOCOL_VERSION,
  AGENT_METHODS,
  type AuthenticateRequest,
  CLIENT_METHODS,
  type ClientCapabilities,
  type ContentBlock,
  type Implementation,
  type InitializeRequest,
  type InitializeResponse,
  type NewSessionRequest,
  type NewSessionResponse,
  type PromptResponse,
  type ReadTextFileRequest,
  type ReadTextFileResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  RPC_ERRORS,
  type SessionNotification,
  type WriteTextFileRequest,
} from './types.js'

export interface AcpClientHandlers {
  onSessionUpdate?: (notification: SessionNotification) => void
  /** Decide una petición de permiso del agente. Si no se define, se cancela. */
  onPermissionRequest?: (
    request: RequestPermissionRequest,
  ) => Promise<RequestPermissionResponse> | RequestPermissionResponse
  onReadTextFile?: (
    request: ReadTextFileRequest,
  ) => Promise<ReadTextFileResponse> | ReadTextFileResponse
  onWriteTextFile?: (
    request: WriteTextFileRequest,
  ) => Promise<Record<string, never>> | Record<string, never>
}

export const DEFAULT_CLIENT_CAPABILITIES: ClientCapabilities = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
}

/**
 * Lado cliente de ACP. Nexo lo usa en el servidor para hablar con el agente
 * que llega por el puente WebSocket.
 */
export class AcpClient {
  readonly peer: AcpPeer
  private handlers: AcpClientHandlers

  constructor(peer: AcpPeer, handlers: AcpClientHandlers = {}) {
    this.peer = peer
    this.handlers = handlers
    peer.onRequest((method, params) => this.handleRequest(method, params))
    peer.onNotification((method, params) => this.handleNotification(method, params))
  }

  setHandlers(handlers: AcpClientHandlers): void {
    this.handlers = handlers
  }

  private async handleRequest(method: string, rawParams: unknown): Promise<unknown> {
    const params = (rawParams ?? {}) as Record<string, unknown>
    if (method === CLIENT_METHODS.requestPermission) {
      const request = params as unknown as RequestPermissionRequest
      if (!this.handlers.onPermissionRequest) {
        return { outcome: { outcome: 'cancelled' } } satisfies RequestPermissionResponse
      }
      return this.handlers.onPermissionRequest(request)
    }
    if (method === CLIENT_METHODS.readTextFile) {
      if (!this.handlers.onReadTextFile) {
        throw new AcpError(RPC_ERRORS.methodNotFound, 'El cliente no lee archivos locales.')
      }
      return this.handlers.onReadTextFile(params as unknown as ReadTextFileRequest)
    }
    if (method === CLIENT_METHODS.writeTextFile) {
      if (!this.handlers.onWriteTextFile) {
        throw new AcpError(RPC_ERRORS.methodNotFound, 'El cliente no escribe archivos locales.')
      }
      return this.handlers.onWriteTextFile(params as unknown as WriteTextFileRequest)
    }
    throw new AcpError(RPC_ERRORS.methodNotFound, `Método de cliente no soportado: ${method}`)
  }

  private handleNotification(method: string, rawParams: unknown): void {
    if (method !== CLIENT_METHODS.sessionUpdate) return
    const notification = rawParams as SessionNotification
    if (!notification || typeof notification.sessionId !== 'string') return
    this.handlers.onSessionUpdate?.(notification)
  }

  initialize(
    clientInfo: Implementation,
    clientCapabilities: ClientCapabilities = DEFAULT_CLIENT_CAPABILITIES,
  ): Promise<InitializeResponse> {
    const params: InitializeRequest = {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities,
      clientInfo,
    }
    return this.peer.request<InitializeResponse>(AGENT_METHODS.initialize, params)
  }

  authenticate(methodId: string): Promise<Record<string, never>> {
    const params: AuthenticateRequest = { methodId }
    return this.peer.request<Record<string, never>>(AGENT_METHODS.authenticate, params)
  }

  newSession(params: NewSessionRequest): Promise<NewSessionResponse> {
    return this.peer.request<NewSessionResponse>(AGENT_METHODS.sessionNew, params)
  }

  prompt(sessionId: string, prompt: string | ContentBlock[]): Promise<PromptResponse> {
    const blocks: ContentBlock[] =
      typeof prompt === 'string' ? [{ type: 'text', text: prompt }] : prompt
    return this.peer.request<PromptResponse>(AGENT_METHODS.sessionPrompt, {
      sessionId,
      prompt: blocks,
    })
  }

  cancel(sessionId: string): void {
    this.peer.notify(AGENT_METHODS.sessionCancel, { sessionId })
  }
}
