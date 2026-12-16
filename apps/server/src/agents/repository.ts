import { randomUUID } from 'node:crypto'
import type {
  AgentApproval,
  AgentApprovalOption,
  AgentApprovalStatus,
  AgentAuditEntry,
  AgentAuditType,
  AgentSummary,
  AgentTurnStatus,
} from '@nexo/shared'
import { all, type Db, get, run, tx } from '../db.js'
import { HttpError } from '../errors.js'
import { pickAvatarColor } from '../security.js'
import {
  type ChannelRow,
  getChannelById,
  isChannelMember,
  type MessageRow,
  serializeMessage,
  type UserRow,
  type WorkspaceRow,
} from '../store.js'
import { buildAgentPrompt } from './context.js'
import { generateAgentToken, hashAgentToken } from './tokens.js'

export interface AgentRow {
  user_id: string
  workspace_id: string
  description: string
  token_hash: string
  adapter_name: string | null
  adapter_version: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface AgentViewRow extends AgentRow {
  name: string
  title: string
  avatar_color: string
  status_emoji: string
  status_text: string
}

export interface ApprovalRow {
  id: string
  workspace_id: string
  channel_id: string
  agent_id: string
  turn_id: string
  tool_call_id: string
  title: string
  kind: string | null
  input: string | null
  options: string
  status: AgentApprovalStatus
  selected_option_id: string | null
  decided_by: string | null
  decided_at: string | null
  created_at: string
}

export interface ApprovalViewRow extends ApprovalRow {
  agent_name: string
  agent_avatar_color: string
  decider_name: string | null
}

export interface AgentTurnRow {
  id: string
  workspace_id: string
  channel_id: string
  agent_id: string
  trigger_message_id: string | null
  reply_message_id: string | null
  parent_id: string | null
  status: AgentTurnStatus
  stop_reason: string | null
  error: string | null
  created_at: string
  finished_at: string | null
}

const AGENT_VIEW_SELECT = `
  SELECT a.*, u.name AS name, u.title AS title, u.avatar_color AS avatar_color,
         u.status_emoji AS status_emoji, u.status_text AS status_text
  FROM agents a
  JOIN users u ON u.id = a.user_id
`

const APPROVAL_VIEW_SELECT = `
  SELECT ap.*, u.name AS agent_name, u.avatar_color AS agent_avatar_color,
         d.name AS decider_name
  FROM agent_approvals ap
  JOIN users u ON u.id = ap.agent_id
  LEFT JOIN users d ON d.id = ap.decided_by
`

const AUDIT_SELECT = `
  SELECT au.*, u.name AS agent_name
  FROM agent_audit au
  JOIN users u ON u.id = au.agent_id
`

export function listAgentRows(db: Db, workspaceId: string): AgentViewRow[] {
  return all<AgentViewRow>(
    db,
    `${AGENT_VIEW_SELECT} WHERE a.workspace_id = ? ORDER BY lower(u.name)`,
    workspaceId,
  )
}

export function getAgentRow(
  db: Db,
  workspaceId: string,
  agentId: string,
): AgentViewRow | undefined {
  return get<AgentViewRow>(
    db,
    `${AGENT_VIEW_SELECT} WHERE a.workspace_id = ? AND a.user_id = ?`,
    workspaceId,
    agentId,
  )
}

export function getAgentRowById(db: Db, agentId: string): AgentViewRow | undefined {
  return get<AgentViewRow>(db, `${AGENT_VIEW_SELECT} WHERE a.user_id = ?`, agentId)
}

export function getAgentRowByTokenHash(db: Db, tokenHash: string): AgentViewRow | undefined {
  return get<AgentViewRow>(db, `${AGENT_VIEW_SELECT} WHERE a.token_hash = ?`, tokenHash)
}

export function agentChannelIds(db: Db, agentId: string): string[] {
  return all<{ channel_id: string }>(
    db,
    `SELECT cm.channel_id FROM channel_members cm
     JOIN channels c ON c.id = cm.channel_id
     WHERE cm.user_id = ? AND c.kind != 'dm'
     ORDER BY lower(c.name)`,
    agentId,
  ).map((row) => row.channel_id)
}

export function serializeAgentSummary(
  db: Db,
  row: AgentViewRow,
  options: { online: boolean; activeTurnId: string | null },
): AgentSummary {
  return {
    id: row.user_id,
    workspaceId: row.workspace_id,
    name: row.name,
    title: row.title,
    description: row.description,
    avatarColor: row.avatar_color,
    adapterName: row.adapter_name,
    adapterVersion: row.adapter_version,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    online: options.online,
    channelIds: agentChannelIds(db, row.user_id),
    activeTurnId: options.activeTurnId,
  }
}

/** Comprueba canales no-DM del espacio. Los canales nuevos exigen que quien gestiona sea miembro. */
export function validateAgentChannels(
  db: Db,
  workspaceId: string,
  actorId: string,
  channelIds: string[],
  existingIds: string[] = [],
): string[] {
  const existing = new Set(existingIds)
  const unique = [...new Set(channelIds)]
  for (const channelId of unique) {
    const channel = getChannelById(db, channelId)
    if (!channel || channel.workspace_id !== workspaceId || channel.kind === 'dm') {
      throw new HttpError(400, 'Algún canal seleccionado no es válido para un agente.')
    }
    if (!existing.has(channelId) && !isChannelMember(db, channelId, actorId)) {
      throw new HttpError(403, 'Solo puedes añadir el agente a canales donde participas.')
    }
  }
  return unique
}

export interface CreateAgentRecordsInput {
  workspaceId: string
  actorId: string
  name: string
  title: string
  description: string
  adapterName?: string | null
  adapterVersion?: string | null
  channelIds: string[]
}

export function createAgentRecords(
  db: Db,
  input: CreateAgentRecordsInput,
): { agentId: string; token: string } {
  const now = new Date().toISOString()
  const agentId = randomUUID()
  const token = generateAgentToken()
  const email = `agent-${agentId}@agents.nexo.local`
  tx(db, () => {
    run(
      db,
      `INSERT INTO users (id, email, name, title, status_emoji, status_text, avatar_color, password_hash, is_agent, created_at)
       VALUES (?, ?, ?, ?, '', '', ?, '', 1, ?)`,
      agentId,
      email,
      input.name,
      input.title,
      pickAvatarColor(`agent:${agentId}`),
      now,
    )
    run(
      db,
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
      input.workspaceId,
      agentId,
      now,
    )
    run(
      db,
      `INSERT INTO agents (user_id, workspace_id, description, token_hash, adapter_name, adapter_version, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      agentId,
      input.workspaceId,
      input.description,
      hashAgentToken(token),
      input.adapterName ?? null,
      input.adapterVersion ?? null,
      input.actorId,
      now,
      now,
    )
    for (const channelId of input.channelIds) {
      run(
        db,
        `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
        channelId,
        agentId,
        now,
      )
    }
  })
  return { agentId, token }
}

export function updateAgentRecords(
  db: Db,
  agentId: string,
  input: {
    name?: string
    title?: string
    description?: string
    addChannelIds: string[]
    removeChannelIds: string[]
  },
): void {
  const now = new Date().toISOString()
  tx(db, () => {
    if (input.name !== undefined)
      run(db, 'UPDATE users SET name = ? WHERE id = ?', input.name, agentId)
    if (input.title !== undefined) {
      run(db, 'UPDATE users SET title = ? WHERE id = ?', input.title, agentId)
    }
    if (input.description !== undefined) {
      run(
        db,
        'UPDATE agents SET description = ?, updated_at = ? WHERE user_id = ?',
        input.description,
        now,
        agentId,
      )
    } else {
      run(db, 'UPDATE agents SET updated_at = ? WHERE user_id = ?', now, agentId)
    }
    for (const channelId of input.removeChannelIds) {
      run(
        db,
        'DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?',
        channelId,
        agentId,
      )
    }
    for (const channelId of input.addChannelIds) {
      run(
        db,
        `INSERT OR IGNORE INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
        channelId,
        agentId,
        now,
      )
    }
  })
}

export function rotateAgentTokenRecord(db: Db, agentId: string): string {
  const token = generateAgentToken()
  run(
    db,
    'UPDATE agents SET token_hash = ?, updated_at = ? WHERE user_id = ?',
    hashAgentToken(token),
    new Date().toISOString(),
    agentId,
  )
  return token
}

export function setAgentAdapterInfo(
  db: Db,
  agentId: string,
  adapterName: string | null,
  adapterVersion: string | null,
): void {
  run(
    db,
    'UPDATE agents SET adapter_name = ?, adapter_version = ?, updated_at = ? WHERE user_id = ?',
    adapterName,
    adapterVersion,
    new Date().toISOString(),
    agentId,
  )
}

// --- Turnos -----------------------------------------------------------------

export function createAgentTurnRecord(
  db: Db,
  input: {
    id: string
    workspaceId: string
    channelId: string
    agentId: string
    triggerMessageId: string
    parentId: string | null
  },
): void {
  run(
    db,
    `INSERT INTO agent_turns (id, workspace_id, channel_id, agent_id, trigger_message_id, parent_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'running', ?)`,
    input.id,
    input.workspaceId,
    input.channelId,
    input.agentId,
    input.triggerMessageId,
    input.parentId,
    new Date().toISOString(),
  )
}

export function setAgentTurnStatus(db: Db, turnId: string, status: AgentTurnStatus): void {
  run(db, 'UPDATE agent_turns SET status = ? WHERE id = ?', status, turnId)
}

export function finishAgentTurnRecord(
  db: Db,
  turnId: string,
  input: {
    status: AgentTurnStatus
    stopReason: string | null
    error: string | null
    replyMessageId: string | null
  },
): void {
  run(
    db,
    `UPDATE agent_turns SET status = ?, stop_reason = ?, error = ?, reply_message_id = ?, finished_at = ?
     WHERE id = ?`,
    input.status,
    input.stopReason,
    input.error,
    input.replyMessageId,
    new Date().toISOString(),
    turnId,
  )
}

export function getAgentTurnRow(db: Db, turnId: string): AgentTurnRow | undefined {
  return get<AgentTurnRow>(db, 'SELECT * FROM agent_turns WHERE id = ?', turnId)
}

// --- Aprobaciones -----------------------------------------------------------

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function serializeApproval(row: ApprovalViewRow): AgentApproval {
  const options = parseJson<AgentApprovalOption[]>(row.options, [])
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    channelId: row.channel_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    agentAvatarColor: row.agent_avatar_color,
    turnId: row.turn_id,
    toolCallId: row.tool_call_id,
    title: row.title,
    kind: row.kind,
    input: parseJson<unknown>(row.input, null),
    options: Array.isArray(options) ? options : [],
    status: row.status,
    selectedOptionId: row.selected_option_id,
    decidedBy: row.decided_by,
    decidedByName: row.decider_name,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  }
}

export function getApprovalView(db: Db, approvalId: string): ApprovalViewRow | undefined {
  return get<ApprovalViewRow>(db, `${APPROVAL_VIEW_SELECT} WHERE ap.id = ?`, approvalId)
}

export function createApprovalRecord(
  db: Db,
  input: {
    id: string
    workspaceId: string
    channelId: string
    agentId: string
    turnId: string
    toolCallId: string
    title: string
    kind: string | null
    input: unknown
    options: AgentApprovalOption[]
  },
): ApprovalViewRow {
  const now = new Date().toISOString()
  run(
    db,
    `INSERT INTO agent_approvals (id, workspace_id, channel_id, agent_id, turn_id, tool_call_id, title, kind, input, options, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    input.id,
    input.workspaceId,
    input.channelId,
    input.agentId,
    input.turnId,
    input.toolCallId,
    input.title,
    input.kind,
    input.input === undefined ? null : JSON.stringify(input.input),
    JSON.stringify(input.options),
    now,
  )
  const view = getApprovalView(db, input.id)
  if (!view) throw new HttpError(500, 'No se pudo registrar la aprobación.')
  return view
}

export function resolveApprovalRecord(
  db: Db,
  approvalId: string,
  status: AgentApprovalStatus,
  selectedOptionId: string | null,
  decidedBy: string | null,
): ApprovalViewRow | undefined {
  run(
    db,
    `UPDATE agent_approvals SET status = ?, selected_option_id = ?, decided_by = ?, decided_at = ?
     WHERE id = ? AND status = 'pending'`,
    status,
    selectedOptionId,
    decidedBy,
    new Date().toISOString(),
    approvalId,
  )
  return getApprovalView(db, approvalId)
}

export function listPendingApprovalsForChannel(db: Db, channelId: string): AgentApproval[] {
  return all<ApprovalViewRow>(
    db,
    `${APPROVAL_VIEW_SELECT}
     WHERE ap.channel_id = ? AND ap.status = 'pending'
     ORDER BY ap.created_at ASC`,
    channelId,
  ).map(serializeApproval)
}

export function listPendingApprovalsForViewer(
  db: Db,
  workspaceId: string,
  viewerId: string,
): AgentApproval[] {
  return all<ApprovalViewRow>(
    db,
    `${APPROVAL_VIEW_SELECT}
     JOIN channel_members cm ON cm.channel_id = ap.channel_id AND cm.user_id = ?
     WHERE ap.workspace_id = ? AND ap.status = 'pending'
     ORDER BY ap.created_at ASC`,
    viewerId,
    workspaceId,
  ).map(serializeApproval)
}

export function listPendingApprovalIdsForTurn(db: Db, turnId: string): string[] {
  return all<{ id: string }>(
    db,
    "SELECT id FROM agent_approvals WHERE turn_id = ? AND status = 'pending'",
    turnId,
  ).map((row) => row.id)
}

export function listPendingApprovalIdsForAgent(db: Db, agentId: string): string[] {
  return all<{ id: string }>(
    db,
    "SELECT id FROM agent_approvals WHERE agent_id = ? AND status = 'pending'",
    agentId,
  ).map((row) => row.id)
}

export function cancelOrphanAgentWork(db: Db): void {
  const now = new Date().toISOString()
  tx(db, () => {
    run(
      db,
      `UPDATE agent_approvals SET status = 'cancelled', decided_at = ?
       WHERE status = 'pending'`,
      now,
    )
    run(
      db,
      `UPDATE agent_turns SET status = 'failed', error = 'El servidor se reinició antes de terminar el turno.', finished_at = ?
       WHERE status IN ('running', 'waiting_approval')`,
      now,
    )
  })
}

// --- Auditoría --------------------------------------------------------------

export interface AgentAuditInput {
  workspaceId: string
  channelId?: string | null
  agentId: string
  turnId?: string | null
  type: AgentAuditType
  summary: string
  data?: Record<string, unknown> | null
}

export function logAgentAudit(db: Db, input: AgentAuditInput): void {
  run(
    db,
    `INSERT INTO agent_audit (id, workspace_id, channel_id, agent_id, turn_id, type, summary, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    input.workspaceId,
    input.channelId ?? null,
    input.agentId,
    input.turnId ?? null,
    input.type,
    input.summary.slice(0, 300),
    input.data ? JSON.stringify(input.data) : null,
    new Date().toISOString(),
  )
}

interface AuditViewRow {
  id: string
  workspace_id: string
  channel_id: string | null
  agent_id: string
  turn_id: string | null
  type: AgentAuditType
  summary: string
  data: string | null
  created_at: string
  agent_name: string
}

export function listAgentAudit(
  db: Db,
  workspaceId: string,
  viewerId: string,
  limit = 40,
): AgentAuditEntry[] {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
  return all<AuditViewRow>(
    db,
    `${AUDIT_SELECT}
     WHERE au.workspace_id = ?
       AND (
         au.channel_id IS NULL
         OR EXISTS (
           SELECT 1 FROM channel_members cm
           WHERE cm.channel_id = au.channel_id AND cm.user_id = ?
         )
       )
     ORDER BY au.created_at DESC, au.rowid DESC
     LIMIT ?`,
    workspaceId,
    viewerId,
    safeLimit,
  ).map((row) => ({
    id: row.id,
    workspaceId: row.workspace_id,
    channelId: row.channel_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    turnId: row.turn_id,
    type: row.type,
    summary: row.summary,
    data: parseJson<Record<string, unknown> | null>(row.data, null),
    createdAt: row.created_at,
  }))
}

// --- Contexto de turno ------------------------------------------------------

export function buildTurnPrompt(
  db: Db,
  input: {
    workspace: WorkspaceRow
    channel: ChannelRow
    agentId: string
    agentName: string
    trigger: MessageRow
  },
): string {
  const triggerAuthor = get<UserRow>(db, 'SELECT * FROM users WHERE id = ?', input.trigger.user_id)
  const triggerDto = serializeMessage(db, input.trigger, input.agentId)
  return buildAgentPrompt(db, {
    workspace: input.workspace,
    channel: input.channel,
    agentId: input.agentId,
    agentName: input.agentName,
    trigger: triggerDto,
    triggerAuthorName: triggerAuthor?.name ?? 'Alguien',
  })
}
