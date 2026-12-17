import { afterEach, describe, expect, it } from 'vitest'
import { appLinkUrl } from './app-links'
import {
  getPublicOrigin,
  inviteUrl,
  normalizePublicOrigin,
  publicUrl,
  setPublicOrigin,
} from './public-url'

afterEach(() => {
  setPublicOrigin(null)
})

describe('URL pública de enlaces', () => {
  it('normaliza orígenes http(s) y rechaza rutas, credenciales o esquemas raros', () => {
    expect(normalizePublicOrigin('https://nexo.example.com/')).toBe('https://nexo.example.com')
    expect(normalizePublicOrigin('http://100.64.1.2:4000')).toBe('http://100.64.1.2:4000')
    expect(normalizePublicOrigin('https://nexo.example.com/sub')).toBeNull()
    expect(normalizePublicOrigin('https://user:pass@nexo.example.com')).toBeNull()
    expect(normalizePublicOrigin('javascript:alert(1)')).toBeNull()
    expect(normalizePublicOrigin('')).toBeNull()
  })

  it('genera enlaces de invitación y permanentes con el origen público configurado', () => {
    setPublicOrigin('https://nexo.tudominio.com/')
    expect(getPublicOrigin()).toBe('https://nexo.tudominio.com')
    expect(inviteUrl('ABC123')).toBe('https://nexo.tudominio.com/invite/ABC123')
    expect(publicUrl('/notes/nota-1')).toBe('https://nexo.tudominio.com/notes/nota-1')
    expect(appLinkUrl({ type: 'message', id: 'm1' })).toBe('https://nexo.tudominio.com/m/m1')
    expect(appLinkUrl({ type: 'topic', id: 't1' })).toBe(
      'https://nexo.tudominio.com/forum/topics/t1',
    )
  })

  it('vuelve al origen local cuando no hay URL pública o es inválida', () => {
    setPublicOrigin(null)
    expect(getPublicOrigin()).toBe('http://nexo.local')
    expect(inviteUrl('XYZ')).toBe('http://nexo.local/invite/XYZ')
    setPublicOrigin('https://nexo.example.com')
    setPublicOrigin('no-es-una-url')
    expect(getPublicOrigin()).toBe('http://nexo.local')
  })
})
