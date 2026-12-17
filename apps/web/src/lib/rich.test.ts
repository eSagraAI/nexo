import { describe, expect, it } from 'vitest'
import { tokenizeInline } from './rich'

describe('tokens de texto enriquecido', () => {
  it('reconoce emojis personalizados con :nombre:', () => {
    expect(tokenizeInline('Hola :fiesta: equipo')).toEqual([
      { type: 'text', value: 'Hola ' },
      { type: 'emoji', value: 'fiesta' },
      { type: 'text', value: ' equipo' },
    ])
    expect(tokenizeInline(':party_parrot:')).toEqual([{ type: 'emoji', value: 'party_parrot' }])
    expect(tokenizeInline('fin :ok+1:')).toEqual([
      { type: 'text', value: 'fin ' },
      { type: 'emoji', value: 'ok+1' },
    ])
  })

  it('no confunde horas ni números con emojis', () => {
    expect(tokenizeInline('12:30:45 y 08:15:00')).toEqual([
      { type: 'text', value: '12:30:45 y 08:15:00' },
    ])
    expect(tokenizeInline('ratio 3:4:5')).toEqual([{ type: 'text', value: 'ratio 3:4:5' }])
  })

  it('no reconoce nombres inválidos o pegados a palabras', () => {
    expect(tokenizeInline('hola:no:')).toEqual([{ type: 'text', value: 'hola:no:' }])
    expect(tokenizeInline(':Mayus:')).toEqual([{ type: 'text', value: ':Mayus:' }])
    expect(tokenizeInline(':a:')).toEqual([{ type: 'text', value: ':a:' }])
  })

  it('conserva menciones, enlaces, negrita y código', () => {
    const tokens = tokenizeInline('**Hola** @ana https://ejemplo.com `:no:`')
    expect(tokens).toEqual([
      { type: 'bold', value: 'Hola' },
      { type: 'text', value: ' ' },
      { type: 'mention', value: '@ana' },
      { type: 'text', value: ' ' },
      { type: 'link', value: 'https://ejemplo.com' },
      { type: 'text', value: ' ' },
      { type: 'code', value: ':no:' },
    ])
  })
})
