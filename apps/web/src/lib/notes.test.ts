import type { NoteBlock, NoteDocument, ServerNoteOp } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  applyServerOp,
  blockToPlainText,
  createNoteBlock,
  mergeNoteText,
  noteWordCount,
} from './notes'

describe('notas: merge y operaciones', () => {
  it('combina ediciones concurrentes de dos personas sin perder texto', () => {
    const base = 'Hola equipo'
    const alice = 'Hola equipo, os paso el plan'
    const bob = 'Hola equipo, revisad el borrador'
    const merged = mergeNoteText(base, alice, bob)
    expect(merged).toContain('Hola equipo')
    expect(merged).toContain('os paso el plan')
    expect(merged).toContain('revisad el borrador')
  })

  it('aplica ediciones en extremos opuestos sin pisarse', () => {
    const base = 'Reunión del lunes'
    const alice = 'Reunión del lunes a las 10'
    const bob = 'Reunión del lunes'
    expect(mergeNoteText(base, alice, bob)).toBe(alice)
    const withPrefix = mergeNoteText(base, 'Gran reunión del lunes', 'Reunión del lunes a las 10')
    expect(withPrefix).toBe('Gran reunión del lunes a las 10')
  })

  it('dos clientes convergen tras recibir las operaciones canónicas del servidor', () => {
    const initial: NoteDocument = {
      blocks: [{ id: 'b0', type: 'paragraph', text: '' }],
    }
    let server = initial
    const aliceLocal: NoteDocument = {
      blocks: [{ id: 'b0', type: 'paragraph', text: 'Alice escribe' }],
    }
    const bobLocal: NoteDocument = {
      blocks: [{ id: 'b0', type: 'paragraph', text: 'Bob escribe' }],
    }
    const applyClientEdit = (doc: NoteDocument, text: string): ServerNoteOp => {
      const current = doc.blocks[0]?.text ?? ''
      const merged = mergeNoteText('', current, text)
      return { type: 'edit', blockId: 'b0', text: merged }
    }
    const aliceOp = applyClientEdit(server, aliceLocal.blocks[0]?.text ?? '')
    server = applyServerOp(server, aliceOp)
    const bobOp = applyClientEdit(server, bobLocal.blocks[0]?.text ?? '')
    server = applyServerOp(server, bobOp)

    const aliceFinal = applyServerOp(applyServerOp(aliceLocal, aliceOp), bobOp)
    const bobFinal = applyServerOp(applyServerOp(bobLocal, aliceOp), bobOp)
    expect(aliceFinal.blocks[0]?.text).toBe(server.blocks[0]?.text)
    expect(bobFinal.blocks[0]?.text).toBe(server.blocks[0]?.text)
    expect(server.blocks[0]?.text).toContain('Alice escribe')
    expect(server.blocks[0]?.text).toContain('Bob escribe')
  })

  it('aplica insertar, reemplazar, editar y borrar bloques de forma idempotente', () => {
    const initial: NoteDocument = { blocks: [{ id: 'b0', type: 'paragraph', text: 'Uno' }] }
    const inserted = applyServerOp(initial, {
      type: 'insert',
      afterId: 'b0',
      block: { id: 'b1', type: 'heading2', text: 'Dos' },
    })
    expect(inserted.blocks.map((block) => block.id)).toEqual(['b0', 'b1'])
    // Repetir la inserción no duplica el bloque.
    expect(
      applyServerOp(inserted, {
        type: 'insert',
        afterId: 'b0',
        block: { id: 'b1', type: 'heading2', text: 'Dos' },
      }).blocks,
    ).toHaveLength(2)

    const edited = applyServerOp(inserted, { type: 'edit', blockId: 'b0', text: 'Uno editado' })
    expect(edited.blocks[0]?.text).toBe('Uno editado')

    const replaced = applyServerOp(edited, {
      type: 'set',
      block: { id: 'b1', type: 'todo', text: 'Dos', checked: true },
    })
    expect(replaced.blocks[1]?.type).toBe('todo')
    expect(replaced.blocks[1]?.checked).toBe(true)

    const deleted = applyServerOp(replaced, { type: 'delete', blockId: 'b1' })
    expect(deleted.blocks.map((block) => block.id)).toEqual(['b0'])
    // Nunca se queda sin bloques.
    expect(applyServerOp(deleted, { type: 'delete', blockId: 'b0' }).blocks).toHaveLength(1)
  })

  it('crea bloques por tipo y calcula texto plano y palabras', () => {
    const table = createNoteBlock('table')
    expect(table.rows).toHaveLength(2)
    const todo = createNoteBlock('todo', 'Preparar demo')
    expect(todo.checked).toBe(false)
    const image = createNoteBlock('image')
    expect(image.url).toBe('')
    const blocks: NoteBlock[] = [
      { id: 'h', type: 'heading1', text: 'Plan de octubre' },
      todo,
      {
        id: 't',
        type: 'table',
        text: '',
        rows: [
          ['Tema', 'Responsable'],
          ['Demo', 'Bob'],
        ],
      },
    ]
    expect(blockToPlainText(blocks[2] as NoteBlock)).toContain('Tema | Responsable')
    expect(noteWordCount({ blocks })).toBeGreaterThan(4)
  })
})
