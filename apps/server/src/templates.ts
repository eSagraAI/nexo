import { randomUUID } from 'node:crypto'
import {
  CHANNEL_TEMPLATES,
  type ChannelCreationTemplate,
  type ChannelTemplateData,
  type CreationTemplate,
  type CustomTemplateScope,
  DEFAULT_WORKSPACE_CHANNEL,
  LIST_TEMPLATES,
  MESSAGE_MAX_LENGTH,
  TEMPLATE_CHANNEL_DESCRIPTION_MAX,
  TEMPLATE_CHANNELS_MAX,
  TEMPLATE_DESCRIPTION_MAX,
  TEMPLATE_GUIDE_MAX,
  TEMPLATE_LIST_DESCRIPTION_MAX,
  TEMPLATE_LISTS_MAX,
  TEMPLATE_NAME_MAX,
  TEMPLATE_NOTE_CONTENT_MAX,
  TEMPLATE_NOTES_MAX,
  TEMPLATE_PINNED_MAX,
  TEMPLATE_PINNED_MESSAGE_MAX,
  type TemplateApplyResult,
  type TemplateKind,
  WORKSPACE_TEMPLATES,
  type WorkspaceCreationTemplate,
  type WorkspaceTemplateData,
} from '@nexo/shared'
import { z } from 'zod'
import { all, type Db, get, run } from './db.js'
import { HttpError } from './errors.js'
import { setChannelAccess, syncPrivateChannelMembers } from './permissions.js'
import { type ChannelRow, requireWorkspaceAdmin } from './store.js'
import { normalizeChannelName } from './workspace-service.js'

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Usa un color con formato #RRGGBB.')

const channelName = z
  .string()
  .trim()
  .min(1, 'Escribe un nombre para el canal.')
  .max(60, 'El nombre del canal es demasiado largo.')
  .transform((value) => normalizeChannelName(value))
  .refine((value) => value.length >= 2, 'Usa al menos 2 letras o números en el nombre del canal.')

const pinnedMessages = z
  .array(
    z
      .string()
      .trim()
      .min(1, 'Un mensaje fijado no puede estar vacío.')
      .max(TEMPLATE_PINNED_MESSAGE_MAX, 'Un mensaje fijado es demasiado largo.'),
  )
  .max(TEMPLATE_PINNED_MAX, `Puedes añadir hasta ${TEMPLATE_PINNED_MAX} mensajes fijados.`)
  .default([])

const channelBaseFields = {
  description: z
    .string()
    .trim()
    .max(TEMPLATE_CHANNEL_DESCRIPTION_MAX, 'La descripción del canal es demasiado larga.')
    .default(''),
  color: hexColor.default('#2f8f7a'),
  postPermission: z.enum(['everyone', 'moderators']).default('everyone'),
  pinnedMessages,
  guide: z
    .string()
    .trim()
    .max(TEMPLATE_GUIDE_MAX, 'La guía del canal es demasiado larga.')
    .default(''),
}

export const channelTemplateDataSchema = z.object({
  suggestedName: channelName,
  ...channelBaseFields,
})

export const workspaceTemplateDataSchema = z.object({
  channels: z
    .array(
      z.object({
        name: channelName,
        kind: z.enum(['public', 'private']).default('public'),
        channelType: z.enum(['chat', 'forum']).default('chat'),
        ...channelBaseFields,
      }),
    )
    .max(TEMPLATE_CHANNELS_MAX, `Una plantilla puede tener hasta ${TEMPLATE_CHANNELS_MAX} canales.`)
    .default([]),
  notes: z
    .array(
      z.object({
        channel: channelName,
        title: z
          .string()
          .trim()
          .min(1, 'La nota necesita un título.')
          .max(120, 'El título de la nota es demasiado largo.'),
        content: z
          .string()
          .trim()
          .min(1, 'La nota necesita contenido.')
          .max(TEMPLATE_NOTE_CONTENT_MAX, 'El contenido de la nota es demasiado largo.'),
      }),
    )
    .max(TEMPLATE_NOTES_MAX, `Una plantilla puede tener hasta ${TEMPLATE_NOTES_MAX} notas.`)
    .default([]),
  lists: z
    .array(
      z.object({
        channel: channelName,
        title: z
          .string()
          .trim()
          .min(1, 'La lista necesita un título.')
          .max(120, 'El título de la lista es demasiado largo.'),
        description: z
          .string()
          .trim()
          .max(TEMPLATE_LIST_DESCRIPTION_MAX, 'La descripción de la lista es demasiado larga.')
          .default(''),
        template: z.enum(['blank', 'tasks', 'project', 'meeting']).default('tasks'),
      }),
    )
    .max(TEMPLATE_LISTS_MAX, `Una plantilla puede tener hasta ${TEMPLATE_LISTS_MAX} listas.`)
    .default([]),
})

const templateNameSchema = z
  .string()
  .trim()
  .min(2, 'El nombre de la plantilla debe tener al menos 2 caracteres.')
  .max(TEMPLATE_NAME_MAX, 'El nombre de la plantilla es demasiado largo.')

export const createTemplateSchema = z.object({
  kind: z.enum(['workspace', 'channel']),
  scope: z.enum(['workspace', 'user']),
  name: templateNameSchema,
  description: z
    .string()
    .trim()
    .max(TEMPLATE_DESCRIPTION_MAX, 'La descripción de la plantilla es demasiado larga.')
    .optional(),
  data: z.unknown(),
})

export const updateTemplateSchema = z.object({
  name: templateNameSchema.optional(),
  description: z
    .string()
    .trim()
    .max(TEMPLATE_DESCRIPTION_MAX, 'La descripción de la plantilla es demasiado larga.')
    .optional(),
  data: z.unknown().optional(),
})

export interface TemplateRow {
  id: string
  workspace_id: string | null
  kind: TemplateKind
  scope: CustomTemplateScope
  owner_user_id: string | null
  name: string
  description: string
  data: string
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

function parseTemplateData(
  kind: TemplateKind,
  raw: unknown,
): ChannelTemplateData | WorkspaceTemplateData {
  const schema = kind === 'workspace' ? workspaceTemplateDataSchema : channelTemplateDataSchema
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new HttpError(
      400,
      parsed.error.issues[0]?.message ?? 'Los datos de la plantilla no son válidos.',
      'VALIDATION',
    )
  }
  return parsed.data as ChannelTemplateData | WorkspaceTemplateData
}

function serializeTemplate(row: TemplateRow): CreationTemplate {
  const data = JSON.parse(row.data) as ChannelTemplateData | WorkspaceTemplateData
  const base = {
    id: row.id,
    scope: row.scope,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
  return row.kind === 'workspace'
    ? ({
        ...base,
        kind: 'workspace',
        data: data as WorkspaceTemplateData,
      } as WorkspaceCreationTemplate)
    : ({ ...base, kind: 'channel', data: data as ChannelTemplateData } as ChannelCreationTemplate)
}

export function listCustomTemplates(
  db: Db,
  workspaceId: string,
  userId: string,
  kind?: TemplateKind,
): CreationTemplate[] {
  const rows = all<TemplateRow>(
    db,
    `SELECT * FROM creation_templates
     WHERE ((scope = 'workspace' AND workspace_id = ?) OR (scope = 'user' AND owner_user_id = ?))
       ${kind ? 'AND kind = ?' : ''}
     ORDER BY CASE scope WHEN 'workspace' THEN 0 ELSE 1 END, lower(name) ASC`,
    workspaceId,
    userId,
    ...(kind ? [kind] : []),
  )
  return rows.map(serializeTemplate)
}

function assertUniqueTemplateName(
  db: Db,
  input: {
    kind: TemplateKind
    scope: CustomTemplateScope
    workspaceId: string | null
    ownerUserId: string | null
    name: string
    excludeId?: string
  },
): void {
  const duplicate =
    input.scope === 'workspace'
      ? get<{ id: string }>(
          db,
          `SELECT id FROM creation_templates
           WHERE scope = 'workspace' AND workspace_id = ? AND kind = ? AND lower(name) = lower(?)`,
          input.workspaceId,
          input.kind,
          input.name,
        )
      : get<{ id: string }>(
          db,
          `SELECT id FROM creation_templates
           WHERE scope = 'user' AND owner_user_id = ? AND kind = ? AND lower(name) = lower(?)`,
          input.ownerUserId,
          input.kind,
          input.name,
        )
  if (duplicate && duplicate.id !== input.excludeId) {
    throw new HttpError(
      409,
      input.scope === 'workspace'
        ? 'Ya existe una plantilla del espacio con ese nombre.'
        : 'Ya tienes una plantilla con ese nombre.',
    )
  }
}

export function createCustomTemplate(
  db: Db,
  workspaceId: string,
  userId: string,
  input: z.infer<typeof createTemplateSchema>,
  now: string,
): CreationTemplate {
  if (input.scope === 'workspace') requireWorkspaceAdmin(db, workspaceId, userId)
  const data = parseTemplateData(input.kind, input.data)
  const scopeWorkspaceId = input.scope === 'workspace' ? workspaceId : null
  const ownerUserId = input.scope === 'user' ? userId : null
  assertUniqueTemplateName(db, {
    kind: input.kind,
    scope: input.scope,
    workspaceId: scopeWorkspaceId,
    ownerUserId,
    name: input.name,
  })
  const id = randomUUID()
  run(
    db,
    `INSERT INTO creation_templates
       (id, workspace_id, kind, scope, owner_user_id, name, description, data, created_by, updated_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    scopeWorkspaceId,
    input.kind,
    input.scope,
    ownerUserId,
    input.name,
    input.description ?? '',
    JSON.stringify(data),
    userId,
    userId,
    now,
    now,
  )
  const row = get<TemplateRow>(db, 'SELECT * FROM creation_templates WHERE id = ?', id)
  if (!row) throw new HttpError(500, 'No se pudo guardar la plantilla.')
  return serializeTemplate(row)
}

function requireTemplateAccess(
  db: Db,
  templateId: string,
  userId: string,
  action: 'edit' | 'delete',
): TemplateRow {
  const row = get<TemplateRow>(db, 'SELECT * FROM creation_templates WHERE id = ?', templateId)
  if (!row) throw new HttpError(404, 'Plantilla no encontrada.')
  if (row.scope === 'user') {
    if (row.owner_user_id !== userId) throw new HttpError(404, 'Plantilla no encontrada.')
    return row
  }
  if (!row.workspace_id) throw new HttpError(404, 'Plantilla no encontrada.')
  try {
    requireWorkspaceAdmin(db, row.workspace_id, userId)
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 404) {
      throw new HttpError(404, 'Plantilla no encontrada.')
    }
    if (action === 'edit') throw error
    throw error
  }
  return row
}

export function updateCustomTemplate(
  db: Db,
  templateId: string,
  userId: string,
  input: z.infer<typeof updateTemplateSchema>,
  now: string,
): CreationTemplate {
  const row = requireTemplateAccess(db, templateId, userId, 'edit')
  const name = input.name ?? row.name
  const description = input.description ?? row.description
  const data = input.data !== undefined ? parseTemplateData(row.kind, input.data) : undefined
  assertUniqueTemplateName(db, {
    kind: row.kind,
    scope: row.scope,
    workspaceId: row.workspace_id,
    ownerUserId: row.owner_user_id,
    name,
    excludeId: row.id,
  })
  run(
    db,
    `UPDATE creation_templates
     SET name = ?, description = ?, data = ?, updated_by = ?, updated_at = ?
     WHERE id = ?`,
    name,
    description,
    data ? JSON.stringify(data) : row.data,
    userId,
    now,
    row.id,
  )
  const updated = get<TemplateRow>(db, 'SELECT * FROM creation_templates WHERE id = ?', row.id)
  if (!updated) throw new HttpError(500, 'No se pudo actualizar la plantilla.')
  return serializeTemplate(updated)
}

export function deleteCustomTemplate(db: Db, templateId: string, userId: string): TemplateRow {
  const row = requireTemplateAccess(db, templateId, userId, 'delete')
  run(db, 'DELETE FROM creation_templates WHERE id = ?', row.id)
  return row
}

export function getCustomTemplateRow(db: Db, templateId: string): TemplateRow | undefined {
  return get<TemplateRow>(db, 'SELECT * FROM creation_templates WHERE id = ?', templateId)
}

/** Resuelve una plantilla de espacio incluida o guardada por el usuario (propia o de un espacio al que pertenece). */
export function resolveWorkspaceTemplate(
  db: Db,
  templateId: string,
  userId: string,
): WorkspaceCreationTemplate {
  const builtin = WORKSPACE_TEMPLATES.find((template) => template.id === templateId)
  if (builtin) return builtin
  const row = getCustomTemplateRow(db, templateId)
  if (!row || row.kind !== 'workspace') throw new HttpError(404, 'La plantilla no existe.')
  if (row.scope === 'user') {
    if (row.owner_user_id !== userId) throw new HttpError(404, 'La plantilla no existe.')
  } else {
    const membership = row.workspace_id
      ? get<{ role: string }>(
          db,
          'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND suspended_at IS NULL',
          row.workspace_id,
          userId,
        )
      : undefined
    if (!membership) throw new HttpError(404, 'La plantilla no existe.')
  }
  return serializeTemplate(row) as WorkspaceCreationTemplate
}

/** Resuelve una plantilla de canal incluida, propia o del espacio donde se crea el canal. */
export function resolveChannelTemplate(
  db: Db,
  workspaceId: string,
  templateId: string,
  userId: string,
): ChannelCreationTemplate {
  const builtin = CHANNEL_TEMPLATES.find((template) => template.id === templateId)
  if (builtin) return builtin
  const row = getCustomTemplateRow(db, templateId)
  if (!row || row.kind !== 'channel') throw new HttpError(404, 'La plantilla no existe.')
  if (row.scope === 'user') {
    if (row.owner_user_id !== userId) throw new HttpError(404, 'La plantilla no existe.')
  } else if (row.workspace_id !== workspaceId) {
    throw new HttpError(404, 'La plantilla no existe.')
  }
  return serializeTemplate(row) as ChannelCreationTemplate
}

export interface InsertChannelInput {
  workspaceId: string
  actorId: string
  name: string
  description: string
  color: string
  kind: 'public' | 'private'
  channelType: 'chat' | 'forum'
  postPermission: 'everyone' | 'moderators'
  pinnedMessages?: string[]
  guide?: string
  accessRoleIds?: string[]
  accessUserIds?: string[]
  now: string
}

/** Inserta el canal, su membresía de propietario y los fijados de bienvenida. No abre transacción. */
export function insertChannelRecords(db: Db, input: InsertChannelInput): string {
  const channelId = randomUUID()
  run(
    db,
    `INSERT INTO channels
       (id, workspace_id, name, description, kind, color, channel_type, post_permission, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    channelId,
    input.workspaceId,
    input.name,
    input.description,
    input.kind,
    input.color,
    input.channelType,
    input.postPermission,
    input.actorId,
    input.now,
  )
  run(
    db,
    `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`,
    channelId,
    input.actorId,
    input.now,
  )
  if (input.kind === 'private') {
    setChannelAccess(db, channelId, {
      roleIds: input.accessRoleIds ?? [],
      userIds: [...new Set([input.actorId, ...(input.accessUserIds ?? [])])],
    })
    syncPrivateChannelMembers(db, channelId, input.now)
  }
  if (input.channelType === 'chat') {
    const welcome: string[] = [...(input.pinnedMessages ?? [])]
    const guide = input.guide?.trim()
    if (guide) welcome.push(`**Guía del canal**\n${guide}`)
    let seq = 0
    for (const raw of welcome.slice(0, TEMPLATE_PINNED_MAX + 1)) {
      const content = raw.trim().slice(0, MESSAGE_MAX_LENGTH)
      if (!content) continue
      seq += 1
      const messageId = randomUUID()
      run(db, 'UPDATE channels SET last_seq = ? WHERE id = ?', seq, channelId)
      run(
        db,
        `INSERT INTO messages (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?)`,
        messageId,
        channelId,
        input.workspaceId,
        input.actorId,
        content,
        seq,
        input.now,
      )
      run(
        db,
        'INSERT INTO pinned_messages (message_id, channel_id, pinned_by, created_at) VALUES (?, ?, ?, ?)',
        messageId,
        channelId,
        input.actorId,
        input.now,
      )
    }
    if (seq > 0) {
      run(
        db,
        'UPDATE channel_members SET last_read_seq = ? WHERE channel_id = ? AND user_id = ?',
        seq,
        channelId,
        input.actorId,
      )
    }
  }
  return channelId
}

function findChannelForTemplate(
  db: Db,
  workspaceId: string,
  normalizedName: string,
): ChannelRow | undefined {
  return get<ChannelRow>(
    db,
    `SELECT * FROM channels
     WHERE workspace_id = ? AND kind != 'dm' AND lower(name) = ?`,
    workspaceId,
    normalizedName,
  )
}

/** Aplica una plantilla de espacio: canales, fijados, notas y listas. No abre transacción. */
export function applyWorkspaceTemplate(
  db: Db,
  workspaceId: string,
  actorId: string,
  data: WorkspaceTemplateData,
  now: string,
): TemplateApplyResult {
  const sourceChannels = data.channels.map((item) => ({
    ...item,
    pinnedMessages: [...item.pinnedMessages],
  }))
  if (!sourceChannels.some((item) => normalizeChannelName(item.name) === 'general')) {
    sourceChannels.unshift({
      ...DEFAULT_WORKSPACE_CHANNEL,
      pinnedMessages: [...DEFAULT_WORKSPACE_CHANNEL.pinnedMessages],
    })
  }
  const existing = new Set(
    all<{ name: string }>(
      db,
      `SELECT lower(name) AS name FROM channels WHERE workspace_id = ? AND kind != 'dm'`,
      workspaceId,
    ).map((row) => row.name),
  )
  const result: TemplateApplyResult = {
    createdChannels: [],
    skippedChannels: [],
    notesCreated: 0,
    listsCreated: 0,
  }
  for (const item of sourceChannels) {
    const name = normalizeChannelName(item.name)
    if (name.length < 2 || existing.has(name)) {
      result.skippedChannels.push(name || item.name)
      continue
    }
    insertChannelRecords(db, {
      workspaceId,
      actorId,
      name,
      description: item.description,
      color: item.color,
      kind: item.kind,
      channelType: item.channelType,
      postPermission: item.postPermission,
      pinnedMessages: item.pinnedMessages,
      guide: item.guide,
      now,
    })
    existing.add(name)
    result.createdChannels.push(name)
  }

  for (const note of data.notes) {
    const channel = findChannelForTemplate(db, workspaceId, normalizeChannelName(note.channel))
    if (!channel) continue
    const existingNote = get<{ id: string }>(
      db,
      `SELECT id FROM notes WHERE scope_type = 'channel' AND scope_id = ?`,
      channel.id,
    )
    if (existingNote) continue
    const blocks = note.content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 80)
      .map((text) => ({ id: randomUUID(), type: 'paragraph', text }))
    const document = {
      blocks:
        blocks.length > 0 ? blocks : [{ id: randomUUID(), type: 'paragraph', text: note.title }],
    }
    const content = JSON.stringify(document)
    const noteId = randomUUID()
    run(
      db,
      `INSERT INTO notes
         (id, workspace_id, channel_id, scope_type, scope_id, title, content, version, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, 'channel', ?, ?, ?, 1, ?, ?, ?, ?)`,
      noteId,
      workspaceId,
      channel.id,
      channel.id,
      note.title.slice(0, 120),
      content,
      actorId,
      actorId,
      now,
      now,
    )
    run(
      db,
      `INSERT INTO note_versions (id, note_id, version, title, content, author_id, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)`,
      randomUUID(),
      noteId,
      note.title.slice(0, 120),
      content,
      actorId,
      now,
    )
    result.notesCreated += 1
  }

  for (const list of data.lists) {
    const channel = findChannelForTemplate(db, workspaceId, normalizeChannelName(list.channel))
    if (!channel) continue
    const template =
      LIST_TEMPLATES.find((candidate) => candidate.id === list.template) ?? LIST_TEMPLATES[0]
    if (!template) continue
    const listId = randomUUID()
    run(
      db,
      `INSERT INTO lists (id, workspace_id, channel_id, title, description, template, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      listId,
      workspaceId,
      channel.id,
      list.title.slice(0, 120),
      list.description.slice(0, 500),
      template.id,
      actorId,
      now,
      now,
    )
    template.columns.forEach((column, index) => {
      run(
        db,
        `INSERT INTO list_columns (id, list_id, name, kind, options, position, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        listId,
        column.name,
        column.kind,
        JSON.stringify(column.options ?? []),
        index,
        now,
      )
    })
    if (template.id === 'tasks' || template.id === 'meeting') {
      run(
        db,
        `INSERT INTO list_rows (id, list_id, position, due_date, created_by, created_at, updated_at)
         VALUES (?, ?, 0, NULL, ?, ?, ?)`,
        randomUUID(),
        listId,
        actorId,
        now,
        now,
      )
    }
    // Refresca el documento FTS después de insertar columnas y fila inicial.
    run(db, 'UPDATE lists SET updated_at = ? WHERE id = ?', now, listId)
    result.listsCreated += 1
  }
  return result
}
