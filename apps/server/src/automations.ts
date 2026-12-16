import { randomUUID } from 'node:crypto'
import {
  AUTOMATION_DESCRIPTION_MAX_LENGTH,
  AUTOMATION_MAX_ACTIONS,
  AUTOMATION_MAX_CHAIN_DEPTH,
  AUTOMATION_MAX_RUNS_PER_MINUTE,
  AUTOMATION_NAME_MAX_LENGTH,
  type AutomationAction,
  type AutomationActionConfig,
  type AutomationActionType,
  type AutomationAuditEntry,
  type AutomationPreviewResponse,
  type AutomationPreviewStep,
  type AutomationRule,
  type AutomationRun,
  type AutomationRunStatus,
  type AutomationRunStep,
  type AutomationsOverviewResponse,
  type AutomationTriggerConfig,
  type AutomationTriggerType,
  MESSAGE_MAX_LENGTH,
  type Message,
} from '@nexo/shared'
import type { AgentManager } from './agents/manager.js'
import { all, type Db, get, run } from './db.js'
import { HttpError } from './errors.js'
import { canPostInForum, createForumTopic, type ForumTopicRow, normalizeTags } from './forums.js'
import { addRow, getListDetail, getListRow, type ListDbRow } from './lists.js'
import { createMessage } from './message-service.js'
import type { NotificationEngine } from './notifications.js'
import type { RealtimeHub } from './realtime.js'
import {
  type ChannelRow,
  getChannelById,
  getMembership,
  getUserById,
  isChannelMember,
  messageMentionsUser,
  requireWorkspaceMember,
  toUserSummary,
  type UserRow,
} from './store.js'
import { createDirectChannelRecords } from './workspace-service.js'

const TRIGGER_TYPES = new Set<AutomationTriggerType>([
  'message',
  'forum_topic',
  'forum_reply',
  'list_row_added',
  'list_row_updated',
  'schedule_once',
  'schedule_daily',
])

const ACTION_TYPES = new Set<AutomationActionType>([
  'send_message',
  'create_list_row',
  'create_forum_topic',
  'notify_person',
  'mention_agent',
])

const TRIGGER_LABELS: Record<AutomationTriggerType, string> = {
  message: 'Mensaje publicado',
  forum_topic: 'Tema de foro abierto',
  forum_reply: 'Respuesta en tema de foro',
  list_row_added: 'Fila añadida a una lista',
  list_row_updated: 'Fila actualizada en una lista',
  schedule_once: 'Hora fija',
  schedule_daily: 'Cada día a una hora',
}

const ACTION_LABELS: Record<AutomationActionType, string> = {
  send_message: 'Enviar mensaje',
  create_list_row: 'Crear fila en lista',
  create_forum_topic: 'Abrir tema de foro',
  notify_person: 'Avisar a una persona',
  mention_agent: 'Mencionar a un agente',
}

export interface AutomationRuleInput {
  name: string
  description?: string
  enabled?: boolean
  triggerType: AutomationTriggerType
  triggerConfig?: AutomationTriggerConfig
  actions: Array<{ id?: string; type: AutomationActionType; config?: AutomationActionConfig }>
}

export interface AutomationRuleUpdateInput {
  name?: string
  description?: string
  enabled?: boolean
  triggerType?: AutomationTriggerType
  triggerConfig?: AutomationTriggerConfig
  actions?: Array<{ id?: string; type: AutomationActionType; config?: AutomationActionConfig }>
}

interface RuleRow {
  id: string
  workspace_id: string
  name: string
  description: string
  enabled: number
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
  trigger_type: AutomationTriggerType
  trigger_config: string
  actions: string
  last_fired_at: string | null
  last_schedule_key: string | null
}

interface RunRow {
  id: string
  workspace_id: string
  rule_id: string
  rule_name: string
  status: AutomationRunStatus
  trigger_summary: string
  trigger_data: string
  steps: string
  error: string | null
  started_at: string
  finished_at: string
}

interface AuditRow {
  id: string
  workspace_id: string
  rule_id: string | null
  actor_id: string | null
  actor_name: string | null
  type: string
  summary: string
  data: string | null
  created_at: string
}

interface TriggerEvent {
  type: AutomationTriggerType
  workspaceId: string
  channelId: string | null
  triggerSummary: string
  data: Record<string, string>
  scheduleKey?: string | null
}

export interface AutomationEngineOptions {
  now?: () => Date
  notifications?: NotificationEngine
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es')
}

function hashtags(content: string): string[] {
  const tags: string[] = []
  for (const match of content.matchAll(/#([\p{L}\p{N}_-]+)/gu)) {
    if (match[1]) tags.push(match[1])
  }
  return tags
}

function hasTag(content: string, tag: string): boolean {
  const target = fold(tag.replace(/^#+/, '').trim())
  if (!target) return false
  return hashtags(content).some((candidate) => fold(candidate) === target)
}

function normalizeTag(raw: string): string {
  const tag = raw.trim().replace(/^#+/, '').trim()
  if (!tag) throw new HttpError(400, 'Escribe una etiqueta para el disparador.')
  if (tag.length > 40) throw new HttpError(400, 'La etiqueta puede tener hasta 40 caracteres.')
  if (!/^[\p{L}\p{N}_-]+$/u.test(tag)) {
    throw new HttpError(
      400,
      'La etiqueta solo puede tener letras, números, guiones y guiones bajos.',
    )
  }
  return tag
}

function normalizeTimeZone(raw: string | undefined): string {
  const timeZone = raw?.trim() || 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date())
  } catch {
    throw new HttpError(400, 'La zona horaria no es válida.')
  }
  return timeZone
}

function parseTime(raw: string | undefined): number {
  const value = (raw ?? '').trim()
  const match = value.match(/^([01]\d|2[0-3]):([0-5]\d)$/)
  if (!match?.[1] || !match[2]) {
    throw new HttpError(400, 'Escribe una hora válida con formato HH:MM.')
  }
  return Number(match[1]) * 60 + Number(match[2])
}

function localParts(date: Date, timeZone: string): { dateKey: string; minutes: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(date)
  const values: Record<string, string> = {}
  for (const part of parts) values[part.type] = part.value
  return {
    dateKey: `${values.year ?? '0000'}-${values.month ?? '00'}-${values.day ?? '00'}`,
    minutes: Number(values.hour ?? '0') * 60 + Number(values.minute ?? '0'),
  }
}

function renderTemplate(template: string, data: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) =>
    key in data ? (data[key] ?? '') : match,
  )
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function excerpt(value: string, max = 120): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function parseTriggerConfig(raw: string): AutomationTriggerConfig {
  return parseJson<AutomationTriggerConfig>(raw, {})
}

function parseActions(raw: string): AutomationAction[] {
  const parsed = parseJson<unknown>(raw, [])
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item): item is AutomationAction => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: typeof item.id === 'string' ? item.id : randomUUID(),
      type: item.type,
      config: item.config && typeof item.config === 'object' ? item.config : {},
    }))
}

function parseSteps(raw: string): AutomationRunStep[] {
  const parsed = parseJson<unknown>(raw, [])
  return Array.isArray(parsed) ? (parsed as AutomationRunStep[]) : []
}

function parseStringRecord(raw: string): Record<string, string> {
  const parsed = parseJson<unknown>(raw, {})
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string') result[key] = value
  }
  return result
}

function errorMessage(error: unknown): string {
  if (error instanceof HttpError) return error.message
  if (error instanceof Error) return error.message
  return 'No se pudo completar la acción.'
}

function serializeRule(db: Db, row: RuleRow): AutomationRule {
  const createdBy = getUserById(db, row.created_by)
  const updatedBy = row.updated_by ? getUserById(db, row.updated_by) : undefined
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    enabled: row.enabled === 1,
    createdBy: createdBy ? toUserSummary(createdBy) : null,
    updatedBy: updatedBy ? toUserSummary(updatedBy) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    triggerType: row.trigger_type,
    triggerConfig: parseTriggerConfig(row.trigger_config),
    actions: parseActions(row.actions),
    lastFiredAt: row.last_fired_at,
    lastScheduleKey: row.last_schedule_key,
  }
}

function serializeRun(row: RunRow): AutomationRun {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    ruleId: row.rule_id,
    ruleName: row.rule_name,
    status: row.status,
    triggerSummary: row.trigger_summary,
    triggerData: parseStringRecord(row.trigger_data),
    steps: parseSteps(row.steps),
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }
}

function serializeAudit(row: AuditRow): AutomationAuditEntry {
  const data = parseJson<Record<string, unknown> | null>(row.data, null)
  const ruleName =
    data && typeof data.ruleName === 'string' && data.ruleName.trim() ? data.ruleName : null
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    ruleId: row.rule_id,
    ruleName,
    actorId: row.actor_id,
    actorName: row.actor_name ?? 'Sistema',
    type: row.type,
    summary: row.summary,
    data,
    createdAt: row.created_at,
  }
}

function normalizeActionTags(input: string[] | undefined): string[] {
  if (!input) return []
  return normalizeTags(input)
}

function actionSummaryLabel(action: AutomationAction): string {
  return ACTION_LABELS[action.type] ?? action.type
}

export class AutomationEngine {
  private readonly db: Db
  private readonly hub: RealtimeHub
  private readonly agents: AgentManager
  private readonly now: () => Date
  private readonly notifications: NotificationEngine | undefined

  constructor(
    db: Db,
    hub: RealtimeHub,
    agents: AgentManager,
    options: AutomationEngineOptions = {},
  ) {
    this.db = db
    this.hub = hub
    this.agents = agents
    this.now = options.now ?? (() => new Date())
    this.notifications = options.notifications
  }

  // --- Reglas ---------------------------------------------------------------

  listOverview(workspaceId: string, viewerId: string): AutomationsOverviewResponse {
    const membership = requireWorkspaceMember(this.db, workspaceId, viewerId)
    const admin = membership.role === 'owner' || membership.role === 'admin'
    const rules = all<RuleRow>(
      this.db,
      'SELECT * FROM automation_rules WHERE workspace_id = ? ORDER BY updated_at DESC, created_at DESC',
      workspaceId,
    )
      .filter((row) => admin || this.canViewerSeeRule(row, viewerId))
      .map((row) => serializeRule(this.db, row))
    const runs = this.listRunsInternal(workspaceId, null, viewerId, admin, 100)
    const audit = this.listAuditInternal(workspaceId, viewerId, admin, 100)
    return {
      rules,
      runs,
      audit,
      limits: {
        maxRunsPerMinute: AUTOMATION_MAX_RUNS_PER_MINUTE,
        maxChainDepth: AUTOMATION_MAX_CHAIN_DEPTH,
        maxActions: AUTOMATION_MAX_ACTIONS,
      },
    }
  }

  listRuns(workspaceId: string, ruleId: string, viewerId: string, limit = 50): AutomationRun[] {
    const membership = requireWorkspaceMember(this.db, workspaceId, viewerId)
    const admin = membership.role === 'owner' || membership.role === 'admin'
    const rule = this.getRuleRow(workspaceId, ruleId)
    if (!rule) throw new HttpError(404, 'Regla de automatización no encontrada.')
    if (!admin && !this.canViewerSeeRule(rule, viewerId)) {
      throw new HttpError(404, 'Regla de automatización no encontrada.')
    }
    return this.listRunsInternal(workspaceId, ruleId, viewerId, admin, limit)
  }

  createRule(actor: UserRow, workspaceId: string, input: AutomationRuleInput): AutomationRule {
    this.requireAdmin(workspaceId, actor.id)
    const normalized = this.validateRuleInput(actor, workspaceId, input)
    const id = randomUUID()
    const now = this.now().toISOString()
    const lastScheduleKey = this.initialScheduleKey(
      normalized.triggerType,
      normalized.triggerConfig,
      this.now(),
    )
    run(
      this.db,
      `INSERT INTO automation_rules
         (id, workspace_id, name, description, enabled, created_by, updated_by, created_at, updated_at,
          trigger_type, trigger_config, actions, last_fired_at, last_schedule_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      id,
      workspaceId,
      normalized.name,
      normalized.description,
      normalized.enabled ? 1 : 0,
      actor.id,
      actor.id,
      now,
      now,
      normalized.triggerType,
      JSON.stringify(normalized.triggerConfig),
      JSON.stringify(normalized.actions),
      lastScheduleKey,
    )
    this.audit({
      workspaceId,
      ruleId: id,
      actorId: actor.id,
      type: 'rule.created',
      summary: `Regla creada: «${normalized.name}»${normalized.enabled ? ' (activa)' : ' (pausada)'}`,
      data: {
        ruleName: normalized.name,
        triggerType: normalized.triggerType,
        actions: normalized.actions.length,
        enabled: normalized.enabled,
      },
    })
    this.hub.emitToWorkspace(workspaceId, { type: 'automations.refresh' })
    return serializeRule(this.db, this.requireRuleRow(workspaceId, id))
  }

  updateRule(
    actor: UserRow,
    workspaceId: string,
    ruleId: string,
    input: AutomationRuleUpdateInput,
  ): AutomationRule {
    this.requireAdmin(workspaceId, actor.id)
    const existing = this.getRuleRow(workspaceId, ruleId)
    if (!existing) throw new HttpError(404, 'Regla de automatización no encontrada.')
    const merged: AutomationRuleInput = {
      name: input.name ?? existing.name,
      description: input.description ?? existing.description,
      enabled: input.enabled ?? existing.enabled === 1,
      triggerType: input.triggerType ?? existing.trigger_type,
      triggerConfig: input.triggerConfig ?? parseTriggerConfig(existing.trigger_config),
      actions: input.actions ?? parseActions(existing.actions),
    }
    const normalized = this.validateRuleInput(actor, workspaceId, merged, existing)
    const now = this.now().toISOString()
    const triggerChanged =
      normalized.triggerType !== existing.trigger_type ||
      JSON.stringify(normalized.triggerConfig) !==
        JSON.stringify(parseTriggerConfig(existing.trigger_config))
    const lastFiredAt = triggerChanged ? null : existing.last_fired_at
    const lastScheduleKey = triggerChanged
      ? this.initialScheduleKey(normalized.triggerType, normalized.triggerConfig, this.now())
      : existing.last_schedule_key
    run(
      this.db,
      `UPDATE automation_rules
       SET name = ?, description = ?, enabled = ?, updated_by = ?, updated_at = ?,
           trigger_type = ?, trigger_config = ?, actions = ?, last_fired_at = ?, last_schedule_key = ?
       WHERE id = ? AND workspace_id = ?`,
      normalized.name,
      normalized.description,
      normalized.enabled ? 1 : 0,
      actor.id,
      now,
      normalized.triggerType,
      JSON.stringify(normalized.triggerConfig),
      JSON.stringify(normalized.actions),
      lastFiredAt,
      lastScheduleKey,
      ruleId,
      workspaceId,
    )
    this.audit({
      workspaceId,
      ruleId,
      actorId: actor.id,
      type: 'rule.updated',
      summary: `Regla actualizada: «${normalized.name}»`,
      data: {
        ruleName: normalized.name,
        triggerType: normalized.triggerType,
        actions: normalized.actions.length,
        enabled: normalized.enabled,
        triggerChanged,
      },
    })
    this.hub.emitToWorkspace(workspaceId, { type: 'automations.refresh' })
    return serializeRule(this.db, this.requireRuleRow(workspaceId, ruleId))
  }

  setRuleEnabled(
    actor: UserRow,
    workspaceId: string,
    ruleId: string,
    enabled: boolean,
  ): AutomationRule {
    this.requireAdmin(workspaceId, actor.id)
    const existing = this.getRuleRow(workspaceId, ruleId)
    if (!existing) throw new HttpError(404, 'Regla de automatización no encontrada.')
    const now = this.now().toISOString()
    run(
      this.db,
      'UPDATE automation_rules SET enabled = ?, updated_by = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      enabled ? 1 : 0,
      actor.id,
      now,
      ruleId,
      workspaceId,
    )
    this.audit({
      workspaceId,
      ruleId,
      actorId: actor.id,
      type: enabled ? 'rule.enabled' : 'rule.paused',
      summary: `${enabled ? 'Regla activada' : 'Regla pausada'}: «${existing.name}»`,
      data: { ruleName: existing.name, enabled },
    })
    this.hub.emitToWorkspace(workspaceId, { type: 'automations.refresh' })
    return serializeRule(this.db, this.requireRuleRow(workspaceId, ruleId))
  }

  duplicateRule(actor: UserRow, workspaceId: string, ruleId: string): AutomationRule {
    this.requireAdmin(workspaceId, actor.id)
    const existing = this.getRuleRow(workspaceId, ruleId)
    if (!existing) throw new HttpError(404, 'Regla de automatización no encontrada.')
    const name = truncate(`${existing.name} (copia)`, AUTOMATION_NAME_MAX_LENGTH)
    const actions = parseActions(existing.actions).map((action) => ({
      ...action,
      id: randomUUID(),
    }))
    const id = randomUUID()
    const now = this.now().toISOString()
    const triggerConfig = parseTriggerConfig(existing.trigger_config)
    const lastScheduleKey = this.initialScheduleKey(
      existing.trigger_type,
      triggerConfig,
      this.now(),
    )
    run(
      this.db,
      `INSERT INTO automation_rules
         (id, workspace_id, name, description, enabled, created_by, updated_by, created_at, updated_at,
          trigger_type, trigger_config, actions, last_fired_at, last_schedule_key)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      id,
      workspaceId,
      name,
      existing.description,
      actor.id,
      actor.id,
      now,
      now,
      existing.trigger_type,
      existing.trigger_config,
      JSON.stringify(actions),
      lastScheduleKey,
    )
    this.audit({
      workspaceId,
      ruleId: id,
      actorId: actor.id,
      type: 'rule.duplicated',
      summary: `Regla duplicada: «${existing.name}» → «${name}»`,
      data: { ruleName: name, sourceRuleId: ruleId, sourceRuleName: existing.name },
    })
    this.hub.emitToWorkspace(workspaceId, { type: 'automations.refresh' })
    return serializeRule(this.db, this.requireRuleRow(workspaceId, id))
  }

  deleteRule(actor: UserRow, workspaceId: string, ruleId: string): void {
    this.requireAdmin(workspaceId, actor.id)
    const existing = this.getRuleRow(workspaceId, ruleId)
    if (!existing) throw new HttpError(404, 'Regla de automatización no encontrada.')
    run(
      this.db,
      'DELETE FROM automation_rules WHERE id = ? AND workspace_id = ?',
      ruleId,
      workspaceId,
    )
    this.audit({
      workspaceId,
      ruleId,
      actorId: actor.id,
      type: 'rule.deleted',
      summary: `Regla eliminada: «${existing.name}»`,
      data: { ruleName: existing.name, triggerType: existing.trigger_type },
    })
    this.hub.emitToWorkspace(workspaceId, { type: 'automations.refresh' })
  }

  previewRule(
    actor: UserRow,
    workspaceId: string,
    input: AutomationRuleInput & { ruleId?: string },
  ): AutomationPreviewResponse {
    this.requireAdmin(workspaceId, actor.id)
    const existing = input.ruleId ? this.getRuleRow(workspaceId, input.ruleId) : undefined
    const normalized = this.validateRuleInput(actor, workspaceId, input, existing)
    const sample = this.sampleTriggerData(actor, normalized.triggerType, normalized.triggerConfig)
    const warnings: string[] = []
    const steps: AutomationPreviewStep[] = normalized.actions.map((action) => {
      const preview = this.previewAction(actor, action, sample)
      warnings.push(...preview.warnings)
      return preview
    })
    this.audit({
      workspaceId,
      ruleId: existing?.id ?? null,
      actorId: actor.id,
      type: 'rule.previewed',
      summary: `Vista previa de la regla «${normalized.name}»`,
      data: {
        ruleName: normalized.name,
        triggerType: normalized.triggerType,
        actions: steps.length,
      },
    })
    return { steps, sample, valid: true, warnings: [...new Set(warnings)] }
  }

  // --- Disparadores ---------------------------------------------------------

  onMessageCreated(input: {
    channel: ChannelRow
    message: Message
    author: UserRow
    chain?: string[]
  }): void {
    if (input.author.is_agent === 1) return
    if (input.channel.kind === 'dm' || input.channel.channel_type === 'forum') return
    const chain = input.chain ?? []
    const rules = this.enabledRules(input.channel.workspace_id, 'message')
    for (const rule of rules) {
      const config = parseTriggerConfig(rule.trigger_config)
      if (!this.matchesMessage(config, input.channel, input.message)) continue
      const trigger = this.messageTrigger(input.channel, input.message, input.author)
      this.executeRule(rule, trigger, chain)
    }
  }

  onForumTopicCreated(input: {
    channel: ChannelRow
    topic: ForumTopicRow
    message: Message
    authorId: string
    chain?: string[]
  }): void {
    const chain = input.chain ?? []
    const author = getUserById(this.db, input.authorId)
    const rules = this.enabledRules(input.channel.workspace_id, 'forum_topic')
    for (const rule of rules) {
      const config = parseTriggerConfig(rule.trigger_config)
      if (config.channelId && config.channelId !== input.channel.id) continue
      const trigger = this.forumTopicTrigger(input.channel, input.topic, input.message, author)
      this.executeRule(rule, trigger, chain)
    }
  }

  onForumReplyCreated(input: {
    channel: ChannelRow
    topic: ForumTopicRow
    message: Message
    author: UserRow
    chain?: string[]
  }): void {
    const chain = input.chain ?? []
    const rules = this.enabledRules(input.channel.workspace_id, 'forum_reply')
    for (const rule of rules) {
      const config = parseTriggerConfig(rule.trigger_config)
      if (config.channelId && config.channelId !== input.channel.id) continue
      const trigger = this.forumReplyTrigger(
        input.channel,
        input.topic,
        input.message,
        input.author,
      )
      this.executeRule(rule, trigger, chain)
    }
  }

  onListRowAdded(input: {
    list: ListDbRow
    row: { id: string; cells: Record<string, string>; updatedAt: string }
    actorId: string
    chain?: string[]
  }): void {
    this.dispatchListRow(input, 'list_row_added')
  }

  onListRowUpdated(input: {
    list: ListDbRow
    row: { id: string; cells: Record<string, string>; updatedAt: string }
    actorId: string
    chain?: string[]
  }): void {
    this.dispatchListRow(input, 'list_row_updated')
  }

  private dispatchListRow(
    input: {
      list: ListDbRow
      row: { id: string; cells: Record<string, string>; updatedAt: string }
      actorId: string
      chain?: string[]
    },
    type: 'list_row_added' | 'list_row_updated',
  ): void {
    const chain = input.chain ?? []
    const rules = this.enabledRules(input.list.workspace_id, type)
    if (rules.length === 0) return
    const channel = getChannelById(this.db, input.list.channel_id)
    const actor = getUserById(this.db, input.actorId)
    const summary = this.rowSummary(input.list.id, input.row.cells)
    for (const rule of rules) {
      const config = parseTriggerConfig(rule.trigger_config)
      if (config.listId && config.listId !== input.list.id) continue
      const trigger: TriggerEvent = {
        type,
        workspaceId: input.list.workspace_id,
        channelId: input.list.channel_id,
        triggerSummary: `${type === 'list_row_added' ? 'Fila añadida' : 'Fila actualizada'} en «${input.list.title}»: ${excerpt(summary)}`,
        data: {
          autor: actor?.name ?? 'Alguien',
          autorId: input.actorId,
          canal: channel ? `#${channel.name}` : 'Canal',
          canalId: input.list.channel_id,
          texto: summary,
          enlace: `/lists/${input.list.id}`,
          titulo: input.list.title,
          lista: input.list.title,
          fila: summary,
          listaId: input.list.id,
          filaId: input.row.id,
          fecha: input.row.updatedAt,
          disparador: TRIGGER_LABELS[type],
        },
      }
      this.executeRule(rule, trigger, chain)
    }
  }

  tick(): void {
    const now = this.now()
    const rules = all<RuleRow>(
      this.db,
      `SELECT * FROM automation_rules
       WHERE enabled = 1 AND trigger_type IN ('schedule_once', 'schedule_daily')`,
    )
    for (const rule of rules) {
      try {
        const config = parseTriggerConfig(rule.trigger_config)
        if (rule.trigger_type === 'schedule_once') {
          if (rule.last_fired_at) continue
          const at = config.at ? new Date(config.at) : null
          if (!at || Number.isNaN(at.getTime()) || now.getTime() < at.getTime()) continue
          run(
            this.db,
            'UPDATE automation_rules SET last_fired_at = ? WHERE id = ?',
            now.toISOString(),
            rule.id,
          )
          this.executeRule(rule, this.scheduleTrigger(rule, config, now, null), [])
          continue
        }
        const timeZone = normalizeTimeZone(config.timezone)
        const targetMinutes = parseTime(config.time)
        const parts = localParts(now, timeZone)
        if (parts.minutes < targetMinutes) continue
        if (rule.last_schedule_key === parts.dateKey) continue
        run(
          this.db,
          'UPDATE automation_rules SET last_schedule_key = ? WHERE id = ?',
          parts.dateKey,
          rule.id,
        )
        this.executeRule(rule, this.scheduleTrigger(rule, config, now, parts.dateKey), [])
      } catch (error) {
        this.audit({
          workspaceId: rule.workspace_id,
          ruleId: rule.id,
          actorId: rule.created_by,
          type: 'run.error',
          summary: `Error al programar «${rule.name}»: ${errorMessage(error)}`,
          data: { ruleName: rule.name, error: errorMessage(error) },
        })
      }
    }
  }

  // --- Ejecución ------------------------------------------------------------

  private executeRule(rule: RuleRow, trigger: TriggerEvent, chain: string[]): AutomationRun {
    if (chain.includes(rule.id)) {
      return this.recordSkippedRun(
        rule,
        trigger,
        chain,
        'Bucle evitado: la regla ya se ejecutó en esta cadena.',
        'run.loop_blocked',
      )
    }
    if (chain.length >= AUTOMATION_MAX_CHAIN_DEPTH) {
      return this.recordSkippedRun(
        rule,
        trigger,
        chain,
        `Límite de ${AUTOMATION_MAX_CHAIN_DEPTH} reglas encadenadas alcanzado.`,
        'run.chain_limit',
      )
    }
    const cutoff = new Date(this.now().getTime() - 60_000).toISOString()
    const recent =
      get<{ count: number }>(
        this.db,
        `SELECT COUNT(*) AS count FROM automation_runs
         WHERE rule_id = ? AND status IN ('success', 'partial', 'failed') AND started_at >= ?`,
        rule.id,
        cutoff,
      )?.count ?? 0
    if (recent >= AUTOMATION_MAX_RUNS_PER_MINUTE) {
      return this.recordSkippedRun(
        rule,
        trigger,
        chain,
        `Límite de ${AUTOMATION_MAX_RUNS_PER_MINUTE} ejecuciones por minuto alcanzado.`,
        'run.rate_limited',
      )
    }

    const startedAt = this.now().toISOString()
    const chainNext = [...chain, rule.id]
    const actor = getUserById(this.db, rule.created_by)
    const actions = parseActions(rule.actions)
    const steps: AutomationRunStep[] = []
    if (!actor) {
      steps.push({
        actionId: 'rule',
        type: actions[0]?.type ?? 'send_message',
        status: 'failed',
        summary: 'No se pudo ejecutar la regla',
        error: 'La persona que creó la regla ya no existe.',
        targetId: null,
        targetUrl: null,
      })
    } else {
      for (const action of actions) {
        try {
          steps.push(this.executeAction(rule, action, trigger, chainNext, actor))
        } catch (error) {
          steps.push({
            actionId: action.id,
            type: action.type,
            status: 'failed',
            summary: actionSummaryLabel(action),
            error: truncate(errorMessage(error), 300),
            targetId: null,
            targetUrl: null,
          })
        }
      }
    }
    const failed = steps.filter((step) => step.status === 'failed')
    const succeeded = steps.filter((step) => step.status === 'success')
    const status: AutomationRunStatus =
      steps.length === 0
        ? 'failed'
        : failed.length === 0
          ? 'success'
          : succeeded.length > 0
            ? 'partial'
            : 'failed'
    const error =
      failed.length > 0
        ? truncate(
            failed
              .map((step) => step.error)
              .filter(Boolean)
              .join(' · '),
            500,
          )
        : null
    const finishedAt = this.now().toISOString()
    const runId = randomUUID()
    run(
      this.db,
      `INSERT INTO automation_runs
         (id, workspace_id, rule_id, rule_name, status, trigger_summary, trigger_data, steps, error, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      runId,
      rule.workspace_id,
      rule.id,
      rule.name,
      status,
      trigger.triggerSummary,
      JSON.stringify(trigger.data),
      JSON.stringify(steps),
      error,
      startedAt,
      finishedAt,
    )
    run(this.db, 'UPDATE automation_rules SET last_fired_at = ? WHERE id = ?', finishedAt, rule.id)
    this.audit({
      workspaceId: rule.workspace_id,
      ruleId: rule.id,
      actorId: rule.created_by,
      type: 'run.completed',
      summary: `Regla «${rule.name}»: ${status === 'success' ? 'correcta' : status === 'partial' ? 'parcial' : 'fallida'} (${steps.length} ${steps.length === 1 ? 'acción' : 'acciones'})`,
      data: {
        ruleName: rule.name,
        runId,
        status,
        triggerType: trigger.type,
        triggerSummary: trigger.triggerSummary,
        channelId: trigger.channelId,
        steps: steps.map((step) => ({
          type: step.type,
          status: step.status,
          error: step.error,
        })),
        chain: chainNext,
      },
      createdAt: finishedAt,
    })
    this.hub.emitToWorkspace(rule.workspace_id, { type: 'automations.refresh' })
    return this.getRun(runId)
  }

  private recordSkippedRun(
    rule: RuleRow,
    trigger: TriggerEvent,
    chain: string[],
    error: string,
    auditType: string,
  ): AutomationRun {
    const now = this.now().toISOString()
    const runId = randomUUID()
    run(
      this.db,
      `INSERT INTO automation_runs
         (id, workspace_id, rule_id, rule_name, status, trigger_summary, trigger_data, steps, error, started_at, finished_at)
       VALUES (?, ?, ?, ?, 'skipped', ?, ?, '[]', ?, ?, ?)`,
      runId,
      rule.workspace_id,
      rule.id,
      rule.name,
      trigger.triggerSummary,
      JSON.stringify(trigger.data),
      error,
      now,
      now,
    )
    this.audit({
      workspaceId: rule.workspace_id,
      ruleId: rule.id,
      actorId: rule.created_by,
      type: auditType,
      summary: `Regla «${rule.name}» omitida: ${error}`,
      data: {
        ruleName: rule.name,
        runId,
        triggerType: trigger.type,
        triggerSummary: trigger.triggerSummary,
        channelId: trigger.channelId,
        chain,
        error,
      },
      createdAt: now,
    })
    this.hub.emitToWorkspace(rule.workspace_id, { type: 'automations.refresh' })
    return this.getRun(runId)
  }

  private executeAction(
    rule: RuleRow,
    action: AutomationAction,
    trigger: TriggerEvent,
    chain: string[],
    actor: UserRow,
  ): AutomationRunStep {
    const config = action.config
    const data = trigger.data
    const automation = { ruleId: rule.id, chain }
    if (action.type === 'send_message') {
      const channel = this.requireActionChannel(
        config.channelId,
        rule.workspace_id,
        actor.id,
        'chat',
      )
      const content = truncate(renderTemplate(config.text ?? '', data).trim(), MESSAGE_MAX_LENGTH)
      if (!content) throw new HttpError(400, 'El mensaje de la acción está vacío.')
      const result = createMessage(
        this.db,
        this.hub,
        this.agents,
        {
          channelId: channel.id,
          user: actor,
          content,
          automation,
        },
        this,
        this.notifications,
      )
      return {
        actionId: action.id,
        type: action.type,
        status: 'success',
        summary: `Mensaje enviado a #${channel.name}`,
        error: null,
        targetId: result.message.id,
        targetUrl: `/m/${result.message.id}`,
      }
    }
    if (action.type === 'create_list_row') {
      const list = this.requireActionList(config.listId, rule.workspace_id, actor.id)
      const cells: Record<string, string> = {}
      for (const [columnId, template] of Object.entries(config.cells ?? {})) {
        cells[columnId] = truncate(renderTemplate(template, data), 500)
      }
      const dueDate = config.dueDate ? truncate(renderTemplate(config.dueDate, data), 10) : null
      const detail = addRow(this.db, list.id, actor.id, { cells, dueDate: dueDate || null })
      const row = detail.rows[detail.rows.length - 1]
      if (!row) throw new HttpError(500, 'No se pudo crear la fila.')
      this.onListRowAdded({ list, row, actorId: actor.id, chain })
      return {
        actionId: action.id,
        type: action.type,
        status: 'success',
        summary: `Fila creada en «${list.title}»`,
        error: null,
        targetId: row.id,
        targetUrl: `/lists/${list.id}`,
      }
    }
    if (action.type === 'create_forum_topic') {
      const channel = this.requireActionChannel(
        config.forumChannelId,
        rule.workspace_id,
        actor.id,
        'forum',
      )
      const title = truncate(renderTemplate(config.title ?? '', data).trim(), 140)
      const content = truncate(
        renderTemplate(config.content ?? '', data).trim(),
        MESSAGE_MAX_LENGTH,
      )
      if (!title) throw new HttpError(400, 'El tema necesita un título.')
      if (!content) throw new HttpError(400, 'El tema necesita contenido.')
      const result = createForumTopic(
        this.db,
        channel,
        actor.id,
        {
          title,
          content,
          tags: config.tags ?? [],
          automation,
        },
        this,
        this.notifications,
      )
      try {
        this.agents.onHumanMessage({ channel, message: result.message })
      } catch {
        // Un agente no debe bloquear la acción.
      }
      return {
        actionId: action.id,
        type: action.type,
        status: 'success',
        summary: `Tema «${title}» abierto en #${channel.name}`,
        error: null,
        targetId: result.topic.id,
        targetUrl: `/forum/topics/${result.topic.id}`,
      }
    }
    if (action.type === 'notify_person') {
      const target = this.requireHumanMember(config.userId, rule.workspace_id)
      if (target.id === actor.id) {
        throw new HttpError(400, 'Elige a otra persona para recibir el aviso.')
      }
      const text = truncate(renderTemplate(config.text ?? '', data).trim(), MESSAGE_MAX_LENGTH)
      if (!text) throw new HttpError(400, 'El aviso está vacío.')
      const dmKey = [actor.id, target.id].sort().join(':')
      let dm = get<ChannelRow>(this.db, 'SELECT * FROM channels WHERE dm_key = ?', dmKey)
      if (!dm) {
        dm = createDirectChannelRecords(this.db, rule.workspace_id, actor.id, target.id)
        this.hub.emitToUsers([actor.id, target.id], { type: 'workspace.refresh' })
      }
      const result = createMessage(
        this.db,
        this.hub,
        this.agents,
        {
          channelId: dm.id,
          user: actor,
          content: text,
          automation,
        },
        this,
        this.notifications,
      )
      this.hub.emitToUsers([target.id], {
        type: 'automation.notification',
        ruleId: rule.id,
        ruleName: rule.name,
        text,
        channelId: dm.id,
      })
      this.hub.emitToUsers([target.id], { type: 'workspace.refresh' })
      return {
        actionId: action.id,
        type: action.type,
        status: 'success',
        summary: `Aviso enviado a ${target.name}`,
        error: null,
        targetId: result.message.id,
        targetUrl: `/m/${result.message.id}`,
      }
    }
    if (action.type === 'mention_agent') {
      const agent = this.requireAgent(config.agentId, rule.workspace_id)
      const channel = this.requireActionChannel(
        config.channelId,
        rule.workspace_id,
        actor.id,
        'chat',
      )
      if (!isChannelMember(this.db, channel.id, agent.id)) {
        throw new HttpError(400, 'El agente no pertenece al canal de destino.')
      }
      let content = truncate(renderTemplate(config.text ?? '', data).trim(), MESSAGE_MAX_LENGTH)
      if (!content) throw new HttpError(400, 'Escribe el contexto para el agente.')
      if (!messageMentionsUser(content, agent.name)) {
        content = truncate(`${content} @${agent.name}`, MESSAGE_MAX_LENGTH)
      }
      const result = createMessage(
        this.db,
        this.hub,
        this.agents,
        {
          channelId: channel.id,
          user: actor,
          content,
          automation,
        },
        this,
        this.notifications,
      )
      return {
        actionId: action.id,
        type: action.type,
        status: 'success',
        summary: `Mención a ${agent.name} publicada en #${channel.name}`,
        error: null,
        targetId: result.message.id,
        targetUrl: `/m/${result.message.id}`,
      }
    }
    throw new HttpError(400, 'Tipo de acción no válido.')
  }

  // --- Validación -----------------------------------------------------------

  private validateRuleInput(
    actor: UserRow,
    workspaceId: string,
    input: AutomationRuleInput,
    existing?: RuleRow,
  ): {
    name: string
    description: string
    enabled: boolean
    triggerType: AutomationTriggerType
    triggerConfig: AutomationTriggerConfig
    actions: AutomationAction[]
  } {
    const name = (input.name ?? '').trim()
    if (!name) throw new HttpError(400, 'Escribe un nombre para la regla.')
    if (name.length > AUTOMATION_NAME_MAX_LENGTH) {
      throw new HttpError(
        400,
        `El nombre puede tener hasta ${AUTOMATION_NAME_MAX_LENGTH} caracteres.`,
      )
    }
    const description = (input.description ?? '').trim()
    if (description.length > AUTOMATION_DESCRIPTION_MAX_LENGTH) {
      throw new HttpError(
        400,
        `La descripción puede tener hasta ${AUTOMATION_DESCRIPTION_MAX_LENGTH} caracteres.`,
      )
    }
    if (!TRIGGER_TYPES.has(input.triggerType)) {
      throw new HttpError(400, 'Elige un disparador válido.')
    }
    const triggerConfig = this.validateTriggerConfig(
      actor,
      workspaceId,
      input.triggerType,
      input.triggerConfig ?? {},
      existing,
    )
    const rawActions = input.actions ?? []
    if (!Array.isArray(rawActions) || rawActions.length === 0) {
      throw new HttpError(400, 'Añade al menos una acción a la regla.')
    }
    if (rawActions.length > AUTOMATION_MAX_ACTIONS) {
      throw new HttpError(400, `Puedes encadenar hasta ${AUTOMATION_MAX_ACTIONS} acciones.`)
    }
    const seenIds = new Set<string>()
    const actions: AutomationAction[] = rawActions.map((raw) => {
      if (!ACTION_TYPES.has(raw.type)) throw new HttpError(400, 'Elige una acción válida.')
      let id =
        typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : randomUUID()
      if (seenIds.has(id)) id = randomUUID()
      seenIds.add(id)
      return {
        id,
        type: raw.type,
        config: this.validateActionConfig(actor, workspaceId, raw.type, raw.config ?? {}),
      }
    })
    return {
      name,
      description,
      enabled: input.enabled ?? (existing ? existing.enabled === 1 : false),
      triggerType: input.triggerType,
      triggerConfig,
      actions,
    }
  }

  private validateTriggerConfig(
    actor: UserRow,
    workspaceId: string,
    type: AutomationTriggerType,
    raw: AutomationTriggerConfig,
    existing?: RuleRow,
  ): AutomationTriggerConfig {
    if (type === 'message') {
      const channelId = raw.channelId?.trim() || null
      if (channelId) this.requireActionChannel(channelId, workspaceId, actor.id, 'chat')
      const contains = raw.contains?.trim() ?? ''
      if (contains.length > 200) {
        throw new HttpError(400, 'La palabra clave puede tener hasta 200 caracteres.')
      }
      const authorId = raw.authorId?.trim() || null
      if (authorId) this.requireHumanMember(authorId, workspaceId)
      const tag = raw.tag?.trim() ? normalizeTag(raw.tag) : ''
      if (!contains && !authorId && !tag) {
        throw new HttpError(
          400,
          'Añade al menos una condición: palabra clave, persona o etiqueta (#etiqueta).',
        )
      }
      return {
        ...(channelId ? { channelId } : {}),
        ...(contains ? { contains } : {}),
        ...(authorId ? { authorId } : {}),
        ...(tag ? { tag } : {}),
      }
    }
    if (type === 'forum_topic' || type === 'forum_reply') {
      const channelId = raw.channelId?.trim() || null
      if (channelId) this.requireActionChannel(channelId, workspaceId, actor.id, 'forum')
      return channelId ? { channelId } : {}
    }
    if (type === 'list_row_added' || type === 'list_row_updated') {
      const listId = raw.listId?.trim() || null
      if (listId) this.requireActionList(listId, workspaceId, actor.id)
      return listId ? { listId } : {}
    }
    if (type === 'schedule_once') {
      const value = raw.at?.trim() ?? ''
      const date = new Date(value)
      if (!value || Number.isNaN(date.getTime())) {
        throw new HttpError(400, 'La hora fija no tiene una fecha válida.')
      }
      const existingAt = existing ? parseTriggerConfig(existing.trigger_config).at : undefined
      const sameAsExisting =
        existingAt !== undefined && new Date(existingAt).getTime() === date.getTime()
      if (date.getTime() <= this.now().getTime() && !sameAsExisting) {
        throw new HttpError(400, 'La hora fija debe estar en el futuro.')
      }
      return { at: date.toISOString() }
    }
    const time = raw.time?.trim() ?? ''
    parseTime(time)
    const timezone = normalizeTimeZone(raw.timezone)
    return { time, timezone }
  }

  private validateActionConfig(
    actor: UserRow,
    workspaceId: string,
    type: AutomationActionType,
    raw: AutomationActionConfig,
  ): AutomationActionConfig {
    if (type === 'send_message') {
      const channelId = raw.channelId?.trim() ?? ''
      if (!channelId) throw new HttpError(400, 'Elige el canal de destino del mensaje.')
      this.requireActionChannel(channelId, workspaceId, actor.id, 'chat')
      const text = (raw.text ?? '').trim()
      if (!text) throw new HttpError(400, 'Escribe el texto del mensaje.')
      if (text.length > MESSAGE_MAX_LENGTH) {
        throw new HttpError(400, `El mensaje no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`)
      }
      return { channelId, text }
    }
    if (type === 'create_list_row') {
      const listId = raw.listId?.trim() ?? ''
      if (!listId) throw new HttpError(400, 'Elige la lista de destino.')
      const list = this.requireActionList(listId, workspaceId, actor.id)
      const detail = getListDetail(this.db, list.id, actor.id)
      const columnIds = new Set(detail.columns.map((column) => column.id))
      const cells: Record<string, string> = {}
      for (const [columnId, value] of Object.entries(raw.cells ?? {})) {
        if (!columnIds.has(columnId)) {
          throw new HttpError(400, 'Una columna de la acción no pertenece a la lista elegida.')
        }
        const text = String(value ?? '').trim()
        if (text.length > 500) {
          throw new HttpError(400, 'Cada celda puede tener hasta 500 caracteres.')
        }
        if (text) cells[columnId] = text
      }
      const dueDate = (raw.dueDate ?? '').trim()
      if (dueDate.length > 20) throw new HttpError(400, 'El vencimiento no es válido.')
      if (Object.keys(cells).length === 0 && !dueDate) {
        throw new HttpError(400, 'Rellena al menos una celda o el vencimiento de la fila.')
      }
      return {
        listId,
        ...(Object.keys(cells).length > 0 ? { cells } : {}),
        ...(dueDate ? { dueDate } : {}),
      }
    }
    if (type === 'create_forum_topic') {
      const forumChannelId = raw.forumChannelId?.trim() ?? ''
      if (!forumChannelId) throw new HttpError(400, 'Elige el foro de destino.')
      const channel = this.requireActionChannel(forumChannelId, workspaceId, actor.id, 'forum')
      if (!canPostInForum(this.db, channel, actor.id)) {
        throw new HttpError(403, 'No puedes publicar temas en ese foro.')
      }
      const title = (raw.title ?? '').trim()
      if (!title) throw new HttpError(400, 'Escribe el título del tema.')
      if (title.length > 140) throw new HttpError(400, 'El título no puede superar 140 caracteres.')
      const content = (raw.content ?? '').trim()
      if (!content) throw new HttpError(400, 'Escribe el contenido del tema.')
      if (content.length > MESSAGE_MAX_LENGTH) {
        throw new HttpError(400, `El contenido no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`)
      }
      const tags = normalizeActionTags(raw.tags)
      return { forumChannelId, title, content, ...(tags.length > 0 ? { tags } : {}) }
    }
    if (type === 'notify_person') {
      const userId = raw.userId?.trim() ?? ''
      if (!userId) throw new HttpError(400, 'Elige a la persona a la que avisar.')
      const target = this.requireHumanMember(userId, workspaceId)
      if (target.id === actor.id) {
        throw new HttpError(400, 'Elige a otra persona para recibir el aviso.')
      }
      const text = (raw.text ?? '').trim()
      if (!text) throw new HttpError(400, 'Escribe el texto del aviso.')
      if (text.length > MESSAGE_MAX_LENGTH) {
        throw new HttpError(400, `El aviso no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`)
      }
      return { userId, text }
    }
    if (type === 'mention_agent') {
      const agentId = raw.agentId?.trim() ?? ''
      if (!agentId) throw new HttpError(400, 'Elige el agente al que mencionar.')
      const agent = this.requireAgent(agentId, workspaceId)
      const channelId = raw.channelId?.trim() ?? ''
      if (!channelId) throw new HttpError(400, 'Elige el canal donde mencionar al agente.')
      const channel = this.requireActionChannel(channelId, workspaceId, actor.id, 'chat')
      if (!isChannelMember(this.db, channel.id, agent.id)) {
        throw new HttpError(400, 'El agente no pertenece al canal de destino.')
      }
      const text = (raw.text ?? '').trim()
      if (!text) throw new HttpError(400, 'Escribe el contexto para el agente.')
      if (text.length > MESSAGE_MAX_LENGTH) {
        throw new HttpError(400, `El contexto no puede superar ${MESSAGE_MAX_LENGTH} caracteres.`)
      }
      return { agentId, channelId, text }
    }
    throw new HttpError(400, 'Tipo de acción no válido.')
  }

  private requireAdmin(workspaceId: string, userId: string): void {
    const membership = requireWorkspaceMember(this.db, workspaceId, userId)
    if (membership.role !== 'owner' && membership.role !== 'admin') {
      throw new HttpError(
        403,
        'Solo los administradores del espacio pueden gestionar automatizaciones.',
        'FORBIDDEN',
      )
    }
  }

  private requireActionChannel(
    channelId: string | undefined,
    workspaceId: string,
    actorId: string,
    kind: 'chat' | 'forum',
  ): ChannelRow {
    const id = channelId?.trim() ?? ''
    if (!id) throw new HttpError(400, 'Falta el canal de destino.')
    const channel = getChannelById(this.db, id)
    if (!channel || channel.workspace_id !== workspaceId) {
      throw new HttpError(400, 'El canal elegido no existe en este espacio.')
    }
    if (channel.kind === 'dm' || channel.channel_type !== kind) {
      throw new HttpError(
        400,
        kind === 'forum'
          ? 'El canal elegido no es un foro.'
          : 'El canal elegido no es un canal de chat.',
      )
    }
    if (!isChannelMember(this.db, channel.id, actorId)) {
      throw new HttpError(403, 'No tienes acceso al canal elegido.')
    }
    return channel
  }

  private requireActionList(
    listId: string | undefined,
    workspaceId: string,
    actorId: string,
  ): ListDbRow {
    const id = listId?.trim() ?? ''
    if (!id) throw new HttpError(400, 'Falta la lista de destino.')
    const list = getListRow(this.db, id)
    if (!list || list.workspace_id !== workspaceId) {
      throw new HttpError(400, 'La lista elegida no existe en este espacio.')
    }
    if (!isChannelMember(this.db, list.channel_id, actorId)) {
      throw new HttpError(403, 'No tienes acceso a la lista elegida.')
    }
    return list
  }

  private requireHumanMember(userId: string | undefined, workspaceId: string): UserRow {
    const id = userId?.trim() ?? ''
    if (!id) throw new HttpError(400, 'Falta la persona elegida.')
    const user = getUserById(this.db, id)
    if (!user || user.is_agent === 1) {
      throw new HttpError(400, 'La persona elegida no pertenece a este espacio.')
    }
    if (!getMembership(this.db, workspaceId, id)) {
      throw new HttpError(400, 'La persona elegida no pertenece a este espacio.')
    }
    return user
  }

  private requireAgent(agentId: string | undefined, workspaceId: string): UserRow {
    const id = agentId?.trim() ?? ''
    if (!id) throw new HttpError(400, 'Falta el agente elegido.')
    const agent = getUserById(this.db, id)
    if (agent?.is_agent !== 1) {
      throw new HttpError(400, 'El agente elegido no existe en este espacio.')
    }
    const row = get<{ present: number }>(
      this.db,
      'SELECT 1 AS present FROM agents WHERE user_id = ? AND workspace_id = ?',
      id,
      workspaceId,
    )
    if (!row) throw new HttpError(400, 'El agente elegido no existe en este espacio.')
    return agent
  }

  // --- Datos de disparo y vista previa --------------------------------------

  private enabledRules(workspaceId: string, type: AutomationTriggerType): RuleRow[] {
    return all<RuleRow>(
      this.db,
      `SELECT * FROM automation_rules
       WHERE workspace_id = ? AND enabled = 1 AND trigger_type = ?
       ORDER BY created_at ASC`,
      workspaceId,
      type,
    )
  }

  private matchesMessage(
    config: AutomationTriggerConfig,
    channel: ChannelRow,
    message: Message,
  ): boolean {
    if (config.channelId && config.channelId !== channel.id) return false
    if (config.contains) {
      if (!fold(message.content).includes(fold(config.contains))) return false
    }
    if (config.authorId && config.authorId !== message.author.id) return false
    if (config.tag && !hasTag(message.content, config.tag)) return false
    return true
  }

  private messageTrigger(channel: ChannelRow, message: Message, author: UserRow): TriggerEvent {
    return {
      type: 'message',
      workspaceId: channel.workspace_id,
      channelId: channel.id,
      triggerSummary: `Mensaje de ${author.name} en #${channel.name}: ${excerpt(message.content)}`,
      data: {
        autor: author.name,
        autorId: author.id,
        canal: `#${channel.name}`,
        canalId: channel.id,
        texto: message.content,
        enlace: `/m/${message.id}`,
        titulo: '',
        tema: '',
        lista: '',
        fila: '',
        fecha: message.createdAt,
        disparador: TRIGGER_LABELS.message,
        mensajeId: message.id,
      },
    }
  }

  private forumTopicTrigger(
    channel: ChannelRow,
    topic: ForumTopicRow,
    message: Message,
    author: UserRow | undefined,
  ): TriggerEvent {
    const authorName = author?.name ?? 'Alguien'
    return {
      type: 'forum_topic',
      workspaceId: channel.workspace_id,
      channelId: channel.id,
      triggerSummary: `Tema «${topic.title}» abierto por ${authorName} en #${channel.name}`,
      data: {
        autor: authorName,
        autorId: author?.id ?? topic.created_by,
        canal: `#${channel.name}`,
        canalId: channel.id,
        texto: message.content,
        enlace: `/forum/topics/${topic.id}`,
        titulo: topic.title,
        tema: topic.title,
        temaId: topic.id,
        mensajeId: message.id,
        lista: '',
        fila: '',
        fecha: topic.created_at,
        disparador: TRIGGER_LABELS.forum_topic,
      },
    }
  }

  private forumReplyTrigger(
    channel: ChannelRow,
    topic: ForumTopicRow,
    message: Message,
    author: UserRow,
  ): TriggerEvent {
    return {
      type: 'forum_reply',
      workspaceId: channel.workspace_id,
      channelId: channel.id,
      triggerSummary: `Respuesta de ${author.name} en «${topic.title}»: ${excerpt(message.content)}`,
      data: {
        autor: author.name,
        autorId: author.id,
        canal: `#${channel.name}`,
        canalId: channel.id,
        texto: message.content,
        enlace: `/m/${message.id}`,
        titulo: topic.title,
        tema: topic.title,
        temaId: topic.id,
        mensajeId: message.id,
        lista: '',
        fila: '',
        fecha: message.createdAt,
        disparador: TRIGGER_LABELS.forum_reply,
      },
    }
  }

  private scheduleTrigger(
    rule: RuleRow,
    config: AutomationTriggerConfig,
    now: Date,
    scheduleKey: string | null,
  ): TriggerEvent {
    const detail =
      rule.trigger_type === 'schedule_daily'
        ? `${config.time ?? '00:00'} (${config.timezone ?? 'UTC'})`
        : (config.at ?? now.toISOString())
    return {
      type: rule.trigger_type,
      workspaceId: rule.workspace_id,
      channelId: null,
      triggerSummary: `Ejecución programada de «${rule.name}» · ${detail}`,
      scheduleKey,
      data: {
        autor: 'Programación',
        autorId: '',
        canal: 'Nexo',
        canalId: '',
        texto: `Ejecución programada de «${rule.name}» (${detail})`,
        enlace: '',
        titulo: rule.name,
        tema: '',
        lista: '',
        fila: '',
        fecha: now.toISOString(),
        disparador: TRIGGER_LABELS[rule.trigger_type],
        regla: rule.name,
      },
    }
  }

  private rowSummary(listId: string, cells: Record<string, string>): string {
    const columns = all<{ id: string; name: string }>(
      this.db,
      'SELECT id, name FROM list_columns WHERE list_id = ? ORDER BY position ASC, created_at ASC',
      listId,
    )
    const parts = columns
      .map((column) => {
        const value = (cells[column.id] ?? '').trim()
        return value ? `${column.name}: ${value}` : ''
      })
      .filter(Boolean)
    return parts.length > 0 ? parts.join(' · ') : 'Fila sin datos'
  }

  private sampleTriggerData(
    actor: UserRow,
    type: AutomationTriggerType,
    config: AutomationTriggerConfig,
  ): Record<string, string> {
    const channel = config.channelId ? getChannelById(this.db, config.channelId) : undefined
    const list = config.listId ? getListRow(this.db, config.listId) : undefined
    const channelLabel = channel ? `#${channel.name}` : '#general'
    const base: Record<string, string> = {
      autor: actor.name,
      autorId: actor.id,
      canal: channelLabel,
      canalId: channel?.id ?? '',
      texto: 'Mensaje de ejemplo',
      enlace: '/m/ejemplo',
      titulo: '',
      tema: '',
      lista: '',
      fila: '',
      fecha: this.now().toISOString(),
      disparador: TRIGGER_LABELS[type],
      mensajeId: 'ejemplo',
      temaId: '',
      listaId: '',
      filaId: '',
      regla: '',
    }
    if (type === 'message') {
      const pieces = ['Mensaje de ejemplo']
      if (config.contains) pieces.push(`con ${config.contains}`)
      if (config.tag) pieces.push(`#${config.tag}`)
      base.texto = pieces.join(' ')
      return base
    }
    if (type === 'forum_topic' || type === 'forum_reply') {
      base.titulo = 'Tema de ejemplo'
      base.tema = 'Tema de ejemplo'
      base.temaId = 'tema-ejemplo'
      base.texto = type === 'forum_topic' ? 'Contenido inicial del tema.' : 'Respuesta de ejemplo.'
      base.enlace = type === 'forum_topic' ? '/forum/topics/ejemplo' : '/m/ejemplo'
      return base
    }
    if (type === 'list_row_added' || type === 'list_row_updated') {
      const title = list?.title ?? 'Lista de ejemplo'
      base.titulo = title
      base.lista = title
      base.listaId = list?.id ?? 'lista-ejemplo'
      base.fila = 'Elemento: Ejemplo · Estado: Pendiente'
      base.texto = base.fila
      base.enlace = `/lists/${list?.id ?? 'ejemplo'}`
      return base
    }
    base.autor = 'Programación'
    base.autorId = ''
    base.canal = 'Nexo'
    base.canalId = ''
    base.titulo = 'Regla programada'
    base.regla = 'Regla programada'
    base.texto =
      type === 'schedule_daily'
        ? `Ejecución diaria a las ${config.time ?? '09:00'} (${config.timezone ?? 'UTC'})`
        : `Ejecución fija: ${config.at ?? this.now().toISOString()}`
    base.enlace = ''
    return base
  }

  private previewAction(
    actor: UserRow,
    action: AutomationAction,
    data: Record<string, string>,
  ): AutomationPreviewStep {
    const config = action.config
    const warnings: string[] = []
    if (action.type === 'send_message') {
      const channel = config.channelId ? getChannelById(this.db, config.channelId) : undefined
      return {
        actionId: action.id,
        type: action.type,
        label: ACTION_LABELS.send_message,
        summary: truncate(renderTemplate(config.text ?? '', data).trim(), MESSAGE_MAX_LENGTH),
        target: channel ? `#${channel.name}` : 'Canal',
        warnings,
      }
    }
    if (action.type === 'create_list_row') {
      const list = config.listId ? getListRow(this.db, config.listId) : undefined
      const detail = list ? getListDetail(this.db, list.id, actor.id) : null
      const columnName = new Map(detail?.columns.map((column) => [column.id, column.name]) ?? [])
      const parts = Object.entries(config.cells ?? {}).map(([columnId, template]) => {
        const value = truncate(renderTemplate(template, data), 500)
        return `${columnName.get(columnId) ?? 'Columna'}: ${value}`
      })
      const dueDate = config.dueDate ? renderTemplate(config.dueDate, data) : ''
      if (dueDate) parts.push(`Vencimiento: ${dueDate}`)
      return {
        actionId: action.id,
        type: action.type,
        label: ACTION_LABELS.create_list_row,
        summary: parts.join(' · ') || 'Fila vacía',
        target: list ? `Lista «${list.title}»` : 'Lista',
        warnings,
      }
    }
    if (action.type === 'create_forum_topic') {
      const channel = config.forumChannelId
        ? getChannelById(this.db, config.forumChannelId)
        : undefined
      const title = truncate(renderTemplate(config.title ?? '', data).trim(), 140)
      const content = truncate(
        renderTemplate(config.content ?? '', data).trim(),
        MESSAGE_MAX_LENGTH,
      )
      return {
        actionId: action.id,
        type: action.type,
        label: ACTION_LABELS.create_forum_topic,
        summary: `Título: ${title}\n${content}`,
        target: channel ? `Foro #${channel.name}` : 'Foro',
        warnings,
      }
    }
    if (action.type === 'notify_person') {
      const target = config.userId ? getUserById(this.db, config.userId) : undefined
      return {
        actionId: action.id,
        type: action.type,
        label: ACTION_LABELS.notify_person,
        summary: truncate(renderTemplate(config.text ?? '', data).trim(), MESSAGE_MAX_LENGTH),
        target: target ? `Aviso a ${target.name}` : 'Persona',
        warnings,
      }
    }
    const agent = config.agentId ? getUserById(this.db, config.agentId) : undefined
    const channel = config.channelId ? getChannelById(this.db, config.channelId) : undefined
    let content = truncate(renderTemplate(config.text ?? '', data).trim(), MESSAGE_MAX_LENGTH)
    if (agent && !messageMentionsUser(content, agent.name)) {
      content = truncate(`${content} @${agent.name}`, MESSAGE_MAX_LENGTH)
    }
    if (agent && !this.agents.isAgentOnline(agent.id)) {
      warnings.push(
        `El agente ${agent.name} no está conectado ahora mismo; el mensaje quedará publicado y responderá cuando se conecte.`,
      )
    }
    return {
      actionId: action.id,
      type: action.type,
      label: ACTION_LABELS.mention_agent,
      summary: content,
      target: `${agent ? `@${agent.name}` : 'Agente'} en ${channel ? `#${channel.name}` : 'canal'}`,
      warnings,
    }
  }

  // --- Utilidades internas --------------------------------------------------

  private initialScheduleKey(
    type: AutomationTriggerType,
    config: AutomationTriggerConfig,
    now: Date,
  ): string | null {
    if (type !== 'schedule_daily') return null
    try {
      const timeZone = normalizeTimeZone(config.timezone)
      const target = parseTime(config.time)
      const parts = localParts(now, timeZone)
      return parts.minutes >= target ? parts.dateKey : null
    } catch {
      return null
    }
  }

  private getRuleRow(workspaceId: string, ruleId: string): RuleRow | undefined {
    return get<RuleRow>(
      this.db,
      'SELECT * FROM automation_rules WHERE id = ? AND workspace_id = ?',
      ruleId,
      workspaceId,
    )
  }

  private requireRuleRow(workspaceId: string, ruleId: string): RuleRow {
    const row = this.getRuleRow(workspaceId, ruleId)
    if (!row) throw new HttpError(404, 'Regla de automatización no encontrada.')
    return row
  }

  private getRun(runId: string): AutomationRun {
    const row = get<RunRow>(this.db, 'SELECT * FROM automation_runs WHERE id = ?', runId)
    if (!row) throw new HttpError(500, 'No se pudo guardar la ejecución.')
    return serializeRun(row)
  }

  private listRunsInternal(
    workspaceId: string,
    ruleId: string | null,
    viewerId: string,
    admin: boolean,
    limit: number,
  ): AutomationRun[] {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
    const rows = ruleId
      ? all<RunRow>(
          this.db,
          `SELECT * FROM automation_runs WHERE workspace_id = ? AND rule_id = ?
           ORDER BY started_at DESC, rowid DESC LIMIT ?`,
          workspaceId,
          ruleId,
          safeLimit,
        )
      : all<RunRow>(
          this.db,
          `SELECT * FROM automation_runs WHERE workspace_id = ?
           ORDER BY started_at DESC, rowid DESC LIMIT ?`,
          workspaceId,
          safeLimit,
        )
    return rows.filter((row) => admin || this.canViewerSeeRun(row, viewerId)).map(serializeRun)
  }

  private listAuditInternal(
    workspaceId: string,
    viewerId: string,
    admin: boolean,
    limit: number,
  ): AutomationAuditEntry[] {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
    const rows = all<AuditRow>(
      this.db,
      `SELECT au.*, u.name AS actor_name FROM automation_audit au
       LEFT JOIN users u ON u.id = au.actor_id
       WHERE au.workspace_id = ?
       ORDER BY au.created_at DESC, au.rowid DESC LIMIT ?`,
      workspaceId,
      safeLimit,
    )
    return rows.filter((row) => admin || this.canViewerSeeAudit(row, viewerId)).map(serializeAudit)
  }

  private canViewerSeeRule(row: RuleRow, viewerId: string): boolean {
    const config = parseTriggerConfig(row.trigger_config)
    const actions = parseActions(row.actions)
    const channelIds = new Set<string>()
    const listIds = new Set<string>()
    if (config.channelId) channelIds.add(config.channelId)
    if (config.listId) listIds.add(config.listId)
    for (const action of actions) {
      if (action.config.channelId) channelIds.add(action.config.channelId)
      if (action.config.forumChannelId) channelIds.add(action.config.forumChannelId)
      if (action.config.listId) listIds.add(action.config.listId)
    }
    for (const channelId of channelIds) {
      if (!isChannelMember(this.db, channelId, viewerId)) return false
    }
    for (const listId of listIds) {
      const list = getListRow(this.db, listId)
      if (!list || !isChannelMember(this.db, list.channel_id, viewerId)) return false
    }
    return true
  }

  private canViewerSeeRun(row: RunRow, viewerId: string): boolean {
    const data = parseStringRecord(row.trigger_data)
    const channelId = data.canalId
    if (!channelId) return true
    return isChannelMember(this.db, channelId, viewerId)
  }

  private canViewerSeeAudit(row: AuditRow, viewerId: string): boolean {
    const data = parseJson<Record<string, unknown> | null>(row.data, null)
    const channelId = data && typeof data.channelId === 'string' ? data.channelId : null
    if (!channelId) return true
    return isChannelMember(this.db, channelId, viewerId)
  }

  private audit(input: {
    workspaceId: string
    ruleId: string | null
    actorId: string | null
    type: string
    summary: string
    data?: Record<string, unknown> | null
    createdAt?: string
  }): void {
    run(
      this.db,
      `INSERT INTO automation_audit (id, workspace_id, rule_id, actor_id, type, summary, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      input.workspaceId,
      input.ruleId,
      input.actorId,
      input.type,
      truncate(input.summary, 300),
      input.data ? JSON.stringify(input.data) : null,
      input.createdAt ?? this.now().toISOString(),
    )
  }
}

export function startAutomationScheduler(engine: AutomationEngine, intervalMs: number): () => void {
  let running = false
  const tick = () => {
    if (running) return
    running = true
    try {
      engine.tick()
    } catch {
      // Un fallo puntual del planificador no debe tumbar el servidor.
    } finally {
      running = false
    }
  }
  const timer = setInterval(tick, Math.max(50, intervalMs))
  timer.unref?.()
  return () => clearInterval(timer)
}
