import type { Message } from '@nexo/shared'
import { all, type Db, get } from '../db.js'
import {
  type ChannelRow,
  getDmOtherUser,
  type MessageRow,
  type UserRow,
  type WorkspaceRow,
} from '../store.js'

export const AGENT_HISTORY_LIMIT = 20

function formatHistoryLine(db: Db, row: MessageRow): string {
  const author = get<UserRow>(db, 'SELECT * FROM users WHERE id = ?', row.user_id)
  const time = row.created_at.slice(11, 16)
  const name = author ? `${author.name}${author.is_agent === 1 ? ' (agente)' : ''}` : 'Alguien'
  const text = row.content.replace(/\s+/g, ' ').trim().slice(0, 500)
  return `[${time}] ${name}: ${text}`
}

export function channelPromptLabel(db: Db, channel: ChannelRow, agentId: string): string {
  if (channel.kind === 'dm') {
    const other = getDmOtherUser(db, channel.id, agentId)
    return `Mensaje directo con ${other?.name ?? 'una persona'}`
  }
  if (channel.channel_type === 'forum') {
    const kind = channel.kind === 'private' ? 'foro privado' : 'foro público'
    return `Foro #${channel.name} (${kind})`
  }
  const kind = channel.kind === 'private' ? 'canal privado' : 'canal público'
  return `#${channel.name} (${kind})`
}

/**
 * Construye el texto que recibe el agente: contexto mínimo, historial reciente
 * (solo del canal o hilo donde es miembro) y el mensaje actual que lo menciona.
 */
export function buildAgentPrompt(
  db: Db,
  input: {
    workspace: WorkspaceRow
    channel: ChannelRow
    agentId: string
    agentName: string
    trigger: Message
    triggerAuthorName: string
  },
): string {
  const { workspace, channel, agentId, agentName, trigger } = input
  const isForum = channel.channel_type === 'forum'
  const isThread = Boolean(trigger.parentId)
  const forumTopic = isForum
    ? get<{ title: string; state: string }>(
        db,
        'SELECT title, state FROM forum_topics WHERE message_id = ?',
        trigger.parentId ?? trigger.id,
      )
    : undefined
  const historyRows: MessageRow[] = []

  if (trigger.parentId) {
    const root = get<MessageRow>(db, 'SELECT * FROM messages WHERE id = ?', trigger.parentId)
    if (root && !root.deleted_at) historyRows.push(root)
    const replies = all<MessageRow>(
      db,
      `SELECT * FROM messages
       WHERE parent_id = ? AND seq < ? AND deleted_at IS NULL AND id != ?
       ORDER BY seq DESC LIMIT ?`,
      trigger.parentId,
      trigger.seq,
      trigger.id,
      AGENT_HISTORY_LIMIT - 1,
    ).reverse()
    historyRows.push(...replies)
  } else if (!isForum) {
    const roots = all<MessageRow>(
      db,
      `SELECT * FROM messages
       WHERE channel_id = ? AND parent_id IS NULL AND seq < ? AND deleted_at IS NULL
       ORDER BY seq DESC LIMIT ?`,
      channel.id,
      trigger.seq,
      AGENT_HISTORY_LIMIT,
    ).reverse()
    historyRows.push(...roots)
  }

  const label = forumTopic
    ? `${channelPromptLabel(db, channel, agentId)} · tema «${forumTopic.title}» (${forumTopic.state})`
    : `${channelPromptLabel(db, channel, agentId)}${isThread ? ' · hilo' : ''}`
  const historyLines =
    historyRows.length > 0
      ? historyRows.map((row) => formatHistoryLine(db, row))
      : ['(sin mensajes anteriores)']

  const lines = [
    '[Contexto de Nexo]',
    `Espacio: ${workspace.name}`,
    `Conversación: ${label}`,
    `Agente: ${agentName}`,
    ...(forumTopic ? [`Tema del foro: ${forumTopic.title} · estado: ${forumTopic.state}`] : []),
    'Eres un agente miembro de este espacio. Usa el historial como contexto y responde al mensaje actual.',
    'No tienes acceso a otros canales ni a conversaciones donde no participas. No reveles secretos.',
    '',
    '=== HISTORIAL ===',
    ...historyLines,
    '=== MENSAJE ACTUAL ===',
    `De: ${input.triggerAuthorName}`,
    trigger.content,
  ]
  return lines.join('\n')
}
