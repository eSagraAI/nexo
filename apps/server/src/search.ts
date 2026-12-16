import {
  type ForumTopicState,
  SEARCH_MAX_RESULTS_PER_TYPE,
  type SearchContentType,
  type SearchListResult,
  type SearchMessageResult,
  type SearchNoteResult,
  type SearchPersonResult,
  type SearchResponse,
  type SearchResult,
  type SearchTextPart,
  type SearchTopicResult,
  type UserSummary,
} from '@nexo/shared'
import { all, type Db, get } from './db.js'
import { HttpError } from './errors.js'
import {
  getChannelById,
  getUserById,
  isChannelMember,
  type MessageRow,
  toActivityChannel,
  toUserSummary,
} from './store.js'

export const SEARCH_CONTENT_TYPES: SearchContentType[] = [
  'message',
  'topic',
  'note',
  'list',
  'person',
]

export interface GlobalSearchOptions {
  query: string
  channelId?: string
  authorId?: string
  types?: SearchContentType[]
  from?: string
  to?: string
  limitPerType?: number
}

interface FtsRow {
  kind: SearchContentType
  entity_id: string
  channel_id: string
  author_id: string
  created_at: string
  updated_at: string
  title: string
  body: string
}

interface TopicSearchRow {
  id: string
  channel_id: string
  message_id: string
  title: string
  state: ForumTopicState
  tags: string
  created_by: string
  created_at: string
  last_activity_at: string
}

interface NoteSearchRow {
  id: string
  channel_id: string
  title: string
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
}

interface ListSearchRow {
  id: string
  channel_id: string
  title: string
  description: string
  created_by: string
  created_at: string
  updated_at: string
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

export function normalizeSearchDate(
  raw: string | undefined,
  endOfDay: boolean,
): string | undefined {
  const value = (raw ?? '').trim()
  if (!value) return undefined
  if (DATE_ONLY.test(value)) {
    const suffix = endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'
    const parsed = new Date(`${value}${suffix}`)
    if (Number.isNaN(parsed.getTime())) throw new HttpError(400, 'La fecha no es válida.')
    return parsed.toISOString()
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) throw new HttpError(400, 'La fecha no es válida.')
  return parsed.toISOString()
}

export function tokenizeSearchQuery(query: string): string[] {
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const match of query.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0]
    if (!token || seen.has(token)) continue
    seen.add(token)
    tokens.push(token)
    if (tokens.length >= 8) break
  }
  return tokens
}

function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function foldWithMap(text: string): { folded: string; map: number[] } {
  let folded = ''
  const map: number[] = []
  let offset = 0
  for (const char of text) {
    const base = foldText(char)
    for (let index = 0; index < base.length; index += 1) {
      folded += base[index]
      map.push(offset)
    }
    offset += char.length
  }
  map.push(text.length)
  return { folded, map }
}

function isWordCharacter(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char)
}

function matchRanges(folded: string, tokens: string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const token of tokens) {
    const needle = foldText(token)
    if (!needle) continue
    let from = 0
    while (from < folded.length) {
      const index = folded.indexOf(needle, from)
      if (index < 0) break
      if (index > 0 && isWordCharacter(folded[index - 1])) {
        from = index + 1
        continue
      }
      let end = index + needle.length
      while (end < folded.length && isWordCharacter(folded[end])) end += 1
      ranges.push([index, end])
      from = Math.max(end, index + 1)
    }
  }
  ranges.sort((left, right) => left[0] - right[0] || left[1] - right[1])
  const merged: Array<[number, number]> = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([range[0], range[1]])
  }
  return merged
}

export function highlightSearchText(text: string, tokens: string[]): SearchTextPart[] {
  if (!text) return []
  const { folded, map } = foldWithMap(text)
  const ranges = matchRanges(folded, tokens)
  if (ranges.length === 0) return [{ text, match: false }]
  const parts: SearchTextPart[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    const originalStart = map[start] ?? text.length
    const originalEnd = map[end] ?? text.length
    if (originalStart > cursor) {
      parts.push({ text: text.slice(cursor, originalStart), match: false })
    }
    if (originalEnd > originalStart) {
      parts.push({ text: text.slice(originalStart, originalEnd), match: true })
      cursor = originalEnd
    }
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false })
  return parts
}

export function buildSearchSnippet(
  text: string,
  tokens: string[],
  maxLength = 170,
): { snippet: string; parts: SearchTextPart[] } {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return { snippet: '', parts: [] }
  if (clean.length <= maxLength) {
    const parts = highlightSearchText(clean, tokens)
    return { snippet: parts.map((part) => part.text).join(''), parts }
  }
  const { folded, map } = foldWithMap(clean)
  const ranges = matchRanges(folded, tokens)
  const first = ranges[0]
  const matchStart = first ? (map[first[0]] ?? 0) : 0
  const matchEnd = first ? (map[first[1]] ?? clean.length) : 0
  let start = Math.max(0, matchStart - Math.floor(maxLength * 0.35))
  if (start > 0) {
    const space = clean.indexOf(' ', start)
    if (space >= 0 && space < matchStart) start = space + 1
  }
  let end = Math.min(clean.length, Math.max(start + maxLength, matchEnd))
  if (end < clean.length) {
    const space = clean.lastIndexOf(' ', end)
    if (space > matchEnd) end = space
  }
  if (end <= start) end = Math.min(clean.length, start + maxLength)
  const slice = clean.slice(start, end)
  const parts: SearchTextPart[] = []
  if (start > 0) parts.push({ text: '… ', match: false })
  parts.push(...highlightSearchText(slice, tokens))
  if (end < clean.length) parts.push({ text: ' …', match: false })
  return { snippet: parts.map((part) => part.text).join(''), parts }
}

function parseTopicTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === 'string').slice(0, 5)
      : []
  } catch {
    return []
  }
}

function emptyCounts(): Record<SearchContentType, number> {
  return { message: 0, topic: 0, note: 0, list: 0, person: 0 }
}

function searchType(
  db: Db,
  workspaceId: string,
  viewerId: string,
  type: SearchContentType,
  matchQuery: string,
  tokens: string[],
  options: GlobalSearchOptions,
  limit: number,
): SearchResult[] {
  const clauses = ['search_fts MATCH ?', 'workspace_id = ?', 'kind = ?']
  const params: Array<string | number> = [matchQuery, workspaceId, type]
  if (type !== 'person') {
    clauses.push(
      'EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = search_fts.channel_id AND cm.user_id = ?)',
    )
    params.push(viewerId)
  }
  if (options.channelId) {
    if (type === 'person') {
      clauses.push(
        'EXISTS (SELECT 1 FROM channel_members cpm WHERE cpm.channel_id = ? AND cpm.user_id = search_fts.entity_id)',
      )
    } else {
      clauses.push('search_fts.channel_id = ?')
    }
    params.push(options.channelId)
  }
  if (options.authorId) {
    clauses.push(type === 'person' ? 'search_fts.entity_id = ?' : 'search_fts.author_id = ?')
    params.push(options.authorId)
  }
  if (options.from) {
    clauses.push("COALESCE(NULLIF(search_fts.updated_at, ''), search_fts.created_at) >= ?")
    params.push(options.from)
  }
  if (options.to) {
    clauses.push("COALESCE(NULLIF(search_fts.updated_at, ''), search_fts.created_at) <= ?")
    params.push(options.to)
  }
  params.push(limit)
  const rows = all<FtsRow>(
    db,
    `SELECT kind, entity_id, channel_id, author_id, created_at, updated_at, title, body,
            bm25(search_fts, 0, 0, 0, 0, 0, 0, 0, 5.0, 1.0) AS rank
     FROM search_fts
     WHERE ${clauses.join(' AND ')}
     ORDER BY rank ASC, updated_at DESC
     LIMIT ?`,
    ...params,
  )
  const results: SearchResult[] = []
  for (const fts of rows) {
    const result = buildResult(db, fts, type, viewerId, tokens)
    if (result) results.push(result)
  }
  return results
}

function buildResult(
  db: Db,
  fts: FtsRow,
  type: SearchContentType,
  viewerId: string,
  tokens: string[],
): SearchResult | null {
  if (type === 'message') {
    const row = get<MessageRow>(
      db,
      'SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL',
      fts.entity_id,
    )
    if (!row) return null
    const channelRow = getChannelById(db, row.channel_id)
    const author = getUserById(db, row.user_id)
    if (!channelRow || !author) return null
    const authorSummary = toUserSummary(author)
    const channel = toActivityChannel(db, channelRow, viewerId)
    const title = authorSummary.name
    const { snippet, parts } = buildSearchSnippet(row.content, tokens)
    const result: SearchMessageResult = {
      id: `message:${row.id}`,
      type: 'message',
      title,
      titleParts: highlightSearchText(title, tokens),
      snippet,
      snippetParts: parts,
      author: authorSummary,
      channel,
      createdAt: row.created_at,
      updatedAt: row.edited_at ?? row.created_at,
      messageId: row.id,
      parentId: row.parent_id,
      seq: row.seq,
    }
    return result
  }
  if (type === 'topic') {
    const topic = get<TopicSearchRow>(
      db,
      'SELECT id, channel_id, message_id, title, state, tags, created_by, created_at, last_activity_at FROM forum_topics WHERE id = ?',
      fts.entity_id,
    )
    if (!topic) return null
    const root = get<{ content: string; deleted_at: string | null }>(
      db,
      'SELECT content, deleted_at FROM messages WHERE id = ?',
      topic.message_id,
    )
    if (!root || root.deleted_at) return null
    const channelRow = getChannelById(db, topic.channel_id)
    const author = getUserById(db, topic.created_by)
    if (!channelRow || !author) return null
    const authorSummary = toUserSummary(author)
    const channel = toActivityChannel(db, channelRow, viewerId)
    const tags = parseTopicTags(topic.tags)
    const snippetSource = [tags.length ? `Etiquetas: ${tags.join(', ')}` : '', root.content]
      .filter(Boolean)
      .join(' · ')
    const { snippet, parts } = buildSearchSnippet(snippetSource, tokens)
    const result: SearchTopicResult = {
      id: `topic:${topic.id}`,
      type: 'topic',
      title: topic.title,
      titleParts: highlightSearchText(topic.title, tokens),
      snippet,
      snippetParts: parts,
      author: authorSummary,
      channel,
      createdAt: topic.created_at,
      updatedAt: topic.last_activity_at,
      topicId: topic.id,
      messageId: topic.message_id,
    }
    return result
  }
  if (type === 'note') {
    const note = get<NoteSearchRow>(
      db,
      'SELECT id, channel_id, title, created_by, updated_by, created_at, updated_at FROM notes WHERE id = ?',
      fts.entity_id,
    )
    if (!note) return null
    const channelRow = getChannelById(db, note.channel_id)
    if (!channelRow) return null
    const authorRow = getUserById(db, note.updated_by ?? note.created_by)
    const author = authorRow ? toUserSummary(authorRow) : null
    const channel = toActivityChannel(db, channelRow, viewerId)
    const { snippet, parts } = buildSearchSnippet(fts.body, tokens)
    const result: SearchNoteResult = {
      id: `note:${note.id}`,
      type: 'note',
      title: note.title,
      titleParts: highlightSearchText(note.title, tokens),
      snippet,
      snippetParts: parts,
      author,
      channel,
      createdAt: note.created_at,
      updatedAt: note.updated_at,
      noteId: note.id,
    }
    return result
  }
  if (type === 'list') {
    const list = get<
      Pick<
        ListSearchRow,
        'id' | 'channel_id' | 'title' | 'created_by' | 'created_at' | 'updated_at'
      >
    >(
      db,
      'SELECT id, channel_id, title, created_by, created_at, updated_at FROM lists WHERE id = ?',
      fts.entity_id,
    )
    if (!list) return null
    const channelRow = getChannelById(db, list.channel_id)
    if (!channelRow) return null
    const authorRow = getUserById(db, list.created_by)
    const author = authorRow ? toUserSummary(authorRow) : null
    const channel = toActivityChannel(db, channelRow, viewerId)
    const { snippet, parts } = buildSearchSnippet(fts.body, tokens)
    const result: SearchListResult = {
      id: `list:${list.id}`,
      type: 'list',
      title: list.title,
      titleParts: highlightSearchText(list.title, tokens),
      snippet,
      snippetParts: parts,
      author,
      channel,
      createdAt: list.created_at,
      updatedAt: list.updated_at,
      listId: list.id,
    }
    return result
  }
  const user = getUserById(db, fts.entity_id)
  if (!user) return null
  const summary: UserSummary = toUserSummary(user)
  const title = summary.name
  const snippetSource = [summary.name, summary.title, summary.statusText, user.email]
    .filter(Boolean)
    .join(' · ')
  const { snippet, parts } = buildSearchSnippet(snippetSource, tokens)
  const result: SearchPersonResult = {
    id: `person:${summary.id}`,
    type: 'person',
    title,
    titleParts: highlightSearchText(title, tokens),
    snippet,
    snippetParts: parts,
    author: null,
    channel: null,
    createdAt: user.created_at,
    updatedAt: user.created_at,
    userId: summary.id,
    user: summary,
  }
  return result
}

export function globalSearch(
  db: Db,
  workspaceId: string,
  viewerId: string,
  options: GlobalSearchOptions,
): SearchResponse {
  const started = performance.now()
  const tokens = tokenizeSearchQuery(options.query)
  if (tokens.length === 0) {
    throw new HttpError(400, 'La búsqueda necesita letras o números.')
  }
  if (options.from && options.to && options.from > options.to) {
    throw new HttpError(400, 'La fecha inicial no puede ser posterior a la final.')
  }
  const counts = emptyCounts()
  if (options.channelId && !isChannelMember(db, options.channelId, viewerId)) {
    return { results: [], counts, total: 0, tookMs: 0 }
  }
  const matchQuery = tokens.map((token) => `"${token.replace(/"/g, '')}"*`).join(' AND ')
  const limit = Math.min(
    Math.max(Math.trunc(options.limitPerType ?? SEARCH_MAX_RESULTS_PER_TYPE), 1),
    20,
  )
  const selected = options.types?.length
    ? SEARCH_CONTENT_TYPES.filter((type) => options.types?.includes(type))
    : SEARCH_CONTENT_TYPES
  const results: SearchResult[] = []
  for (const type of selected) {
    const typeResults = searchType(
      db,
      workspaceId,
      viewerId,
      type,
      matchQuery,
      tokens,
      options,
      limit,
    )
    counts[type] = typeResults.length
    results.push(...typeResults)
  }
  return {
    results,
    counts,
    total: results.length,
    tookMs: Math.round((performance.now() - started) * 10) / 10,
  }
}
