import type { SearchContentType, SearchResult } from '@nexo/shared'

export const SEARCH_TYPES: SearchContentType[] = ['message', 'topic', 'note', 'list', 'person']

export const SEARCH_TYPE_LABELS: Record<SearchContentType, string> = {
  message: 'Mensajes',
  topic: 'Temas de foro',
  note: 'Notas',
  list: 'Listas',
  person: 'Personas',
}

export type SearchDatePreset = 'any' | 'today' | 'week' | 'range'

export interface SearchDateRange {
  from?: string
  to?: string
  error?: string
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

export function searchDateRange(
  preset: SearchDatePreset,
  fromDate: string,
  toDate: string,
  now = new Date(),
): SearchDateRange {
  if (preset === 'any') return {}
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
    return { from: start.toISOString(), to: end.toISOString() }
  }
  if (preset === 'week') {
    const weekday = (now.getDay() + 6) % 7
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - weekday)
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
    return { from: start.toISOString(), to: end.toISOString() }
  }
  let from: string | undefined
  let to: string | undefined
  if (fromDate.trim()) {
    if (!DATE_ONLY.test(fromDate)) return { error: 'La fecha inicial no es válida.' }
    const start = new Date(`${fromDate}T00:00:00`)
    if (Number.isNaN(start.getTime())) return { error: 'La fecha inicial no es válida.' }
    from = start.toISOString()
  }
  if (toDate.trim()) {
    if (!DATE_ONLY.test(toDate)) return { error: 'La fecha final no es válida.' }
    const end = new Date(`${toDate}T23:59:59.999`)
    if (Number.isNaN(end.getTime())) return { error: 'La fecha final no es válida.' }
    to = end.toISOString()
  }
  if (from && to && from > to) {
    return { error: 'La fecha inicial no puede ser posterior a la final.' }
  }
  return { from, to }
}

export interface SearchGroup {
  type: SearchContentType
  label: string
  items: SearchResult[]
}

export function groupSearchResults(results: SearchResult[]): SearchGroup[] {
  const groups: SearchGroup[] = []
  for (const type of SEARCH_TYPES) {
    const items = results.filter((result) => result.type === type)
    if (items.length > 0) groups.push({ type, label: SEARCH_TYPE_LABELS[type], items })
  }
  return groups
}

export function flattenSearchGroups(groups: SearchGroup[]): SearchResult[] {
  return groups.flatMap((group) => group.items)
}
