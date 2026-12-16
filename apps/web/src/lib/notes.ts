import type { NoteBlock, NoteBlockType, NoteDocument, ServerNoteOp } from '@nexo/shared'

export const NOTE_BLOCK_OPTIONS: Array<{ type: NoteBlockType; label: string }> = [
  { type: 'paragraph', label: 'Párrafo' },
  { type: 'heading1', label: 'Título 1' },
  { type: 'heading2', label: 'Título 2' },
  { type: 'todo', label: 'Casilla' },
  { type: 'bullet', label: 'Lista con viñetas' },
  { type: 'numbered', label: 'Lista numerada' },
  { type: 'quote', label: 'Cita' },
  { type: 'code', label: 'Código' },
  { type: 'link', label: 'Enlace' },
  { type: 'image', label: 'Imagen' },
  { type: 'table', label: 'Tabla' },
]

export function makeBlockId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `b-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }
}

export function createNoteBlock(type: NoteBlockType, text = ''): NoteBlock {
  const block: NoteBlock = { id: makeBlockId(), type, text }
  if (type === 'todo') block.checked = false
  if (type === 'image' || type === 'link') block.url = ''
  if (type === 'table') {
    block.rows = [
      ['', ''],
      ['', ''],
    ]
  }
  return block
}

export function blockTypeLabel(type: NoteBlockType): string {
  return NOTE_BLOCK_OPTIONS.find((option) => option.type === type)?.label ?? 'Párrafo'
}

export function blockPlaceholder(type: NoteBlockType): string {
  switch (type) {
    case 'heading1':
      return 'Título de la nota'
    case 'heading2':
      return 'Subtítulo'
    case 'todo':
      return 'Tarea pendiente'
    case 'bullet':
      return 'Elemento de la lista'
    case 'numbered':
      return 'Paso numerado'
    case 'quote':
      return 'Cita o idea destacada'
    case 'code':
      return 'Escribe código…'
    case 'link':
      return 'Texto del enlace'
    case 'image':
      return 'Pie de imagen (opcional)'
    default:
      return 'Escribe algo…'
  }
}

export function blockToPlainText(block: NoteBlock): string {
  if (block.type === 'table') {
    return (block.rows ?? [])
      .map((row) => row.filter(Boolean).join(' | '))
      .filter(Boolean)
      .join('\n')
  }
  if (block.type === 'image') return block.text || block.url || ''
  if (block.type === 'link') return [block.text, block.url].filter(Boolean).join(' · ')
  return block.text
}

export function noteWordCount(document: NoteDocument): number {
  const text = document.blocks.map(blockToPlainText).join(' ').trim()
  if (!text) return 0
  return text.split(/\s+/).length
}

/** Mismo merge de tres vías que aplica el servidor para ediciones de texto. */
export function mergeNoteText(base: string, current: string, incoming: string): string {
  if (incoming === current) return current
  if (base === current) return incoming
  if (base === incoming) return current
  const singleEdit = (from: string, to: string) => {
    let start = 0
    const maxStart = Math.min(from.length, to.length)
    while (start < maxStart && from[start] === to[start]) start += 1
    let fromEnd = from.length
    let toEnd = to.length
    while (fromEnd > start && toEnd > start && from[fromEnd - 1] === to[toEnd - 1]) {
      fromEnd -= 1
      toEnd -= 1
    }
    return { start, end: fromEnd, insert: to.slice(start, toEnd) }
  }
  const applied = singleEdit(base, current)
  const next = singleEdit(base, incoming)
  const delta = applied.insert.length - (applied.end - applied.start)
  const applyAt = (start: number, end: number, insert: string): string =>
    current.slice(0, start) + insert + current.slice(end)
  if (next.end <= applied.start) return applyAt(next.start, next.end, next.insert)
  if (next.start >= applied.end) {
    const start = next.start + delta
    const end = next.end + delta
    return applyAt(Math.max(0, start), Math.max(0, end), next.insert)
  }
  const start = Math.min(next.start, current.length)
  const end = Math.min(current.length, start + Math.max(0, next.end - next.start))
  return applyAt(start, end, next.insert)
}

export function applyServerOp(document: NoteDocument, op: ServerNoteOp): NoteDocument {
  const blocks = document.blocks
  if (op.type === 'edit') {
    let changed = false
    const next = blocks.map((block) => {
      if (block.id !== op.blockId || block.text === op.text) return block
      changed = true
      return { ...block, text: op.text }
    })
    return changed ? { blocks: next } : document
  }
  if (op.type === 'insert') {
    if (blocks.some((block) => block.id === op.block.id)) return document
    const next = [...blocks]
    if (op.afterId) {
      const index = next.findIndex((block) => block.id === op.afterId)
      if (index === -1) next.push(op.block)
      else next.splice(index + 1, 0, op.block)
    } else {
      next.unshift(op.block)
    }
    return { blocks: next }
  }
  if (op.type === 'set') {
    let changed = false
    const next = blocks.map((block) => {
      if (block.id !== op.block.id) return block
      changed = true
      return op.block
    })
    return changed ? { blocks: next } : document
  }
  if (op.type === 'delete') {
    if (blocks.length <= 1) return document
    const next = blocks.filter((block) => block.id !== op.blockId)
    return next.length === blocks.length ? document : { blocks: next }
  }
  return document
}
