import type { ServerRealtimeEvent } from '@nexo/shared'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { WebSocket } from 'ws'
import { all, type Db } from './db.js'
import { getUserBySessionToken, parseCookieHeader, SESSION_COOKIE } from './security.js'
import { getChannelMemberIds, getWorkspaceMemberIds, isChannelMember } from './store.js'

export class RealtimeHub {
  private readonly sockets = new Map<string, Set<WebSocket>>()
  /** Presencia de agentes conectados por el puente ACP (sin socket /ws). */
  private readonly external = new Set<string>()

  constructor(private readonly db: Db) {}

  isOnline(userId: string): boolean {
    return (this.sockets.get(userId)?.size ?? 0) > 0 || this.external.has(userId)
  }

  onlineUserIds(): string[] {
    const ids = new Set<string>(this.external)
    for (const [userId, set] of this.sockets.entries()) {
      if (set.size > 0) ids.add(userId)
    }
    return [...ids]
  }

  markExternalOnline(userId: string): void {
    if (this.external.has(userId)) return
    const wasOnline = this.isOnline(userId)
    this.external.add(userId)
    if (!wasOnline) this.broadcastPresence(userId, true)
  }

  markExternalOffline(userId: string): void {
    if (!this.external.delete(userId)) return
    if (!this.isOnline(userId)) this.broadcastPresence(userId, false)
  }

  add(userId: string, socket: WebSocket): void {
    const wasOnline = this.isOnline(userId)
    let set = this.sockets.get(userId)
    if (!set) {
      set = new Set()
      this.sockets.set(userId, set)
    }
    set.add(socket)
    if (!wasOnline) this.broadcastPresence(userId, true)
  }

  remove(userId: string, socket: WebSocket): void {
    const set = this.sockets.get(userId)
    if (!set || !set.delete(socket)) return
    if (set.size === 0) {
      this.sockets.delete(userId)
      if (!this.external.has(userId)) this.broadcastPresence(userId, false)
    }
  }

  sendToSocket(socket: WebSocket, event: ServerRealtimeEvent): void {
    this.sendSerialized(socket, JSON.stringify(event))
  }

  emitToUsers(userIds: string[], event: ServerRealtimeEvent): void {
    const serialized = JSON.stringify(event)
    const seen = new Set<WebSocket>()
    for (const userId of userIds) {
      const set = this.sockets.get(userId)
      if (!set) continue
      for (const socket of set) {
        if (seen.has(socket)) continue
        seen.add(socket)
        this.sendSerialized(socket, serialized)
      }
    }
  }

  emitToChannel(
    channelId: string,
    event: ServerRealtimeEvent,
    options: { exceptUserId?: string } = {},
  ): void {
    const userIds = getChannelMemberIds(this.db, channelId).filter(
      (userId) => userId !== options.exceptUserId,
    )
    this.emitToUsers(userIds, event)
  }

  emitToWorkspace(
    workspaceId: string,
    event: ServerRealtimeEvent,
    options: { exceptUserId?: string } = {},
  ): void {
    const userIds = getWorkspaceMemberIds(this.db, workspaceId).filter(
      (userId) => userId !== options.exceptUserId,
    )
    this.emitToUsers(userIds, event)
  }

  closeAll(): void {
    for (const set of this.sockets.values()) {
      for (const socket of set) {
        try {
          socket.close(1001, 'Servidor cerrado')
        } catch {
          // El socket ya estaba cerrado.
        }
      }
    }
    this.sockets.clear()
    this.external.clear()
  }

  private sendSerialized(socket: WebSocket, serialized: string): void {
    if (socket.readyState !== WebSocket.OPEN) return
    try {
      socket.send(serialized)
    } catch {
      // Un socket roto se limpia en el evento close.
    }
  }

  private broadcastPresence(userId: string, online: boolean): void {
    const rows = all<{ user_id: string }>(
      this.db,
      `SELECT DISTINCT target.user_id AS user_id
       FROM workspace_members mine
       JOIN workspace_members target ON target.workspace_id = mine.workspace_id
       WHERE mine.user_id = ? AND target.user_id != ?
         AND mine.suspended_at IS NULL AND target.suspended_at IS NULL`,
      userId,
      userId,
    )
    this.emitToUsers(
      rows.map((row) => row.user_id),
      { type: 'presence.changed', userId, online },
    )
  }
}

export interface RealtimeHooks {
  attach?: (socket: WebSocket, userId: string, clientIp: string) => void
  handleMessage?: (socket: WebSocket, userId: string, message: Record<string, unknown>) => boolean
  detach?: (socket: WebSocket) => void
}

export interface RealtimeRouteOptions {
  isOriginAllowed?: (origin: string, request: FastifyRequest) => boolean
}

export function registerRealtimeRoute(
  app: FastifyInstance,
  db: Db,
  hub: RealtimeHub,
  hooks: RealtimeHooks = {},
  options: RealtimeRouteOptions = {},
): void {
  app.get('/ws', { websocket: true }, (socket, request) => {
    const originHeader = request.headers.origin
    const origin = typeof originHeader === 'string' ? originHeader.trim() : ''
    if (origin && options.isOriginAllowed && !options.isOriginAllowed(origin, request)) {
      socket.close(4403, 'Origen no permitido')
      return
    }
    const cookies = parseCookieHeader(request.headers.cookie)
    const user = getUserBySessionToken(db, cookies[SESSION_COOKIE])
    if (!user) {
      socket.close(4401, 'No autorizado')
      return
    }

    hub.add(user.id, socket)
    hooks.attach?.(socket, user.id, request.ip ?? '')
    socket.send(JSON.stringify({ type: 'hello', onlineUserIds: hub.onlineUserIds() }))

    socket.on('message', (raw) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(raw.toString())
      } catch {
        return
      }
      if (!parsed || typeof parsed !== 'object') return
      const message = parsed as Record<string, unknown>
      if (hooks.handleMessage?.(socket, user.id, message)) return
      if (message.type !== 'typing' && message.type !== 'typing.stop') return
      if (typeof message.channelId !== 'string') return
      if (!isChannelMember(db, message.channelId, user.id)) return
      hub.emitToChannel(
        message.channelId,
        {
          type: message.type === 'typing' ? 'typing.started' : 'typing.stopped',
          channelId: message.channelId,
          userId: user.id,
        },
        { exceptUserId: user.id },
      )
    })

    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      hooks.detach?.(socket)
      hub.remove(user.id, socket)
    }
    socket.on('close', cleanup)
    socket.on('error', cleanup)
  })
}
