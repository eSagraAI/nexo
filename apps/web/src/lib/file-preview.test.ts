import {
  FILE_PREVIEW_TEXT_MAX_BYTES,
  filePreviewContentType,
  filePreviewKind,
  isFilePreviewInline,
  isFilePreviewTooLarge,
} from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  CSV_PREVIEW_MAX_COLUMNS,
  CSV_PREVIEW_MAX_ROWS,
  countPdfPages,
  detectCsvDelimiter,
  formatMediaTime,
  parseCsvPreview,
  pdfThumbnailUrl,
  pdfViewerUrl,
  stepZoom,
} from './file-preview'

describe('clasificación de vista previa', () => {
  it('clasifica por MIME y usa la extensión cuando el MIME es genérico', () => {
    expect(filePreviewKind('image/png', 'foto.png')).toBe('image')
    expect(filePreviewKind('application/pdf', 'doc.pdf')).toBe('pdf')
    expect(filePreviewKind('video/mp4', 'clip.mp4')).toBe('video')
    expect(filePreviewKind('audio/mpeg', 'voz.mp3')).toBe('audio')
    expect(filePreviewKind('text/markdown', 'README.md')).toBe('markdown')
    expect(filePreviewKind('text/csv', 'tabla.csv')).toBe('csv')
    expect(filePreviewKind('text/plain', 'notas.txt')).toBe('text')
    expect(filePreviewKind('application/octet-stream', 'FOTO.JPG')).toBe('image')
    expect(filePreviewKind('application/octet-stream', 'hoja.csv')).toBe('csv')
  })

  it('deja fuera tipos activos y desconocidos', () => {
    expect(filePreviewKind('text/html', 'pagina.html')).toBe('unsupported')
    expect(filePreviewKind('image/svg+xml', 'icono.svg')).toBe('unsupported')
    expect(filePreviewKind('application/zip', 'paquete.zip')).toBe('unsupported')
  })

  it('sirve MIME seguros y nunca HTML ni SVG inline', () => {
    expect(filePreviewContentType('text/markdown', 'nota.md')).toBe('text/plain; charset=utf-8')
    expect(filePreviewContentType('text/plain', 'codigo.html')).toBe('text/plain; charset=utf-8')
    expect(filePreviewContentType('text/csv', 'datos.csv')).toBe('text/csv; charset=utf-8')
    expect(filePreviewContentType('image/png', 'foto.png')).toBe('image/png')
    expect(filePreviewContentType('image/svg+xml', 'icono.svg')).toBe('application/octet-stream')
    expect(filePreviewContentType('text/html', 'pagina.html')).toBe('application/octet-stream')
    expect(filePreviewContentType('video/mp4', 'clip.mp4')).toBe('video/mp4')
  })

  it('aplica el límite de tamaño solo a texto, Markdown y CSV', () => {
    expect(isFilePreviewTooLarge('text', FILE_PREVIEW_TEXT_MAX_BYTES)).toBe(false)
    expect(isFilePreviewTooLarge('text', FILE_PREVIEW_TEXT_MAX_BYTES + 1)).toBe(true)
    expect(isFilePreviewTooLarge('csv', FILE_PREVIEW_TEXT_MAX_BYTES + 1)).toBe(true)
    expect(isFilePreviewTooLarge('markdown', FILE_PREVIEW_TEXT_MAX_BYTES + 1)).toBe(true)
    expect(isFilePreviewTooLarge('image', FILE_PREVIEW_TEXT_MAX_BYTES + 1)).toBe(false)
    expect(isFilePreviewTooLarge('pdf', FILE_PREVIEW_TEXT_MAX_BYTES + 1)).toBe(false)
    expect(isFilePreviewInline('text', FILE_PREVIEW_TEXT_MAX_BYTES + 1)).toBe(false)
    expect(isFilePreviewInline('video', FILE_PREVIEW_TEXT_MAX_BYTES + 1)).toBe(true)
    expect(isFilePreviewInline('unsupported', 10)).toBe(false)
  })
})

describe('utilidades del visor', () => {
  it('formatea tiempos de audio y vídeo', () => {
    expect(formatMediaTime(0)).toBe('0:00')
    expect(formatMediaTime(65.7)).toBe('1:05')
    expect(formatMediaTime(3661)).toBe('1:01:01')
    expect(formatMediaTime(Number.NaN)).toBe('0:00')
    expect(formatMediaTime(-2)).toBe('0:00')
  })

  it('ajusta el zoom con límites', () => {
    expect(stepZoom(1, 1)).toBe(1.25)
    expect(stepZoom(1, -1)).toBe(0.75)
    expect(stepZoom(0.5, -1)).toBe(0.5)
    expect(stepZoom(4, 1)).toBe(4)
  })

  it('construye fragmentos de PDF para visor y miniatura', () => {
    expect(pdfViewerUrl('/api/files/a/content', 3, 1.25)).toBe(
      '/api/files/a/content#page=3&zoom=125&toolbar=0&navpanes=0',
    )
    expect(pdfViewerUrl('/api/files/a/content#page=9', 0, 99)).toBe(
      '/api/files/a/content#page=1&zoom=400&toolbar=0&navpanes=0',
    )
    expect(pdfThumbnailUrl('/api/files/a/content')).toBe(
      '/api/files/a/content#page=1&toolbar=0&navpanes=0&view=FitH',
    )
  })

  it('cuenta páginas de un PDF sencillo', () => {
    const pdf = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >> endobj\n3 0 obj << /Type /Page >> endobj\n4 0 obj << /Type /Page >> endobj',
    )
    expect(countPdfPages(pdf)).toBe(2)
    expect(countPdfPages(new Uint8Array())).toBeNull()
    expect(countPdfPages(new TextEncoder().encode('sin paginas'))).toBeNull()
  })

  it('detecta el delimitador de CSV', () => {
    expect(detectCsvDelimiter('a,b,c\n1,2,3')).toBe(',')
    expect(detectCsvDelimiter('a;b;c\n1;2;3')).toBe(';')
    expect(detectCsvDelimiter('a\tb\n1\t2')).toBe('\t')
    expect(detectCsvDelimiter('"a,b";c\n1;2')).toBe(';')
  })

  it('parsea CSV con comillas, comas, saltos internos y CRLF', () => {
    const parsed = parseCsvPreview(
      '\uFEFFnombre,nota\r\n"Ana","Hola, ""mundo"""\r\nLuis,"línea 1\nlínea 2"\r\n',
    )
    expect(parsed.rows).toEqual([
      ['nombre', 'nota'],
      ['Ana', 'Hola, "mundo"'],
      ['Luis', 'línea 1\nlínea 2'],
    ])
    expect(parsed.delimiter).toBe(',')
    expect(parsed.truncatedRows).toBe(false)
    expect(parsed.truncatedColumns).toBe(false)
  })

  it('parsea CSV con punto y coma y campos vacíos', () => {
    const parsed = parseCsvPreview('a;b;c\n1;;3\n;2;')
    expect(parsed.rows).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
      ['', '2', ''],
    ])
    expect(parseCsvPreview('')).toEqual({
      rows: [],
      delimiter: ',',
      truncatedRows: false,
      truncatedColumns: false,
    })
  })

  it('limita filas y columnas del CSV', () => {
    const wideHeader = Array.from({ length: CSV_PREVIEW_MAX_COLUMNS + 5 }, (_, i) => `c${i}`).join(
      ',',
    )
    const manyRows = Array.from({ length: CSV_PREVIEW_MAX_ROWS + 3 }, (_, i) => `f${i},x`).join(
      '\n',
    )
    const wide = parseCsvPreview(wideHeader)
    expect(wide.rows[0]).toHaveLength(CSV_PREVIEW_MAX_COLUMNS)
    expect(wide.truncatedColumns).toBe(true)
    expect(wide.truncatedRows).toBe(false)
    const tall = parseCsvPreview(manyRows)
    expect(tall.rows).toHaveLength(CSV_PREVIEW_MAX_ROWS)
    expect(tall.truncatedRows).toBe(true)
  })
})
