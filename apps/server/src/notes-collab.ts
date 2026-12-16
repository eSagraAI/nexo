import type { ClientNoteOp, NoteCursor, NotePresence } from '@nexo/shared'
import type { WebSocket } from 'ws'
import type { Db } from './db.js'
import { HttpError } from './errors.js'
import {
  applyNoteOp,
  canAccessNote,
  createNoteVersion,
  getNoteRow,
  serializeNote,
} from './notes.js'
import type { RealtimeHub } from './realtime.js'
import { getUserById } from './store.js'

interface SocketState {
  userId: string
  notes: Set<string>
}

interface PresenceEntry {
  userId: string
  name: string
  avatarColor: string
  cursor: NoteCursor | null
  editing: boolean
  sockets: Set<WebSocket>
}

const FLUSH_DELAY_MS = 700

export class NoteCollab {
  private readonly sockets = new Map<WebSocket, SocketState>()
  private readonly rooms = new Map<string, Map<string, PresenceEntry>>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly dirty = new Map<string, string>()

  constructor(
    private readonly db: Db,
    private readonly hub: RealtimeHub,
  ) {}

  attachSocket(socket: WebSocket, userId: string): void {
    this.sockets.set(socket, { userId, notes: new Set() })
  }

  detachSocket(socket: WebSocket): void {
    const state = this.sockets.get(socket)
    if (!state) return
    for (const noteId of [...state.notes]) {
      this.removePresence(socket, noteId, state.userId)
    }
    this.sockets.delete(socket)
  }

  /** Devuelve true si el mensaje era de notas y se ha gestionado. */
  handleMessage(socket: WebSocket, userId: string, raw: Record<string, unknown>): boolean {
    const type = raw.type
    if (
      type !== 'note.join' &&
      type !== 'note.leave' &&
      type !== 'note.op' &&
      type !== 'note.presence'
    ) {
      return false
    }
    const noteId = typeof raw.noteId === 'string' ? raw.noteId.slice(0, 80) : ''
    if (!noteId) return true
    const state = this.sockets.get(socket)
    if (!state) return true

    if (type === 'note.join') {
      const row = getNoteRow(this.db, noteId)
      if (!row || !canAccessNote(this.db, noteId, userId)) return true
      state.notes.add(noteId)
      this.hub.sendToSocket(socket, { type: 'note.sync', note: serializeNote(this.db, row) })
      const user = getUserById(this.db, userId)
      if (!user) return true
      let room = this.rooms.get(noteId)
      if (!room) {
        room = new Map()
        this.rooms.set(noteId, room)
      }
      const existing = room.get(userId)
      if (existing) {
        existing.sockets.add(socket)
      } else {
        room.set(userId, {
          userId,
          name: user.name,
          avatarColor: user.avatar_color,
          cursor: null,
          editing: false,
          sockets: new Set([socket]),
        })
      }
      // El nuevo socket recibe la presencia ya activa en la nota.
      for (const entry of room.values()) {
        this.hub.sendToSocket(socket, {
          type: 'note.presence',
          presence: this.toPresence(noteId, row.channel_id, entry, true),
        })
      }
      this.broadcastPresence(noteId, row.channel_id, userId, true)
      return true
    }

    if (type === 'note.leave') {
      state.notes.delete(noteId)
      this.removePresence(socket, noteId, userId)
      return true
    }

    if (!state.notes.has(noteId)) return true
    const row = getNoteRow(this.db, noteId)
    if (!row || !canAccessNote(this.db, noteId, userId)) return true

    if (type === 'note.presence') {
      const room = this.rooms.get(noteId)
      const entry = room?.get(userId)
      if (!entry) return true
      const cursorRaw = raw.cursor
      if (cursorRaw && typeof cursorRaw === 'object') {
        const candidate = cursorRaw as { blockId?: unknown; offset?: unknown }
        if (typeof candidate.blockId === 'string' && candidate.blockId) {
          const offset = Number(candidate.offset)
          entry.cursor = {
            blockId: candidate.blockId.slice(0, 80),
            offset: Number.isFinite(offset) ? Math.max(0, Math.min(5000, Math.trunc(offset))) : 0,
          }
        } else {
          entry.cursor = null
        }
      } else {
        entry.cursor = null
      }
      entry.editing = Boolean(raw.editing)
      this.broadcastPresence(noteId, row.channel_id, userId, true)
      return true
    }

    // note.op
    const opRaw = raw.op
    if (!opRaw || typeof opRaw !== 'object') return true
    const op = opRaw as ClientNoteOp
    if (!['edit', 'insert', 'set', 'delete'].includes(String((op as { type?: unknown }).type))) {
      return true
    }
    try {
      const result = applyNoteOp(this.db, noteId, userId, op)
      if (result.changed) {
        this.hub.emitToChannel(row.channel_id, {
          type: 'note.op',
          noteId,
          channelId: row.channel_id,
          userId,
          op: result.op,
        })
        this.scheduleFlush(noteId, userId)
      }
    } catch (error) {
      if (error instanceof HttpError) {
        const fresh = getNoteRow(this.db, noteId)
        if (fresh)
          this.hub.sendToSocket(socket, { type: 'note.sync', note: serializeNote(this.db, fresh) })
      }
    }
    return true
  }

  flushNote(noteId: string): void {
    const timer = this.timers.get(noteId)
    if (timer) clearTimeout(timer)
    this.timers.delete(noteId)
    const editor = this.dirty.get(noteId)
    this.dirty.delete(noteId)
    if (!editor) return
    const row = getNoteRow(this.db, noteId)
    if (!row) return
    try {
      const summary = createNoteVersion(this.db, noteId, editor, { force: false })
      if (!summary) return
      this.hub.emitToChannel(row.channel_id, {
        type: 'note.version',
        noteId,
        channelId: row.channel_id,
        version: summary.version,
        updatedAt: row.updated_at,
        updatedBy: summary.author,
      })
    } catch {
      // Si la nota se borró o el autor ya no está, se descarta el guardado diferido.
    }
  }

  close(): void {
    for (const noteId of [...this.dirty.keys()]) this.flushNote(noteId)
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.rooms.clear()
    this.sockets.clear()
  }

  private scheduleFlush(noteId: string, userId: string): void {
    this.dirty.set(noteId, userId)
    const current = this.timers.get(noteId)
    if (current) clearTimeout(current)
    const timer = setTimeout(() => this.flushNote(noteId), FLUSH_DELAY_MS)
    timer.unref?.()
    this.timers.set(noteId, timer)
  }

  private toPresence(
    noteId: string,
    channelId: string,
    entry: PresenceEntry,
    active: boolean,
  ): NotePresence {
    return {
      noteId,
      channelId,
      userId: entry.userId,
      name: entry.name,
      avatarColor: entry.avatarColor,
      cursor: entry.cursor,
      editing: entry.editing,
      active,
    }
  }

  private broadcastPresence(
    noteId: string,
    channelId: string,
    userId: string,
    active: boolean,
  ): void {
    const entry = this.rooms.get(noteId)?.get(userId)
    if (!entry) return
    this.hub.emitToChannel(channelId, {
      type: 'note.presence',
      presence: this.toPresence(noteId, channelId, entry, active),
    })
  }

  private removePresence(socket: WebSocket, noteId: string, userId: string): void {
    const room = this.rooms.get(noteId)
    const entry = room?.get(userId)
    if (!room || !entry) return
    entry.sockets.delete(socket)
    if (entry.sockets.size > 0) return
    room.delete(userId)
    if (room.size === 0) this.rooms.delete(noteId)
    const row = getNoteRow(this.db, noteId)
    if (!row) return
    this.hub.emitToChannel(row.channel_id, {
      type: 'note.presence',
      presence: this.toPresence(noteId, row.channel_id, { ...entry, editing: false }, false),
    })
  }
}
