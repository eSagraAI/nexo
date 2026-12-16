import { describe, expect, it } from 'vitest'
import { appLinkLabel, appLinkPath, appLinkUrl, parseAppLink } from './app-links'

const ORIGIN = 'http://localhost:5173'

describe('enlaces internos de Nexo', () => {
  it('reconoce rutas de nota, lista, tema de foro y mensaje', () => {
    expect(parseAppLink('/notes/abc-123', ORIGIN)).toEqual({ type: 'note', id: 'abc-123' })
    expect(parseAppLink('/lists/l_1', ORIGIN)).toEqual({ type: 'list', id: 'l_1' })
    expect(parseAppLink('/forum/topics/t-9', ORIGIN)).toEqual({ type: 'topic', id: 't-9' })
    expect(parseAppLink('/m/msg-7', ORIGIN)).toEqual({ type: 'message', id: 'msg-7' })
    expect(parseAppLink(`${ORIGIN}/m/msg-7/`, ORIGIN)).toEqual({ type: 'message', id: 'msg-7' })
    expect(parseAppLink('http://localhost:5173/notes/n1', ORIGIN)).toEqual({
      type: 'note',
      id: 'n1',
    })
  })

  it('reconoce query params y descarta enlaces externos o inválidos', () => {
    expect(parseAppLink('/?note=n1', ORIGIN)).toEqual({ type: 'note', id: 'n1' })
    expect(parseAppLink('/?list=l1', ORIGIN)).toEqual({ type: 'list', id: 'l1' })
    expect(parseAppLink('/?topic=t1', ORIGIN)).toEqual({ type: 'topic', id: 't1' })
    expect(parseAppLink('/?message=m1', ORIGIN)).toEqual({ type: 'message', id: 'm1' })
    expect(parseAppLink('https://example.com/notes/n1', ORIGIN)).toBeNull()
    expect(parseAppLink('https://example.com/m/m1', ORIGIN)).toBeNull()
    expect(parseAppLink('/canales/general', ORIGIN)).toBeNull()
    expect(parseAppLink('', ORIGIN)).toBeNull()
  })

  it('genera rutas y etiquetas coherentes', () => {
    expect(appLinkPath({ type: 'note', id: 'n1' })).toBe('/notes/n1')
    expect(appLinkPath({ type: 'list', id: 'l1' })).toBe('/lists/l1')
    expect(appLinkPath({ type: 'topic', id: 't1' })).toBe('/forum/topics/t1')
    expect(appLinkPath({ type: 'message', id: 'm1' })).toBe('/m/m1')
    expect(appLinkUrl({ type: 'message', id: 'm1' }, ORIGIN)).toBe(`${ORIGIN}/m/m1`)
    expect(appLinkLabel('note')).toBe('Nota')
    expect(appLinkLabel('list')).toBe('Lista')
    expect(appLinkLabel('topic')).toBe('Tema del foro')
    expect(appLinkLabel('message')).toBe('Mensaje')
  })
})
