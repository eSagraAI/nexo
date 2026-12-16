export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '·'
  const first = words[0]?.[0] ?? ''
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : ''
  return (first + last).toUpperCase()
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}

export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

export function messagesMentionUser(content: string, name: string): boolean {
  const first = firstNameOf(name)
  if (!first) return false
  const pattern = new RegExp(
    `(?:^|[^\\p{L}\\p{N}_@])@${escapeRegExp(first)}(?![\\p{L}\\p{N}_])`,
    'iu',
  )
  return pattern.test(content)
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export interface HighlightPart {
  text: string
  match: boolean
}

export function highlightParts(text: string, query: string): HighlightPart[] {
  const needle = query.trim()
  if (!needle) return [{ text, match: false }]
  const parts: HighlightPart[] = []
  const lowerText = text.toLocaleLowerCase('es')
  const lowerNeedle = needle.toLocaleLowerCase('es')
  let cursor = 0
  while (cursor < text.length) {
    const index = lowerText.indexOf(lowerNeedle, cursor)
    if (index === -1) {
      parts.push({ text: text.slice(cursor), match: false })
      break
    }
    if (index > cursor) parts.push({ text: text.slice(cursor, index), match: false })
    parts.push({ text: text.slice(index, index + needle.length), match: true })
    cursor = index + needle.length
  }
  return parts.length > 0 ? parts : [{ text, match: false }]
}
