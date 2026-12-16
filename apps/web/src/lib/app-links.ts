export type AppLinkType = 'note' | 'list' | 'topic' | 'message'

export interface AppLink {
  type: AppLinkType
  id: string
}

const PATH_PATTERN = /^\/(notes|lists|forum\/topics|m)\/([A-Za-z0-9_-]+)\/?$/
const QUERY_KEYS: Record<string, AppLinkType> = {
  note: 'note',
  list: 'list',
  topic: 'topic',
  message: 'message',
}

function currentOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : 'http://nexo.local'
}

export function parseAppLink(raw: string, origin = currentOrigin()): AppLink | null {
  const value = raw.trim()
  if (!value) return null
  let url: URL
  try {
    url = new URL(value, origin)
  } catch {
    return null
  }
  if (url.origin !== origin) return null
  const pathMatch = url.pathname.match(PATH_PATTERN)
  if (pathMatch?.[1] && pathMatch[2]) {
    const kind = pathMatch[1]
    const id = pathMatch[2]
    if (kind === 'notes') return { type: 'note', id }
    if (kind === 'lists') return { type: 'list', id }
    if (kind === 'm') return { type: 'message', id }
    return { type: 'topic', id }
  }
  for (const [key, type] of Object.entries(QUERY_KEYS)) {
    const id = url.searchParams.get(key)
    if (id && /^[A-Za-z0-9_-]+$/.test(id)) return { type, id }
  }
  return null
}

export function parseLocationTarget(): AppLink | null {
  if (typeof window === 'undefined') return null
  return parseAppLink(`${window.location.pathname}${window.location.search}`)
}

export function appLinkPath(link: AppLink): string {
  if (link.type === 'note') return `/notes/${link.id}`
  if (link.type === 'list') return `/lists/${link.id}`
  if (link.type === 'message') return `/m/${link.id}`
  return `/forum/topics/${link.id}`
}

export function appLinkUrl(link: AppLink, origin = currentOrigin()): string {
  return `${origin}${appLinkPath(link)}`
}

export function appLinkLabel(type: AppLinkType): string {
  if (type === 'note') return 'Nota'
  if (type === 'list') return 'Lista'
  if (type === 'message') return 'Mensaje'
  return 'Tema del foro'
}
