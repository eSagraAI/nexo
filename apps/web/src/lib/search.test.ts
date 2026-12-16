import type { SearchResult } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import { groupSearchResults, searchDateRange } from './search'

function result(id: string, type: SearchResult['type']): SearchResult {
  return { id, type } as SearchResult
}

describe('ayudas de búsqueda global', () => {
  it('agrupa los resultados por tipo en orden fijo y omite grupos vacíos', () => {
    const groups = groupSearchResults([
      result('p1', 'person'),
      result('m1', 'message'),
      result('n1', 'note'),
      result('m2', 'message'),
    ])
    expect(groups.map((group) => group.type)).toEqual(['message', 'note', 'person'])
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['m1', 'm2'])
    expect(groups[0]?.label).toBe('Mensajes')
  })

  it('calcula hoy y esta semana desde el lunes en hora local', () => {
    const wednesday = new Date(2026, 11, 16, 15, 30, 0)
    const today = searchDateRange('today', '', '', wednesday)
    expect(today.error).toBeUndefined()
    expect(today.from).toBe(new Date(2026, 11, 16, 0, 0, 0).toISOString())
    expect(today.to).toBe(new Date(2026, 11, 16, 23, 59, 59, 999).toISOString())

    const week = searchDateRange('week', '', '', wednesday)
    expect(week.from).toBe(new Date(2026, 11, 14, 0, 0, 0).toISOString())
    expect(week.to).toBe(new Date(2026, 11, 16, 23, 59, 59, 999).toISOString())

    const sunday = new Date(2026, 11, 20, 9, 0, 0)
    const sundayWeek = searchDateRange('week', '', '', sunday)
    expect(sundayWeek.from).toBe(new Date(2026, 11, 14, 0, 0, 0).toISOString())
  })

  it('valida el rango de fechas personalizado', () => {
    const range = searchDateRange('range', '2026-12-01', '2026-12-16')
    expect(range.from).toBe(new Date(2026, 11, 1, 0, 0, 0).toISOString())
    expect(range.to).toBe(new Date(2026, 11, 16, 23, 59, 59, 999).toISOString())
    expect(searchDateRange('range', '2026-12-16', '2026-12-01').error).toMatch(/posterior/)
    expect(searchDateRange('range', 'mal', '').error).toBeDefined()
    expect(searchDateRange('any', '', '')).toEqual({})
  })
})
