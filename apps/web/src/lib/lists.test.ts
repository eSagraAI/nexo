import type { ListColumn, ListRow } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  buildListQuery,
  buildListSortOptions,
  cellDisplayValue,
  dueState,
  formatListDate,
  optionsToInput,
  parseOptionsInput,
  sortRowsLocal,
} from './lists'

const columns: ListColumn[] = [
  { id: 'c1', listId: 'l1', name: 'Tarea', kind: 'text', options: [], position: 0, createdAt: '' },
  {
    id: 'c2',
    listId: 'l1',
    name: 'Persona',
    kind: 'person',
    options: [],
    position: 1,
    createdAt: '',
  },
  {
    id: 'c3',
    listId: 'l1',
    name: 'Estado',
    kind: 'status',
    options: ['Pendiente', 'Hecho'],
    position: 2,
    createdAt: '',
  },
]

function row(
  id: string,
  position: number,
  cells: Record<string, string>,
  dueDate: string | null,
): ListRow {
  return {
    id,
    listId: 'l1',
    position,
    dueDate,
    cells,
    commentCount: 0,
    createdBy: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

describe('listas: utilidades de cliente', () => {
  it('normaliza opciones separadas por comas sin duplicados', () => {
    expect(parseOptionsInput(' Alta, Media, alta , Baja, ')).toEqual(['Alta', 'Media', 'Baja'])
    expect(optionsToInput(['Alta', 'Media'])).toBe('Alta, Media')
  })

  it('formatea fechas y calcula el estado de vencimiento', () => {
    expect(formatListDate('2026-12-19')).toContain('2026')
    expect(formatListDate(null)).toBe('')
    const now = new Date(2026, 11, 16, 12, 0, 0)
    expect(dueState(null, now)).toBe('none')
    expect(dueState('2026-12-15', now)).toBe('overdue')
    expect(dueState('2026-12-16', now)).toBe('today')
    expect(dueState('2026-12-17', now)).toBe('soon')
    expect(dueState('2026-12-25', now)).toBe('future')
  })

  it('muestra valores de celda según el tipo de columna', () => {
    const names = new Map([['u1', 'Alice']])
    expect(cellDisplayValue(columns[0] as ListColumn, 'Comprar pan', names)).toBe('Comprar pan')
    expect(cellDisplayValue(columns[1] as ListColumn, 'u1', names)).toBe('Alice')
    expect(cellDisplayValue(columns[1] as ListColumn, 'u2', names)).toBe('Persona desconocida')
    expect(cellDisplayValue(columns[2] as ListColumn, '', names)).toBe('—')
  })

  it('ordena filas localmente por texto, persona y vencimiento', () => {
    const rows = [
      row('r1', 0, { c1: 'Llamar', c2: 'u2' }, '2026-12-20'),
      row('r2', 1, { c1: 'Comprar', c2: 'u1' }, '2026-12-18'),
      row('r3', 2, { c1: '', c2: '' }, null),
    ]
    const names = new Map([
      ['u1', 'Alice'],
      ['u2', 'Bob'],
    ])
    expect(sortRowsLocal(rows, columns, 'c1', 'asc').map((item) => item.id)).toEqual([
      'r2',
      'r1',
      'r3',
    ])
    expect(sortRowsLocal(rows, columns, 'c2', 'desc').map((item) => item.id)).toEqual([
      'r1',
      'r2',
      'r3',
    ])
    expect(sortRowsLocal(rows, columns, 'dueDate', 'asc').map((item) => item.id)).toEqual([
      'r2',
      'r1',
      'r3',
    ])
  })

  it('etiqueta el vencimiento integrado como Fecha límite y conserva las columnas propias', () => {
    const options = buildListSortOptions(columns)
    expect(options.find((option) => option.value === 'dueDate')?.label).toBe('Fecha límite')
    expect(options.map((option) => option.label)).toEqual([
      'Orden manual',
      'Fecha límite',
      'Creación',
      'Tarea',
      'Persona',
      'Estado',
    ])
  })

  it('construye la query de filtro y orden para el servidor', () => {
    expect(buildListQuery({})).toBe('')
    expect(buildListQuery({ filter: '  pan ', sort: 'c1', dir: 'desc' })).toBe(
      '?filter=pan&sort=c1&dir=desc',
    )
  })
})
