import { randomUUID } from 'node:crypto'
import {
  LIST_TEMPLATES,
  type ListColumn,
  type ListColumnKind,
  type ListDetail,
  type ListRow,
  type ListRowComment,
  type ListSummary,
  type ListTemplateId,
  type UserSummary,
} from '@nexo/shared'
import { all, type Db, get, run, tx } from './db.js'
import { HttpError } from './errors.js'
import { getUserById, requireChannelMember, toUserSummary } from './store.js'

const COLUMN_KINDS: ListColumnKind[] = ['text', 'person', 'date', 'status', 'tag']
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export interface ListDbRow {
  id: string
  workspace_id: string
  channel_id: string
  title: string
  description: string
  template: ListTemplateId
  created_by: string
  created_at: string
  updated_at: string
}

interface ColumnDbRow {
  id: string
  list_id: string
  name: string
  kind: ListColumnKind
  options: string
  position: number
  created_at: string
}

interface RowDbRow {
  id: string
  list_id: string
  position: number
  due_date: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

interface CommentDbRow {
  id: string
  row_id: string
  author_id: string
  content: string
  created_at: string
}

function parseOptions(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((value): value is string => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, 20)
  } catch {
    return []
  }
}

function userSummary(db: Db, userId: string | null): UserSummary | null {
  if (!userId) return null
  const row = getUserById(db, userId)
  return row ? toUserSummary(row) : null
}

function serializeColumn(row: ColumnDbRow): ListColumn {
  return {
    id: row.id,
    listId: row.list_id,
    name: row.name,
    kind: row.kind,
    options: parseOptions(row.options),
    position: row.position,
    createdAt: row.created_at,
  }
}

export function getListRow(db: Db, listId: string): ListDbRow | undefined {
  return get<ListDbRow>(db, 'SELECT * FROM lists WHERE id = ?', listId)
}

export function requireListAccess(db: Db, listId: string, userId: string): ListDbRow {
  const row = getListRow(db, listId)
  if (!row) throw new HttpError(404, 'Lista no encontrada.')
  requireChannelMember(db, row.channel_id, userId)
  return row
}

export function listChannelId(db: Db, listId: string): string | null {
  return getListRow(db, listId)?.channel_id ?? null
}

function serializeListSummary(db: Db, row: ListDbRow): ListSummary {
  const counts = get<{ rows: number; columns: number }>(
    db,
    `SELECT
       (SELECT COUNT(*) FROM list_rows WHERE list_id = ?) AS rows,
       (SELECT COUNT(*) FROM list_columns WHERE list_id = ?) AS columns`,
    row.id,
    row.id,
  )
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    channelId: row.channel_id,
    title: row.title,
    description: row.description,
    template: row.template,
    createdBy: userSummary(db, row.created_by),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    rowCount: counts?.rows ?? 0,
    columnCount: counts?.columns ?? 0,
  }
}

export function listLists(db: Db, channelId: string, userId: string): ListSummary[] {
  requireChannelMember(db, channelId, userId)
  const rows = all<ListDbRow>(
    db,
    'SELECT * FROM lists WHERE channel_id = ? ORDER BY updated_at DESC, created_at DESC',
    channelId,
  )
  return rows.map((row) => serializeListSummary(db, row))
}

function getColumns(db: Db, listId: string): ColumnDbRow[] {
  return all<ColumnDbRow>(
    db,
    'SELECT * FROM list_columns WHERE list_id = ? ORDER BY position ASC, created_at ASC',
    listId,
  )
}

function getRows(db: Db, listId: string): RowDbRow[] {
  return all<RowDbRow>(
    db,
    'SELECT * FROM list_rows WHERE list_id = ? ORDER BY position ASC, created_at ASC',
    listId,
  )
}

function getCellMap(db: Db, listId: string): Map<string, string> {
  const cells = all<{ row_id: string; column_id: string; value: string }>(
    db,
    `SELECT c.row_id, c.column_id, c.value
     FROM list_cells c
     JOIN list_rows r ON r.id = c.row_id
     WHERE r.list_id = ?`,
    listId,
  )
  const map = new Map<string, string>()
  for (const cell of cells) map.set(`${cell.row_id}:${cell.column_id}`, cell.value)
  return map
}

function getCommentCounts(db: Db, listId: string): Map<string, number> {
  const rows = all<{ row_id: string; count: number }>(
    db,
    `SELECT c.row_id AS row_id, COUNT(*) AS count
     FROM list_row_comments c
     JOIN list_rows r ON r.id = c.row_id
     WHERE r.list_id = ?
     GROUP BY c.row_id`,
    listId,
  )
  const map = new Map<string, number>()
  for (const row of rows) map.set(row.row_id, row.count)
  return map
}

function workspaceMemberNames(db: Db, workspaceId: string): Map<string, string> {
  const rows = all<{ id: string; name: string }>(
    db,
    `SELECT u.id AS id, u.name AS name
     FROM workspace_members wm
     JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = ?`,
    workspaceId,
  )
  return new Map(rows.map((row) => [row.id, row.name]))
}

export interface ListQuery {
  filter?: string
  sort?: string
  dir?: string
}

export function getListDetail(
  db: Db,
  listId: string,
  userId: string,
  query: ListQuery = {},
): ListDetail {
  const list = requireListAccess(db, listId, userId)
  const columns = getColumns(db, listId)
  const allRows = getRows(db, listId)
  const cellMap = getCellMap(db, listId)
  const commentCounts = getCommentCounts(db, listId)
  const memberNames = workspaceMemberNames(db, list.workspace_id)

  let rows: ListRow[] = allRows.map((row) => {
    const cells: Record<string, string> = {}
    for (const column of columns) {
      cells[column.id] = cellMap.get(`${row.id}:${column.id}`) ?? ''
    }
    return {
      id: row.id,
      listId: row.list_id,
      position: row.position,
      dueDate: row.due_date,
      cells,
      commentCount: commentCounts.get(row.id) ?? 0,
      createdBy: userSummary(db, row.created_by),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  })

  const filter = (query.filter ?? '').trim().toLowerCase().slice(0, 100)
  if (filter) {
    rows = rows.filter((row) => {
      if (row.dueDate?.toLowerCase().includes(filter)) return true
      return columns.some((column) => {
        const value = row.cells[column.id] ?? ''
        if (column.kind === 'person') {
          const name = memberNames.get(value) ?? ''
          return value.toLowerCase().includes(filter) || name.toLowerCase().includes(filter)
        }
        return value.toLowerCase().includes(filter)
      })
    })
  }

  const sort = (query.sort ?? '').trim()
  const dir = query.dir === 'desc' ? 'desc' : 'asc'
  const sortColumn = columns.find((column) => column.id === sort)
  const sortKey = sortColumn?.id ?? (sort === 'dueDate' || sort === 'createdAt' ? sort : 'position')
  const valueFor = (row: ListRow, rawRow: RowDbRow): string => {
    if (sortKey === 'position') return String(rawRow.position).padStart(10, '0')
    if (sortKey === 'dueDate') return row.dueDate ?? ''
    if (sortKey === 'createdAt') return row.createdAt
    const value = row.cells[sortKey] ?? ''
    if (sortColumn?.kind === 'person') return memberNames.get(value) ?? value
    return value
  }
  const rawById = new Map(allRows.map((row) => [row.id, row]))
  if (sortKey !== 'position' || dir === 'desc') {
    rows = [...rows].sort((left, right) => {
      const leftRaw = rawById.get(left.id)
      const rightRaw = rawById.get(right.id)
      if (!leftRaw || !rightRaw) return 0
      const a = valueFor(left, leftRaw)
      const b = valueFor(right, rightRaw)
      if (!a && !b) return left.position - right.position
      if (!a) return 1
      if (!b) return -1
      const compared = a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' })
      if (compared !== 0) return dir === 'desc' ? -compared : compared
      return left.position - right.position
    })
  }

  return {
    list: serializeListSummary(db, list),
    columns: columns.map(serializeColumn),
    rows,
    totalRows: allRows.length,
    filtered: Boolean(filter) || sortKey !== 'position' || dir === 'desc',
  }
}

function validateTitle(raw: string | undefined, fallback = ''): string {
  const title = (raw ?? fallback).trim()
  if (!title) throw new HttpError(400, 'La lista necesita un título.')
  return title.slice(0, 120)
}

function validateDescription(raw: string | undefined): string {
  return (raw ?? '').trim().slice(0, 500)
}

export function createList(
  db: Db,
  channelId: string,
  userId: string,
  input: { title?: string; description?: string; template?: string },
): ListDetail {
  const channel = requireChannelMember(db, channelId, userId)
  const title = validateTitle(input.title)
  const description = validateDescription(input.description)
  const template =
    LIST_TEMPLATES.find((candidate) => candidate.id === input.template) ?? LIST_TEMPLATES[0]
  if (!template) throw new HttpError(400, 'Plantilla de lista no válida.')
  const id = randomUUID()
  const now = new Date().toISOString()
  tx(db, () => {
    run(
      db,
      `INSERT INTO lists (id, workspace_id, channel_id, title, description, template, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      channel.workspace_id,
      channelId,
      title,
      description,
      template.id,
      userId,
      now,
      now,
    )
    template.columns.forEach((column, index) => {
      run(
        db,
        `INSERT INTO list_columns (id, list_id, name, kind, options, position, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        id,
        column.name,
        column.kind,
        JSON.stringify(column.options ?? []),
        index,
        now,
      )
    })
    // Las plantillas de tareas y reuniones arrancan con una fila vacía para escribir directo.
    if (template.id === 'tasks' || template.id === 'meeting') {
      run(
        db,
        `INSERT INTO list_rows (id, list_id, position, due_date, created_by, created_at, updated_at)
         VALUES (?, ?, 0, NULL, ?, ?, ?)`,
        randomUUID(),
        id,
        userId,
        now,
        now,
      )
    }
    // Refresca el documento FTS después de insertar columnas y fila inicial.
    touchList(db, id, now)
  })
  return getListDetail(db, id, userId)
}

export function updateList(
  db: Db,
  listId: string,
  userId: string,
  input: { title?: string; description?: string },
): ListDetail {
  const list = requireListAccess(db, listId, userId)
  const title = input.title !== undefined ? validateTitle(input.title, list.title) : list.title
  const description =
    input.description !== undefined ? validateDescription(input.description) : list.description
  run(
    db,
    'UPDATE lists SET title = ?, description = ?, updated_at = ? WHERE id = ?',
    title,
    description,
    new Date().toISOString(),
    listId,
  )
  return getListDetail(db, listId, userId)
}

export function deleteList(db: Db, listId: string, userId: string): { channelId: string } {
  const list = requireListAccess(db, listId, userId)
  const membership = get<{ role: string }>(
    db,
    'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
    list.workspace_id,
    userId,
  )
  const canManage =
    list.created_by === userId || membership?.role === 'owner' || membership?.role === 'admin'
  if (!canManage) {
    throw new HttpError(403, 'Solo quien creó la lista o un administrador puede eliminarla.')
  }
  run(db, 'DELETE FROM lists WHERE id = ?', listId)
  return { channelId: list.channel_id }
}

function touchList(db: Db, listId: string, now: string): void {
  run(db, 'UPDATE lists SET updated_at = ? WHERE id = ?', now, listId)
}

export function addColumn(
  db: Db,
  listId: string,
  userId: string,
  input: { name?: string; kind?: string; options?: string[] },
): ListDetail {
  requireListAccess(db, listId, userId)
  const name = validateTitle(input.name, 'Columna')
  const kind = COLUMN_KINDS.includes(input.kind as ListColumnKind)
    ? (input.kind as ListColumnKind)
    : null
  if (!kind) throw new HttpError(400, 'Tipo de columna no válido.')
  const options =
    kind === 'status' || kind === 'tag'
      ? (
          input.options ??
          (kind === 'status' ? ['Pendiente', 'En curso', 'Hecho'] : ['Alta', 'Media', 'Baja'])
        )
          .map((option) => option.trim())
          .filter(Boolean)
          .slice(0, 20)
      : []
  const max = get<{ max: number | null }>(
    db,
    'SELECT MAX(position) AS max FROM list_columns WHERE list_id = ?',
    listId,
  )
  const now = new Date().toISOString()
  run(
    db,
    `INSERT INTO list_columns (id, list_id, name, kind, options, position, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    listId,
    name,
    kind,
    JSON.stringify(options),
    (max?.max ?? -1) + 1,
    now,
  )
  touchList(db, listId, now)
  return getListDetail(db, listId, userId)
}

export function updateColumn(
  db: Db,
  listId: string,
  columnId: string,
  userId: string,
  input: { name?: string; options?: string[] },
): ListDetail {
  requireListAccess(db, listId, userId)
  const column = get<ColumnDbRow>(
    db,
    'SELECT * FROM list_columns WHERE id = ? AND list_id = ?',
    columnId,
    listId,
  )
  if (!column) throw new HttpError(404, 'Columna no encontrada.')
  const name = input.name !== undefined ? validateTitle(input.name, column.name) : column.name
  const options =
    input.options !== undefined && (column.kind === 'status' || column.kind === 'tag')
      ? input.options
          .map((option) => option.trim())
          .filter(Boolean)
          .slice(0, 20)
      : parseOptions(column.options)
  run(
    db,
    'UPDATE list_columns SET name = ?, options = ? WHERE id = ?',
    name,
    JSON.stringify(options),
    columnId,
  )
  touchList(db, listId, new Date().toISOString())
  return getListDetail(db, listId, userId)
}

export function deleteColumn(db: Db, listId: string, columnId: string, userId: string): ListDetail {
  requireListAccess(db, listId, userId)
  const column = get<ColumnDbRow>(
    db,
    'SELECT * FROM list_columns WHERE id = ? AND list_id = ?',
    columnId,
    listId,
  )
  if (!column) throw new HttpError(404, 'Columna no encontrada.')
  const count = get<{ count: number }>(
    db,
    'SELECT COUNT(*) AS count FROM list_columns WHERE list_id = ?',
    listId,
  )
  if ((count?.count ?? 0) <= 1) {
    throw new HttpError(400, 'La lista necesita al menos una columna.')
  }
  run(db, 'DELETE FROM list_columns WHERE id = ?', columnId)
  touchList(db, listId, new Date().toISOString())
  return getListDetail(db, listId, userId)
}

function validateDate(raw: string | null | undefined, label: string): string | null {
  const value = (raw ?? '').trim()
  if (!value) return null
  if (!DATE_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new HttpError(400, `${label} no tiene una fecha válida (AAAA-MM-DD).`)
  }
  return value
}

function validateCellValue(db: Db, workspaceId: string, column: ColumnDbRow, raw: unknown): string {
  const value = String(raw ?? '')
    .trim()
    .slice(0, 500)
  if (!value) return ''
  if (column.kind === 'person') {
    const member = get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
      workspaceId,
      value,
    )
    if (!member) throw new HttpError(400, 'La persona asignada no pertenece al espacio.')
    return value
  }
  if (column.kind === 'date') {
    return validateDate(value, `La fecha de «${column.name}»`) ?? ''
  }
  if (column.kind === 'status' || column.kind === 'tag') {
    const options = parseOptions(column.options)
    if (options.length > 0 && !options.includes(value)) {
      throw new HttpError(
        400,
        `El valor «${value}» no está entre las opciones de «${column.name}».`,
      )
    }
    return value
  }
  return value
}

function applyCells(
  db: Db,
  list: ListDbRow,
  rowId: string,
  cells: Record<string, unknown> | undefined,
  now: string,
): void {
  if (!cells) return
  const columns = getColumns(db, list.id)
  const byId = new Map(columns.map((column) => [column.id, column]))
  for (const [columnId, raw] of Object.entries(cells)) {
    const column = byId.get(columnId)
    if (!column) throw new HttpError(400, 'La columna no pertenece a esta lista.')
    const value = validateCellValue(db, list.workspace_id, column, raw)
    run(
      db,
      `INSERT INTO list_cells (row_id, column_id, value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(row_id, column_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      rowId,
      columnId,
      value,
      now,
    )
  }
}

export function addRow(
  db: Db,
  listId: string,
  userId: string,
  input: { cells?: Record<string, unknown>; dueDate?: string | null },
): ListDetail {
  const list = requireListAccess(db, listId, userId)
  const dueDate = validateDate(input.dueDate, 'El vencimiento')
  const max = get<{ max: number | null }>(
    db,
    'SELECT MAX(position) AS max FROM list_rows WHERE list_id = ?',
    listId,
  )
  const rowId = randomUUID()
  const now = new Date().toISOString()
  tx(db, () => {
    run(
      db,
      `INSERT INTO list_rows (id, list_id, position, due_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      rowId,
      listId,
      (max?.max ?? -1) + 1,
      dueDate,
      userId,
      now,
      now,
    )
    applyCells(db, list, rowId, input.cells, now)
    touchList(db, listId, now)
  })
  return getListDetail(db, listId, userId)
}

export function updateRow(
  db: Db,
  listId: string,
  rowId: string,
  userId: string,
  input: { cells?: Record<string, unknown>; dueDate?: string | null },
): ListDetail {
  const list = requireListAccess(db, listId, userId)
  const row = get<RowDbRow>(
    db,
    'SELECT * FROM list_rows WHERE id = ? AND list_id = ?',
    rowId,
    listId,
  )
  if (!row) throw new HttpError(404, 'Fila no encontrada.')
  const now = new Date().toISOString()
  tx(db, () => {
    if (input.dueDate !== undefined) {
      const dueDate = validateDate(input.dueDate, 'El vencimiento')
      run(db, 'UPDATE list_rows SET due_date = ?, updated_at = ? WHERE id = ?', dueDate, now, rowId)
    } else {
      run(db, 'UPDATE list_rows SET updated_at = ? WHERE id = ?', now, rowId)
    }
    applyCells(db, list, rowId, input.cells, now)
    touchList(db, listId, now)
  })
  return getListDetail(db, listId, userId)
}

export function deleteRow(db: Db, listId: string, rowId: string, userId: string): ListDetail {
  requireListAccess(db, listId, userId)
  const row = get<RowDbRow>(
    db,
    'SELECT * FROM list_rows WHERE id = ? AND list_id = ?',
    rowId,
    listId,
  )
  if (!row) throw new HttpError(404, 'Fila no encontrada.')
  run(db, 'DELETE FROM list_rows WHERE id = ?', rowId)
  touchList(db, listId, new Date().toISOString())
  return getListDetail(db, listId, userId)
}

function serializeComment(db: Db, row: CommentDbRow): ListRowComment {
  const author = userSummary(db, row.author_id)
  if (!author) throw new HttpError(500, 'No se encontró el autor del comentario.')
  return {
    id: row.id,
    rowId: row.row_id,
    author,
    content: row.content,
    createdAt: row.created_at,
  }
}

export function listRowComments(
  db: Db,
  listId: string,
  rowId: string,
  userId: string,
): ListRowComment[] {
  requireListAccess(db, listId, userId)
  const row = get<RowDbRow>(
    db,
    'SELECT * FROM list_rows WHERE id = ? AND list_id = ?',
    rowId,
    listId,
  )
  if (!row) throw new HttpError(404, 'Fila no encontrada.')
  const rows = all<CommentDbRow>(
    db,
    'SELECT * FROM list_row_comments WHERE row_id = ? ORDER BY created_at ASC',
    rowId,
  )
  return rows.map((comment) => serializeComment(db, comment))
}

export function addRowComment(
  db: Db,
  listId: string,
  rowId: string,
  userId: string,
  rawContent: string,
): ListRowComment {
  requireListAccess(db, listId, userId)
  const row = get<RowDbRow>(
    db,
    'SELECT * FROM list_rows WHERE id = ? AND list_id = ?',
    rowId,
    listId,
  )
  if (!row) throw new HttpError(404, 'Fila no encontrada.')
  const content = rawContent.trim().slice(0, 1000)
  if (!content) throw new HttpError(400, 'Escribe un comentario.')
  const id = randomUUID()
  const now = new Date().toISOString()
  run(
    db,
    'INSERT INTO list_row_comments (id, row_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    rowId,
    userId,
    content,
    now,
  )
  touchList(db, listId, now)
  const created = get<CommentDbRow>(db, 'SELECT * FROM list_row_comments WHERE id = ?', id)
  if (!created) throw new HttpError(500, 'No se pudo guardar el comentario.')
  return serializeComment(db, created)
}
