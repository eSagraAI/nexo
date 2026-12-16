import { describe, expect, it } from 'vitest'
import {
  formatBytes,
  getInitials,
  highlightParts,
  messagesMentionUser,
  normalizeText,
} from './format'
import { splitCodeBlocks, tokenizeInline } from './rich'
import { formatDayLabel, formatRelativeShort, isSameDay } from './time'

describe('formato', () => {
  it('obtiene iniciales razonables', () => {
    expect(getInitials('Ana')).toBe('A')
    expect(getInitials('Ana María López')).toBe('AL')
    expect(getInitials('  ')).toBe('·')
  })

  it('formatea tamaños de archivo', () => {
    expect(formatBytes(500)).toBe('500 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB')
  })

  it('normaliza acentos y detecta menciones', () => {
    expect(normalizeText('  Diseño  ')).toBe('diseno')
    expect(messagesMentionUser('Hola @Ana, ¿vienes?', 'Ana María')).toBe(true)
    expect(messagesMentionUser('Hola @Anabel', 'Ana María')).toBe(false)
    expect(messagesMentionUser('correo@ana.com', 'Ana')).toBe(false)
  })

  it('resalta coincidencias sin perder el texto', () => {
    const parts = highlightParts('Una idea brillante y otra idea', 'idea')
    expect(parts.map((part) => part.text).join('')).toBe('Una idea brillante y otra idea')
    expect(parts.filter((part) => part.match)).toHaveLength(2)
  })
})

describe('texto enriquecido', () => {
  it('separa bloques de código', () => {
    const segments = splitCodeBlocks('Mira:\n```ts\nconst x = 1\n```\nListo')
    expect(segments).toHaveLength(3)
    expect(segments[1]).toEqual({ type: 'code', value: 'const x = 1\n' })
    expect(segments[2]?.value).toContain('Listo')
  })

  it('tokeniza negrita, cursiva, código, enlaces y menciones', () => {
    const tokens = tokenizeInline('Hola @Ana, **ya** está _listo_ en `src` https://nexo.local')
    expect(tokens).toEqual([
      { type: 'text', value: 'Hola ' },
      { type: 'mention', value: '@Ana' },
      { type: 'text', value: ', ' },
      { type: 'bold', value: 'ya' },
      { type: 'text', value: ' está ' },
      { type: 'italic', value: 'listo' },
      { type: 'text', value: ' en ' },
      { type: 'code', value: 'src' },
      { type: 'text', value: ' ' },
      { type: 'link', value: 'https://nexo.local' },
    ])
  })

  it('trata un texto plano como un solo token', () => {
    expect(tokenizeInline('hola mundo')).toEqual([{ type: 'text', value: 'hola mundo' }])
  })
})

describe('fechas', () => {
  const now = new Date(2026, 11, 16, 12, 0, 0)

  it('etiqueta hoy, ayer y fechas anteriores', () => {
    expect(formatDayLabel(new Date(2026, 11, 16, 9, 0, 0).toISOString(), now)).toBe('Hoy')
    expect(formatDayLabel(new Date(2026, 11, 15, 9, 0, 0).toISOString(), now)).toBe('Ayer')
    expect(formatDayLabel(new Date(2026, 11, 13, 9, 0, 0).toISOString(), now)).toBe('Domingo')
    expect(formatDayLabel(new Date(2026, 10, 2, 9, 0, 0).toISOString(), now)).toBe('2 de noviembre')
  })

  it('compara días y calcula tiempos relativos', () => {
    expect(isSameDay(now.toISOString(), new Date(2026, 11, 16, 23, 0, 0))).toBe(true)
    expect(formatRelativeShort(new Date(now.getTime() - 5 * 60_000).toISOString(), now)).toBe(
      'hace 5 min',
    )
    expect(formatRelativeShort(new Date(now.getTime() - 3 * 60 * 60_000).toISOString(), now)).toBe(
      'hace 3 h',
    )
  })
})
