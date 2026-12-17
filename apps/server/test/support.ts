import type {
  AuthResponse,
  BootstrapResponse,
  ChannelSummary,
  MeResponse,
  ServerRealtimeEvent,
} from '@nexo/shared'
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify'
import { expect } from 'vitest'
import { WebSocket } from 'ws'

export interface Client {
  cookie: string
  user: MeResponse['user']
  workspaceId: string
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function cookieFrom(response: {
  headers: Record<string, string | string[] | number | undefined>
}): string {
  const header = response.headers['set-cookie']
  const raw = Array.isArray(header) ? header[0] : header
  if (typeof raw !== 'string' || !raw) throw new Error('Sin cookie de sesión.')
  return raw.split(';')[0] ?? ''
}

export async function register(
  app: FastifyInstance,
  name: string,
  email: string,
  inviteCode?: string,
): Promise<Client> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name, email, password: 'dummy-clave-123', inviteCode },
  })
  expect(response.statusCode, response.body).toBe(201)
  const body = response.json() as AuthResponse
  const workspace = body.me.workspaces[0]
  if (!workspace) throw new Error('Sin espacio.')
  return { cookie: cookieFrom(response), user: body.me.user, workspaceId: workspace.id }
}

export async function bootstrap(app: FastifyInstance, client: Client): Promise<BootstrapResponse> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/workspaces/${client.workspaceId}/bootstrap`,
    headers: { cookie: client.cookie },
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as BootstrapResponse
}

export function generalOf(boot: BootstrapResponse): ChannelSummary {
  const general = boot.channels.find((channel) => channel.name === 'general')
  if (!general) throw new Error('No se encontró #general.')
  return general
}

export function api(
  app: FastifyInstance,
  client: Client,
  method: InjectOptions['method'],
  url: string,
  payload?: unknown,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url,
    headers: { cookie: client.cookie },
    payload: payload === undefined ? undefined : (payload as InjectOptions['payload']),
  })
}

export class WsClient {
  private readonly socket: WebSocket
  private readonly queue: ServerRealtimeEvent[] = []
  private readonly waiters: Array<{
    predicate: (event: ServerRealtimeEvent) => boolean
    resolve: (event: ServerRealtimeEvent) => void
    timer: NodeJS.Timeout
  }> = []
  readonly closed: Promise<{ code: number }>
  readonly opened: Promise<void>

  constructor(url: string, cookie?: string, headers: Record<string, string> = {}) {
    const extra = { ...(cookie ? { Cookie: cookie } : {}), ...headers }
    this.socket = new WebSocket(url, Object.keys(extra).length > 0 ? { headers: extra } : undefined)
    this.opened = new Promise((resolve, reject) => {
      this.socket.on('open', () => resolve())
      this.socket.on('error', (error) => reject(error))
    })
    this.socket.on('message', (raw) =>
      this.handle(JSON.parse(raw.toString()) as ServerRealtimeEvent),
    )
    this.closed = new Promise((resolve) => {
      this.socket.on('close', (code) => resolve({ code }))
    })
  }

  private handle(event: ServerRealtimeEvent): void {
    const index = this.waiters.findIndex((waiter) => waiter.predicate(event))
    if (index >= 0) {
      const [waiter] = this.waiters.splice(index, 1)
      if (waiter) {
        clearTimeout(waiter.timer)
        waiter.resolve(event)
      }
      return
    }
    this.queue.push(event)
  }

  waitFor<T extends ServerRealtimeEvent['type']>(
    type: T,
    predicate: (event: Extract<ServerRealtimeEvent, { type: T }>) => boolean = () => true,
    timeoutMs = 4000,
  ): Promise<Extract<ServerRealtimeEvent, { type: T }>> {
    const matches = (
      event: ServerRealtimeEvent,
    ): event is Extract<ServerRealtimeEvent, { type: T }> =>
      event.type === type && predicate(event as Extract<ServerRealtimeEvent, { type: T }>)
    const queuedIndex = this.queue.findIndex(matches)
    if (queuedIndex >= 0) {
      const [event] = this.queue.splice(queuedIndex, 1)
      return Promise.resolve(event as Extract<ServerRealtimeEvent, { type: T }>)
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.timer === timer)
        if (index >= 0) this.waiters.splice(index, 1)
        reject(new Error(`Tiempo agotado esperando el evento ${type}.`))
      }, timeoutMs)
      this.waiters.push({
        predicate: matches,
        resolve: (event) => resolve(event as Extract<ServerRealtimeEvent, { type: T }>),
        timer,
      })
    })
  }

  send(event: unknown): void {
    this.socket.send(JSON.stringify(event))
  }

  close(): void {
    this.socket.close()
  }
}
