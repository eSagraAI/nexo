import type { FilePreviewKind } from '@nexo/shared'

export const PREVIEW_ZOOM_MIN = 0.5
export const PREVIEW_ZOOM_MAX = 4
export const PREVIEW_ZOOM_STEP = 0.25
export const CSV_PREVIEW_MAX_ROWS = 500
export const CSV_PREVIEW_MAX_COLUMNS = 50

export function previewKindLabel(kind: FilePreviewKind): string {
  switch (kind) {
    case 'image':
      return 'Imagen'
    case 'pdf':
      return 'PDF'
    case 'video':
      return 'Vídeo'
    case 'audio':
      return 'Audio'
    case 'markdown':
      return 'Markdown'
    case 'csv':
      return 'CSV'
    case 'text':
      return 'Texto'
    default:
      return 'Archivo'
  }
}

export function stepZoom(current: number, direction: 1 | -1): number {
  const next = Math.round((current + direction * PREVIEW_ZOOM_STEP) * 100) / 100
  return Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, next))
}

export function formatMediaTime(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = String(total % 60).padStart(2, '0')
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${secs}`
  return `${minutes}:${secs}`
}

function baseUrl(url: string): string {
  const hash = url.indexOf('#')
  return hash >= 0 ? url.slice(0, hash) : url
}

export function pdfViewerUrl(url: string, page: number, zoom: number): string {
  const safePage = Math.max(1, Math.floor(page))
  const safeZoom = Math.min(
    PREVIEW_ZOOM_MAX,
    Math.max(PREVIEW_ZOOM_MIN, Math.round(zoom * 100) / 100),
  )
  return `${baseUrl(url)}#page=${safePage}&zoom=${Math.round(safeZoom * 100)}&toolbar=0&navpanes=0`
}

export function pdfThumbnailUrl(url: string): string {
  return `${baseUrl(url)}#page=1&toolbar=0&navpanes=0&view=FitH`
}

/** Cuenta páginas en PDF sin comprimir; devuelve null si no puede estimarlo. */
export function countPdfPages(bytes: Uint8Array): number | null {
  if (bytes.length === 0) return null
  try {
    const text = new TextDecoder('latin1').decode(bytes)
    const matches = text.match(/\/Type\s*\/Page\b/g)
    return matches && matches.length > 0 ? matches.length : null
  } catch {
    return null
  }
}

export interface CsvPreview {
  rows: string[][]
  delimiter: string
  truncatedRows: boolean
  truncatedColumns: boolean
}

export function detectCsvDelimiter(input: string): string {
  const sample = input.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  for (let i = 0; i < sample.length; i += 1) {
    const char = sample[i]
    if (char === '"') {
      if (inQuotes && sample[i + 1] === '"') i += 1
      else inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && char && char in counts) counts[char] = (counts[char] ?? 0) + 1
  }
  let best = ','
  let bestCount = 0
  for (const candidate of [',', ';', '\t']) {
    const count = counts[candidate] ?? 0
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

/** Parsea CSV pequeño con comillas, saltos de línea internos y límite de filas/columnas. */
export function parseCsvPreview(input: string): CsvPreview {
  const text = input.replace(/^\uFEFF/, '')
  const delimiter = detectCsvDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let lineHasContent = false
  let truncatedRows = false
  let truncatedColumns = false

  const endField = () => {
    if (row.length < CSV_PREVIEW_MAX_COLUMNS) row.push(field)
    else truncatedColumns = true
    field = ''
  }
  const endRow = () => {
    endField()
    if (rows.length < CSV_PREVIEW_MAX_ROWS) rows.push(row)
    else truncatedRows = true
    row = []
    lineHasContent = false
  }

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] ?? ''
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"' && field.length === 0) {
      inQuotes = true
      lineHasContent = true
      continue
    }
    if (char === delimiter) {
      lineHasContent = true
      endField()
      continue
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i += 1
      if (lineHasContent) endRow()
      else {
        row = []
        field = ''
        lineHasContent = false
      }
      continue
    }
    lineHasContent = true
    field += char
  }
  if (lineHasContent) endRow()

  return { rows, delimiter, truncatedRows, truncatedColumns }
}
