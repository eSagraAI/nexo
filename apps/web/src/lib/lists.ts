import type { ListColumn, ListColumnKind, ListRow } from '@nexo/shared'

export const LIST_KIND_LABELS: Record<ListColumnKind, string> = {
  text: 'Texto',
  person: 'Persona',
  date: 'Fecha',
  status: 'Estado',
  tag: 'Etiqueta',
}

export const LIST_DUE_COLUMN_LABEL = 'Fecha límite'

export function buildListSortOptions(
  columns: ListColumn[],
): Array<{ value: string; label: string }> {
  return [
    { value: 'position', label: 'Orden manual' },
    { value: 'dueDate', label: LIST_DUE_COLUMN_LABEL },
    { value: 'createdAt', label: 'Creación' },
    ...columns.map((column) => ({ value: column.id, label: column.name })),
  ]
}

export const LIST_KIND_OPTIONS: Array<{ value: ListColumnKind; label: string }> = [
  { value: 'text', label: 'Texto' },
  { value: 'person', label: 'Persona' },
  { value: 'date', label: 'Fecha' },
  { value: 'status', label: 'Estado' },
  { value: 'tag', label: 'Etiqueta' },
]

export function parseOptionsInput(raw: string): string[] {
  const seen = new Set<string>()
  const options: string[] = []
  for (const part of raw.split(',')) {
    const value = part.trim().slice(0, 60)
    if (!value) continue
    const key = value.toLocaleLowerCase('es')
    if (seen.has(key)) continue
    seen.add(key)
    options.push(value)
    if (options.length >= 20) break
  }
  return options
}

export function optionsToInput(options: string[]): string {
  return options.join(', ')
}

export function formatListDate(value: string | null | undefined): string {
  if (!value) return ''
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return value
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date)
}

export function todayIso(now = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function dueState(
  value: string | null | undefined,
  now = new Date(),
): 'none' | 'overdue' | 'today' | 'soon' | 'future' {
  if (!value) return 'none'
  const today = todayIso(now)
  if (value < today) return 'overdue'
  if (value === today) return 'today'
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (value === todayIso(tomorrow)) return 'soon'
  return 'future'
}

export function cellDisplayValue(
  column: ListColumn,
  value: string,
  memberNames: Map<string, string>,
): string {
  if (!value) return '—'
  if (column.kind === 'person') return memberNames.get(value) ?? 'Persona desconocida'
  if (column.kind === 'date') return formatListDate(value)
  return value
}

export function buildListQuery(params: {
  filter?: string
  sort?: string
  dir?: 'asc' | 'desc'
}): string {
  const search = new URLSearchParams()
  const filter = params.filter?.trim()
  if (filter) search.set('filter', filter)
  if (params.sort) search.set('sort', params.sort)
  if (params.dir) search.set('dir', params.dir)
  const query = search.toString()
  return query ? `?${query}` : ''
}

export function sortRowsLocal(
  rows: ListRow[],
  columns: ListColumn[],
  sortKey: string,
  dir: 'asc' | 'desc',
  memberNames = new Map<string, string>(),
): ListRow[] {
  const column = columns.find((candidate) => candidate.id === sortKey)
  const valueFor = (row: ListRow): string => {
    if (sortKey === 'dueDate') return row.dueDate ?? ''
    if (sortKey === 'createdAt') return row.createdAt
    const value = row.cells[sortKey] ?? ''
    if (column?.kind === 'person') return memberNames.get(value) ?? value
    return value
  }
  return [...rows].sort((left, right) => {
    const a = valueFor(left)
    const b = valueFor(right)
    if (!a && !b) return left.position - right.position
    if (!a) return 1
    if (!b) return -1
    const compared = a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' })
    if (compared !== 0) return dir === 'desc' ? -compared : compared
    return left.position - right.position
  })
}
