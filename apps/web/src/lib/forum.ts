import type { ChannelSummary, ForumSort, ForumTopicState, WorkspaceRole } from '@nexo/shared'

export const FORUM_STATE_LABELS: Record<ForumTopicState, string> = {
  open: 'Abierto',
  resolved: 'Resuelto',
  closed: 'Cerrado',
}

export function parseTagInput(value: string): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const raw of value.split(',')) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 24)
    if (!tag) continue
    const key = tag.toLocaleLowerCase('es')
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  return tags.slice(0, 5)
}

export function buildForumQuery(params: {
  q?: string
  tag?: string
  state?: ForumTopicState
  authorId?: string
  sort?: ForumSort
}): string {
  const search = new URLSearchParams()
  const q = params.q?.trim()
  if (q) search.set('q', q)
  if (params.tag) search.set('tag', params.tag)
  if (params.state) search.set('state', params.state)
  if (params.authorId) search.set('authorId', params.authorId)
  if (params.sort && params.sort !== 'activity') search.set('sort', params.sort)
  const value = search.toString()
  return value ? `?${value}` : ''
}

export function isForumModerator(
  channel: Pick<ChannelSummary, 'createdBy'>,
  userId: string,
  workspaceRole: WorkspaceRole | undefined,
): boolean {
  return workspaceRole === 'owner' || workspaceRole === 'admin' || channel.createdBy === userId
}

export function isForumChannel(
  channel: Pick<ChannelSummary, 'kind' | 'channelType'> | null,
): boolean {
  return Boolean(channel && channel.kind !== 'dm' && channel.channelType === 'forum')
}
