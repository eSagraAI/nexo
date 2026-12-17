export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; value: string }
  | { type: 'mention'; value: string }
  | { type: 'emoji'; value: string }

export interface CodeSegment {
  type: 'text' | 'code'
  value: string
}

export function splitCodeBlocks(content: string): CodeSegment[] {
  const parts = content.split('```')
  return parts.map((value, index) => ({
    type: index % 2 === 1 ? 'code' : 'text',
    value: index % 2 === 1 ? value.replace(/^[a-zA-Z0-9_-]+\n/, '') : value,
  }))
}

const INLINE_PATTERN =
  /(\*\*[^*\n]+\*\*|_[^_\n]+_|`[^`\n]+`|https?:\/\/[^\s<]+|@[\p{L}\p{N}._-]+|(?<![\p{L}\p{N}_]):[a-z0-9][a-z0-9_+-]{1,31}:(?![\p{L}\p{N}_]))/gu

export function tokenizeInline(line: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let lastIndex = 0
  for (const match of line.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0
    if (index > lastIndex) {
      tokens.push({ type: 'text', value: line.slice(lastIndex, index) })
    }
    const raw = match[0]
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) })
    } else if (raw.startsWith('_') && raw.endsWith('_')) {
      tokens.push({ type: 'italic', value: raw.slice(1, -1) })
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) })
    } else if (raw.startsWith('@')) {
      tokens.push({ type: 'mention', value: raw })
    } else if (raw.startsWith(':') && raw.endsWith(':')) {
      tokens.push({ type: 'emoji', value: raw.slice(1, -1) })
    } else {
      tokens.push({ type: 'link', value: raw })
    }
    lastIndex = index + raw.length
  }
  if (lastIndex < line.length) {
    tokens.push({ type: 'text', value: line.slice(lastIndex) })
  }
  if (tokens.length === 0) tokens.push({ type: 'text', value: line })
  return tokens
}
