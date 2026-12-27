import {
  CALL_MAX_PARTICIPANTS,
  type CallErrorCode,
  type CallParticipant,
  type CallSignal,
  type CallSnapshot,
  replaceIceCandidateHost,
} from '@nexo/shared'
import type { WebSocket } from 'ws'
import type { AgentManager } from './agents/manager.js'
import type { Db } from './db.js'
import { HttpError } from './errors.js'
import { createMessage } from './message-service.js'
import { hasWorkspacePermission } from './permissions.js'
import type { RealtimeHub } from './realtime.js'
import { isTailscaleIp } from './remote.js'
import { getChannelById, getUserById, isChannelMember, toUserSummary } from './store.js'

interface CallEntry {
  participant: CallParticipant
  sockets: Set<WebSocket>
  joinedAtMs: number
}

interface ActiveCall {
  channelId: string
  workspaceId: string
  startedAtMs: number
  starterUserId: string
  participants: Map<string, CallEntry>
  /** Todas las personas que pasaron por la llamada, aunque salieran antes del final. */
  allNames: string[]
}

interface SocketState {
  userId: string
  channelId: string | null
  /** IP real resuelta por el servidor (100.x si entra por Tailscale). */
  clientIp: string
}

export function formatCallDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours} h ${minutes} min`
  if (minutes > 0) return `${minutes} min ${seconds} s`
  return `${seconds} s`
}

export function buildCallSummaryContent(durationMs: number, participantNames: string[]): string {
  const duration = formatCallDuration(durationMs)
  const names = participantNames.join(', ')
  const verb = participantNames.length === 1 ? 'Participó' : 'Participaron'
  return `Llamada finalizada · ${duration}\n${verb}: ${names}`
}

function parseSignal(raw: unknown): CallSignal | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (value.kind === 'offer' || value.kind === 'answer') {
    if (typeof value.sdp !== 'string' || !value.sdp || value.sdp.length > 60_000) return null
    return { kind: value.kind, sdp: value.sdp }
  }
  if (value.kind === 'candidate') {
    const candidateRaw = value.candidate
    if (!candidateRaw || typeof candidateRaw !== 'object') return null
    const candidate = candidateRaw as Record<string, unknown>
    if (typeof candidate.candidate !== 'string' || candidate.candidate.length > 2000) return null
    const signal: CallSignal = {
      kind: 'candidate',
      candidate: { candidate: candidate.candidate },
    }
    if (typeof candidate.sdpMid === 'string')
      signal.candidate.sdpMid = candidate.sdpMid.slice(0, 64)
    if (typeof candidate.sdpMLineIndex === 'number' && Number.isFinite(candidate.sdpMLineIndex)) {
      signal.candidate.sdpMLineIndex = Math.max(0, Math.trunc(candidate.sdpMLineIndex))
    }
    if (typeof candidate.usernameFragment === 'string') {
      signal.candidate.usernameFragment = candidate.usernameFragment.slice(0, 256)
    }
    return signal
  }
  return null
}

export class CallManager {
  private readonly calls = new Map<string, ActiveCall>()
  private readonly sockets = new Map<WebSocket, SocketState>()

  constructor(
    private readonly db: Db,
    private readonly hub: RealtimeHub,
    private readonly agents: AgentManager,
    private readonly now: () => number = Date.now,
  ) {}

  attachSocket(socket: WebSocket, userId: string, clientIp = ''): void {
    this.sockets.set(socket, { userId, channelId: null, clientIp })
  }

  detachSocket(socket: WebSocket): void {
    const state = this.sockets.get(socket)
    if (!state) return
    this.sockets.delete(socket)
    const channelId = state.channelId
    if (!channelId) return
    const call = this.calls.get(channelId)
    const entry = call?.participants.get(state.userId)
    if (!call || !entry) return
    entry.sockets.delete(socket)
    if (entry.sockets.size === 0) this.removeParticipant(call, state.userId)
  }

  listForUser(userId: string): CallSnapshot[] {
    const snapshots: CallSnapshot[] = []
    for (const call of this.calls.values()) {
      if (!isChannelMember(this.db, call.channelId, userId)) continue
      if (!hasWorkspacePermission(this.db, call.workspaceId, userId, 'useCalls')) continue
      snapshots.push(this.snapshot(call))
    }
    return snapshots.sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  }

  /** Devuelve true si el mensaje era de llamadas y se ha gestionado. */
  handleMessage(socket: WebSocket, userId: string, raw: Record<string, unknown>): boolean {
    const type = raw.type
    if (
      type !== 'call.join' &&
      type !== 'call.leave' &&
      type !== 'call.update' &&
      type !== 'call.signal'
    ) {
      return false
    }
    const channelId = typeof raw.channelId === 'string' ? raw.channelId.slice(0, 80) : ''
    if (!channelId) return true
    const state = this.sockets.get(socket)
    if (!state || state.userId !== userId) return true

    if (type === 'call.join') {
      this.join(socket, userId, channelId)
      return true
    }
    if (type === 'call.leave') {
      this.leave(socket, userId, channelId)
      return true
    }
    if (type === 'call.update') {
      this.update(socket, userId, channelId, raw)
      return true
    }
    this.signal(socket, userId, channelId, raw)
    return true
  }

  close(): void {
    this.calls.clear()
    this.sockets.clear()
  }

  private join(socket: WebSocket, userId: string, channelId: string): void {
    const channel = getChannelById(this.db, channelId)
    if (!channel || !isChannelMember(this.db, channelId, userId)) {
      this.sendError(socket, channelId, 'not_member', 'No tienes acceso a este canal.')
      return
    }
    if (!hasWorkspacePermission(this.db, channel.workspace_id, userId, 'useCalls')) {
      this.sendError(
        socket,
        channelId,
        'forbidden',
        'No tienes permiso para usar llamadas en este espacio.',
      )
      return
    }
    if (channel.channel_type !== 'chat') {
      this.sendError(
        socket,
        channelId,
        'unsupported_channel',
        'Las llamadas solo están disponibles en canales de chat y mensajes directos.',
      )
      return
    }
    const user = getUserById(this.db, userId)
    if (!user) {
      this.sendError(socket, channelId, 'not_member', 'No tienes acceso a este canal.')
      return
    }

    const existingOther = this.findCallOfUser(userId, channelId)
    if (existingOther) {
      this.sendError(
        socket,
        channelId,
        'already_in_call',
        'Ya estás en otra llamada. Cuelga antes de unirte a esta.',
      )
      return
    }

    let call = this.calls.get(channelId)
    if (call) {
      const existing = call.participants.get(userId)
      if (existing) {
        existing.sockets.add(socket)
        this.bindSocket(socket, channelId)
        // Un segundo socket del mismo usuario recibe el estado actual sin duplicar participant.
        this.hub.sendToSocket(socket, { type: 'call.joined', call: this.snapshot(call) })
        return
      }
      if (call.participants.size >= CALL_MAX_PARTICIPANTS) {
        this.sendError(
          socket,
          channelId,
          'call_full',
          `La llamada está completa (${CALL_MAX_PARTICIPANTS} participantes como máximo).`,
        )
        return
      }
    } else {
      call = {
        channelId,
        workspaceId: channel.workspace_id,
        startedAtMs: this.now(),
        starterUserId: userId,
        participants: new Map(),
        allNames: [],
      }
      this.calls.set(channelId, call)
    }

    const summary = toUserSummary(user)
    if (!call.allNames.includes(summary.name)) call.allNames.push(summary.name)
    call.participants.set(userId, {
      participant: {
        userId,
        name: summary.name,
        avatarColor: summary.avatarColor,
        isAgent: summary.isAgent,
        joinedAt: new Date(this.now()).toISOString(),
        muted: false,
        cameraOn: false,
        screenSharing: false,
      },
      sockets: new Set([socket]),
      joinedAtMs: this.now(),
    })
    this.bindSocket(socket, channelId)
    const snapshot = this.snapshot(call)
    this.hub.sendToSocket(socket, { type: 'call.joined', call: snapshot })
    this.broadcast(call)
  }

  private leave(socket: WebSocket, userId: string, channelId: string): void {
    const call = this.calls.get(channelId)
    const entry = call?.participants.get(userId)
    if (!call || !entry) {
      const state = this.sockets.get(socket)
      if (state?.channelId === channelId) state.channelId = null
      return
    }
    const state = this.sockets.get(socket)
    if (state?.channelId === channelId) state.channelId = null
    this.removeParticipant(call, userId, socket)
  }

  private update(
    socket: WebSocket,
    userId: string,
    channelId: string,
    raw: Record<string, unknown>,
  ): void {
    const call = this.calls.get(channelId)
    const entry = call?.participants.get(userId)
    if (!call || !entry) {
      this.sendError(socket, channelId, 'not_in_call', 'No estás en esta llamada.')
      return
    }
    let changed = false
    if (typeof raw.muted === 'boolean' && entry.participant.muted !== raw.muted) {
      entry.participant.muted = raw.muted
      changed = true
    }
    if (typeof raw.cameraOn === 'boolean' && entry.participant.cameraOn !== raw.cameraOn) {
      entry.participant.cameraOn = raw.cameraOn
      changed = true
    }
    if (
      typeof raw.screenSharing === 'boolean' &&
      entry.participant.screenSharing !== raw.screenSharing
    ) {
      entry.participant.screenSharing = raw.screenSharing
      changed = true
    }
    if (changed) this.broadcast(call)
  }

  private signal(
    socket: WebSocket,
    userId: string,
    channelId: string,
    raw: Record<string, unknown>,
  ): void {
    const call = this.calls.get(channelId)
    const entry = call?.participants.get(userId)
    const to = typeof raw.to === 'string' ? raw.to : ''
    const target = to ? call?.participants.get(to) : undefined
    if (!call || !entry || !target || to === userId) {
      this.sendError(socket, channelId, 'bad_signal', 'No se pudo entregar la señal de llamada.')
      return
    }
    const signal = parseSignal(raw.signal)
    if (!signal) {
      this.sendError(socket, channelId, 'bad_signal', 'Señal de llamada no válida.')
      return
    }
    // Si quien envía entra por Tailscale, añade un candidato host con su IP 100.x
    // junto al candidato original (a menudo un nombre mDNS .local).
    const sender = this.sockets.get(socket)
    let extraSignal: CallSignal | null = null
    if (signal.kind === 'candidate' && sender && isTailscaleIp(sender.clientIp)) {
      const candidate = replaceIceCandidateHost(signal.candidate.candidate, sender.clientIp)
      if (candidate) {
        extraSignal = { kind: 'candidate', candidate: { ...signal.candidate, candidate } }
      }
    }
    for (const targetSocket of target.sockets) {
      this.hub.sendToSocket(targetSocket, {
        type: 'call.signal',
        channelId,
        from: userId,
        signal,
      })
      if (extraSignal) {
        this.hub.sendToSocket(targetSocket, {
          type: 'call.signal',
          channelId,
          from: userId,
          signal: extraSignal,
        })
      }
    }
  }

  private findCallOfUser(userId: string, exceptChannelId: string): ActiveCall | null {
    for (const call of this.calls.values()) {
      if (call.channelId === exceptChannelId) continue
      if (call.participants.has(userId)) return call
    }
    return null
  }

  private bindSocket(socket: WebSocket, channelId: string): void {
    const state = this.sockets.get(socket)
    if (state) state.channelId = channelId
  }

  private removeParticipant(call: ActiveCall, userId: string, explicitSocket?: WebSocket): void {
    const entry = call.participants.get(userId)
    if (!entry) return
    if (explicitSocket) {
      // Salir explícitamente retira al usuario de la llamada aunque tenga otra pestaña abierta.
      for (const other of entry.sockets) {
        const state = this.sockets.get(other)
        if (state?.channelId === call.channelId) state.channelId = null
      }
    }
    call.participants.delete(userId)
    for (const callSocket of entry.sockets) {
      if (callSocket === explicitSocket) continue
      const state = this.sockets.get(callSocket)
      if (state?.channelId === call.channelId) state.channelId = null
    }
    if (call.participants.size === 0) {
      this.calls.delete(call.channelId)
      this.finalize(call)
      this.hub.emitToChannel(call.channelId, {
        type: 'call.state',
        channelId: call.channelId,
        call: null,
      })
      return
    }
    this.broadcast(call)
  }

  private finalize(call: ActiveCall): void {
    const author = getUserById(this.db, call.starterUserId)
    if (!author) return
    const content = buildCallSummaryContent(this.now() - call.startedAtMs, call.allNames)
    try {
      createMessage(this.db, this.hub, this.agents, {
        channelId: call.channelId,
        user: author,
        content,
        clientMsgId: null,
      })
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      // Si el canal o el autor ya no existen, la llamada termina sin mensaje.
    }
  }

  private broadcast(call: ActiveCall): void {
    this.hub.emitToChannel(call.channelId, {
      type: 'call.state',
      channelId: call.channelId,
      call: this.snapshot(call),
    })
  }

  private snapshot(call: ActiveCall): CallSnapshot {
    return {
      channelId: call.channelId,
      workspaceId: call.workspaceId,
      startedAt: new Date(call.startedAtMs).toISOString(),
      maxParticipants: CALL_MAX_PARTICIPANTS,
      participants: [...call.participants.values()].map((entry) => ({ ...entry.participant })),
    }
  }

  private sendError(
    socket: WebSocket,
    channelId: string,
    code: CallErrorCode,
    message: string,
  ): void {
    this.hub.sendToSocket(socket, { type: 'call.error', channelId, code, message })
  }
}
