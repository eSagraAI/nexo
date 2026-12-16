import { randomUUID } from 'node:crypto'
import {
  AGENT_DEFAULT_LIMITS,
  type AgentApproval,
  type AgentApprovalOption,
  type AgentApprovalPolicy,
  type AgentApprovalRule,
  type AgentApprovalStatus,
  type AgentAuditEntry,
  type AgentAuditType,
  type AgentLimitAlert,
  type AgentLimitStatus,
  type AgentLimits,
  type AgentSummary,
  type AgentTurnStatus,
  type AgentUsage,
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
import { type AgentPromptResult, buildAgentPrompt } from './context.js'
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
  test_mode: number
  max_turns_per_hour: number
  max_turns_per_day: number
  max_tokens_per_day: number
  max_cost_per_day_usd: number
  turn_timeout_seconds: number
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
  simulated: number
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
  input_tokens: number
  output_tokens: number
  total_tokens: number
  cost_usd: number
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

export function listApprovalRules(db: Db, agentId: string): AgentApprovalRule[] {
  return all<{ channel_id: string; tool_kind: string; policy: AgentApprovalPolicy }>(
    db,
    `SELECT channel_id, tool_kind, policy FROM agent_approval_rules
     WHERE agent_id = ? ORDER BY channel_id, tool_kind`,
    agentId,
  ).map((row) => ({
    channelId: row.channel_id || null,
    toolKind: row.tool_kind,
    policy: row.policy,
  }))
}

function writeApprovalRules(
  db: Db,
  agentId: string,
  workspaceId: string,
  rules: AgentApprovalRule[],
  now: string,
): void {
  run(db, 'DELETE FROM agent_approval_rules WHERE agent_id = ?', agentId)
  const seen = new Set<string>()
  for (const rule of rules) {
    const channelKey = rule.channelId ?? ''
    const key = `${channelKey}|${rule.toolKind}`
    if (seen.has(key)) continue
    seen.add(key)
    run(
      db,
      `INSERT INTO agent_approval_rules (id, agent_id, workspace_id, channel_id, tool_kind, policy, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      agentId,
      workspaceId,
      channelKey,
      rule.toolKind,
      rule.policy,
      now,
    )
  }
}

export function normalizeToolKind(raw: string | null | undefined): string {
  const kind = (raw ?? '').trim().toLowerCase().slice(0, 40)
  return kind || 'other'
}

/** Resuelve la política efectiva: canal concreto > todos los canales; kind > * > other. */
export function resolveApprovalPolicy(
  db: Db,
  agentId: string,
  channelId: string,
  rawToolKind: string | null | undefined,
): AgentApprovalPolicy {
  const kind = normalizeToolKind(rawToolKind)
  const candidates = kind === 'other' ? ['other', '*'] : [kind, '*', 'other']
  for (const scope of [channelId, '']) {
    for (const candidate of candidates) {
      const row = get<{ policy: AgentApprovalPolicy }>(
        db,
        'SELECT policy FROM agent_approval_rules WHERE agent_id = ? AND channel_id = ? AND tool_kind = ?',
        agentId,
        scope,
        candidate,
      )
      if (row) return row.policy
    }
  }
  return 'always'
}

export function agentLimitsFromRow(row: AgentRow): AgentLimits {
  return {
    maxTurnsPerHour: row.max_turns_per_hour,
    maxTurnsPerDay: row.max_turns_per_day,
    maxTokensPerDay: row.max_tokens_per_day,
    maxCostPerDayUsd: row.max_cost_per_day_usd,
    turnTimeoutSeconds: row.turn_timeout_seconds,
  }
}

export function getAgentUsage(db: Db, agentId: string, now = new Date()): AgentUsage {
  const hourCutoff = new Date(now.getTime() - 60 * 60 * 1000).toISOString()
  const dayCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
  const hourRow = get<{ count: number; oldest: string | null }>(
    db,
    `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
     FROM agent_turns WHERE agent_id = ? AND created_at >= ?`,
    agentId,
    hourCutoff,
  )
  const dayRow = get<{ count: number; oldest: string | null; tokens: number; cost: number }>(
    db,
    `SELECT COUNT(*) AS count, MIN(created_at) AS oldest,
            COALESCE(SUM(total_tokens), 0) AS tokens, COALESCE(SUM(cost_usd), 0) AS cost
     FROM agent_turns WHERE agent_id = ? AND created_at >= ?`,
    agentId,
    dayCutoff,
  )
  const hourOldest = hourRow?.oldest ? Date.parse(hourRow.oldest) : Number.NaN
  const dayOldest = dayRow?.oldest ? Date.parse(dayRow.oldest) : Number.NaN
  return {
    turnsLastHour: Number(hourRow?.count ?? 0),
    turnsLastDay: Number(dayRow?.count ?? 0),
    tokensLastDay: Number(dayRow?.tokens ?? 0),
    costLastDayUsd: Math.round(Number(dayRow?.cost ?? 0) * 1_000_000) / 1_000_000,
    hourResetAt: Number.isFinite(hourOldest)
      ? new Date(hourOldest + 60 * 60 * 1000).toISOString()
      : null,
    dayResetAt: Number.isFinite(dayOldest)
      ? new Date(dayOldest + 24 * 60 * 60 * 1000).toISOString()
      : null,
  }
}

export function computeLimitStatus(limits: AgentLimits, usage: AgentUsage): AgentLimitStatus {
  const alerts: AgentLimitAlert[] = []
  const check = (
    kind: AgentLimitAlert['kind'],
    used: number,
    limit: number,
    resetsAt: string | null,
  ): void => {
    if (!Number.isFinite(limit) || limit <= 0) return
    const ratio = used / limit
    if (ratio >= 1) alerts.push({ kind, level: 'reached', used, limit, resetsAt })
    else if (ratio >= 0.8) alerts.push({ kind, level: 'near', used, limit, resetsAt })
  }
  check('turns_hour', usage.turnsLastHour, limits.maxTurnsPerHour, usage.hourResetAt)
  check('turns_day', usage.turnsLastDay, limits.maxTurnsPerDay, usage.dayResetAt)
  check('tokens_day', usage.tokensLastDay, limits.maxTokensPerDay, usage.dayResetAt)
  check('cost_day', usage.costLastDayUsd, limits.maxCostPerDayUsd, usage.dayResetAt)
  const level = alerts.some((alert) => alert.level === 'reached')
    ? 'reached'
    : alerts.length > 0
      ? 'near'
      : 'ok'
  return { level, alerts }
}

export function serializeAgentSummary(
  db: Db,
  row: AgentViewRow,
  options: { online: boolean; activeTurnId: string | null; now?: Date },
): AgentSummary {
  const limits = agentLimitsFromRow(row)
  const usage = getAgentUsage(db, row.user_id, options.now ?? new Date())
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
    testMode: row.test_mode === 1,
    limits,
    usage,
    limitStatus: computeLimitStatus(limits, usage),
    approvalRules: listApprovalRules(db, row.user_id),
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
  testMode?: boolean
  limits?: AgentLimits
  approvalRules?: AgentApprovalRule[]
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
    const limits = input.limits ?? AGENT_DEFAULT_LIMITS
    run(
      db,
      `INSERT INTO agents (user_id, workspace_id, description, token_hash, adapter_name, adapter_version, created_by, created_at, updated_at,
                          test_mode, max_turns_per_hour, max_turns_per_day, max_tokens_per_day, max_cost_per_day_usd, turn_timeout_seconds)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      agentId,
      input.workspaceId,
      input.description,
      hashAgentToken(token),
      input.adapterName ?? null,
      input.adapterVersion ?? null,
      input.actorId,
      now,
      now,
      input.testMode ? 1 : 0,
      limits.maxTurnsPerHour,
      limits.maxTurnsPerDay,
      limits.maxTokensPerDay,
      limits.maxCostPerDayUsd,
      limits.turnTimeoutSeconds,
    )
    if (input.approvalRules && input.approvalRules.length > 0) {
      writeApprovalRules(db, agentId, input.workspaceId, input.approvalRules, now)
    }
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
    workspaceId?: string
    name?: string
    title?: string
    description?: string
    testMode?: boolean
    limits?: AgentLimits
    approvalRules?: AgentApprovalRule[]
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
    if (input.testMode !== undefined) {
      run(db, 'UPDATE agents SET test_mode = ? WHERE user_id = ?', input.testMode ? 1 : 0, agentId)
    }
    if (input.limits !== undefined) {
      run(
        db,
        `UPDATE agents SET max_turns_per_hour = ?, max_turns_per_day = ?, max_tokens_per_day = ?,
                           max_cost_per_day_usd = ?, turn_timeout_seconds = ?
         WHERE user_id = ?`,
        input.limits.maxTurnsPerHour,
        input.limits.maxTurnsPerDay,
        input.limits.maxTokensPerDay,
        input.limits.maxCostPerDayUsd,
        input.limits.turnTimeoutSeconds,
        agentId,
      )
    }
    if (input.approvalRules !== undefined) {
      const row = get<{ workspace_id: string }>(
        db,
        'SELECT workspace_id FROM agents WHERE user_id = ?',
        agentId,
      )
      if (row) {
        writeApprovalRules(
          db,
          agentId,
          input.workspaceId ?? row.workspace_id,
          input.approvalRules,
          now,
        )
      }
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
    createdAt?: string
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
    input.createdAt ?? new Date().toISOString(),
  )
}

export function setAgentTurnStatus(db: Db, turnId: string, status: AgentTurnStatus): void {
  run(db, 'UPDATE agent_turns SET status = ? WHERE id = ?', status, turnId)
}

export function updateAgentTurnUsage(
  db: Db,
  turnId: string,
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; costUsd: number },
): void {
  run(
    db,
    `UPDATE agent_turns SET input_tokens = ?, output_tokens = ?, total_tokens = ?, cost_usd = ? WHERE id = ?`,
    usage.inputTokens,
    usage.outputTokens,
    usage.totalTokens,
    usage.costUsd,
    turnId,
  )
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
    simulated: row.simulated === 1,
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
    simulated?: boolean
  },
): ApprovalViewRow {
  const now = new Date().toISOString()
  run(
    db,
    `INSERT INTO agent_approvals (id, workspace_id, channel_id, agent_id, turn_id, tool_call_id, title, kind, input, options, status, created_at, simulated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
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
    input.simulated ? 1 : 0,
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
    testMode: boolean
  },
): AgentPromptResult {
  const triggerAuthor = get<UserRow>(db, 'SELECT * FROM users WHERE id = ?', input.trigger.user_id)
  const triggerDto = serializeMessage(db, input.trigger, input.agentId)
  return buildAgentPrompt(db, {
    workspace: input.workspace,
    channel: input.channel,
    agentId: input.agentId,
    agentName: input.agentName,
    trigger: triggerDto,
    triggerAuthorName: triggerAuthor?.name ?? 'Alguien',
    testMode: input.testMode,
  })
}
