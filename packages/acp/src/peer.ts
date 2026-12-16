import { type JsonRpcError, type JsonRpcId, type JsonRpcMessage, RPC_ERRORS } from './types.js'

export class AcpError extends Error {
  readonly code: number
  readonly data: unknown

  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.name = 'AcpError'
    this.code = code
    this.data = data
  }
}

interface PendingCall {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | undefined
}

export type RequestHandler = (method: string, params: unknown) => Promise<unknown> | unknown
export type NotificationHandler = (method: string, params: unknown) => void

export interface AcpPeerOptions {
  /** Envía una línea JSON ya serializada (sin salto de línea). */
  send: (raw: string) => void
  defaultTimeoutMs?: number
}

/**
 * Extremo JSON-RPC 2.0 de ACP. Sirve tanto al cliente (Nexo) como al agente.
 * Es agnóstico al transporte: stdio, WebSocket o un par en memoria.
 */
export class AcpPeer {
  private readonly sendRaw: (raw: string) => void
  private readonly defaultTimeoutMs: number
  private readonly pending = new Map<JsonRpcId, PendingCall>()
  private nextId = 1
  private requestHandler: RequestHandler | undefined
  private notificationHandler: NotificationHandler | undefined
  private closeHandler: ((error?: Error) => void) | undefined
  private closed = false

  constructor(options: AcpPeerOptions) {
    this.sendRaw = options.send
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 0
  }

  onRequest(handler: RequestHandler | undefined): void {
    this.requestHandler = handler
  }

  onNotification(handler: NotificationHandler | undefined): void {
    this.notificationHandler = handler
  }

  onClosed(handler: ((error?: Error) => void) | undefined): void {
    this.closeHandler = handler
  }

  get isClosed(): boolean {
    return this.closed
  }

  request<T>(method: string, params?: unknown, options: { timeoutMs?: number } = {}): Promise<T> {
    if (this.closed) {
      return Promise.reject(
        new AcpError(RPC_ERRORS.requestCancelled, 'La conexión ACP está cerrada.'),
      )
    }
    const id = this.nextId
    this.nextId += 1
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (!this.pending.delete(id)) return
          reject(
            new AcpError(
              RPC_ERRORS.requestCancelled,
              `Tiempo agotado esperando la respuesta de ${method}.`,
            ),
          )
        }, timeoutMs)
      }
      this.pending.set(id, {
        method,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      })
      this.write({ jsonrpc: '2.0', id, method, params: params ?? {} })
    })
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return
    this.write({ jsonrpc: '2.0', method, params: params ?? {} })
  }

  respond(id: JsonRpcId | null, result: unknown): void {
    if (this.closed) return
    this.write({ jsonrpc: '2.0', id, result: result ?? null })
  }

  respondError(id: JsonRpcId | null, code: number, message: string, data?: unknown): void {
    if (this.closed) return
    const error: JsonRpcError = data === undefined ? { code, message } : { code, message, data }
    this.write({ jsonrpc: '2.0', id, error })
  }

  /** Procesa un mensaje JSON-RPC recibido como texto. */
  receive(raw: string): void {
    if (this.closed) return
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      // Un mensaje ilegible se ignora; JSON-RPC no permite responder sin id.
      return
    }
    const list = Array.isArray(parsed) ? parsed : [parsed]
    for (const item of list) {
      void this.handleMessage(item as JsonRpcMessage)
    }
  }

  /** Cancela las llamadas pendientes y notifica el cierre. */
  close(reason?: string): void {
    if (this.closed) return
    this.closed = true
    const error = new AcpError(RPC_ERRORS.requestCancelled, reason ?? 'Conexión ACP cerrada.')
    for (const call of this.pending.values()) {
      if (call.timer) clearTimeout(call.timer)
      call.reject(error)
    }
    this.pending.clear()
    this.closeHandler?.(error)
  }

  private write(message: JsonRpcMessage): void {
    if (this.closed) return
    try {
      this.sendRaw(JSON.stringify(message))
    } catch {
      // Si el transporte falla, el cierre lo gestiona quien lo abrió.
    }
  }

  private async handleMessage(message: JsonRpcMessage): Promise<void> {
    if (!message || typeof message !== 'object') return
    const candidate = message as {
      id?: JsonRpcId | null
      method?: unknown
      params?: unknown
      result?: unknown
      error?: JsonRpcError
    }
    if (typeof candidate.method === 'string') {
      const method = candidate.method
      const params = candidate.params ?? {}
      if (candidate.id === undefined || candidate.id === null) {
        if (candidate.id === null) {
          this.respondError(
            null,
            RPC_ERRORS.invalidRequest,
            'Una petición debe llevar un id válido.',
          )
          return
        }
        try {
          this.notificationHandler?.(method, params)
        } catch {
          // Las notificaciones no tienen respuesta de error.
        }
        return
      }
      const id = candidate.id
      if (!this.requestHandler) {
        this.respondError(id, RPC_ERRORS.methodNotFound, `Método no soportado: ${method}`)
        return
      }
      try {
        const result = await this.requestHandler(method, params)
        this.respond(id, result ?? {})
      } catch (error) {
        if (error instanceof AcpError) {
          this.respondError(id, error.code, error.message, error.data)
        } else {
          const text = error instanceof Error ? error.message : 'Error interno.'
          this.respondError(id, RPC_ERRORS.internalError, text)
        }
      }
      return
    }
    // Respuesta a una petición nuestra.
    const id = candidate.id
    if (id === undefined || id === null) return
    const call = this.pending.get(id)
    if (!call) return
    this.pending.delete(id)
    if (call.timer) clearTimeout(call.timer)
    if (candidate.error) {
      call.reject(new AcpError(candidate.error.code, candidate.error.message, candidate.error.data))
    } else {
      call.resolve(candidate.result)
    }
  }
}

/** Divide un flujo de texto en líneas JSON completas. */
export class LineFramer {
  private buffer = ''

  push(chunk: string): string[] {
    this.buffer += chunk
    const lines: string[] = []
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '')
      this.buffer = this.buffer.slice(index + 1)
      if (line.trim()) lines.push(line)
      index = this.buffer.indexOf('\n')
    }
    return lines
  }

  flush(): string[] {
    const rest = this.buffer.trim()
    this.buffer = ''
    return rest ? [rest] : []
  }
}
