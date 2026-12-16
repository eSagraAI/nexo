import { describe, expect, it } from 'vitest'
import {
  chatReply,
  detectIntent,
  extractNote,
  parsePrompt,
  splitIntoChunks,
  summarizeHistory,
} from '../src/logic.js'

const samplePrompt = [
  '[Contexto de Nexo]',
  'Espacio: Estudio',
  'Conversación: #general (canal público)',
  'Agente: Demo (agente de demostración)',
  '',
  '=== HISTORIAL ===',
  '[10:01] Marta: Hola a todos',
  '[10:02] Luis: ¿Publicamos el viernes?',
  '[10:03] Marta: Sí, el viernes por la tarde',
  '=== MENSAJE ACTUAL ===',
  'De: Luis',
  '@Demo resume el canal, por favor',
].join('\n')

describe('lógica del agente de demostración', () => {
  it('interpreta el prompt con historial y mensaje actual', () => {
    const parsed = parsePrompt(samplePrompt)
    expect(parsed.space).toBe('Estudio')
    expect(parsed.channel).toBe('#general (canal público)')
    expect(parsed.agentName).toBe('Demo')
    expect(parsed.history).toHaveLength(3)
    expect(parsed.history[1]).toEqual({
      time: '10:02',
      author: 'Luis',
      text: '¿Publicamos el viernes?',
    })
    expect(parsed.author).toBe('Luis')
    expect(parsed.trigger).toBe('@Demo resume el canal, por favor')
  })

  it('sin marcadores usa todo el texto como mensaje actual', () => {
    const parsed = parsePrompt('hola directamente')
    expect(parsed.history).toEqual([])
    expect(parsed.trigger).toBe('hola directamente')
  })

  it('detecta intenciones tras quitar la mención', () => {
    expect(detectIntent('@Demo resume el canal, por favor', 'Demo')).toBe('summary')
    expect(detectIntent('@Demo guarda una nota: revisar el despliegue', 'Demo')).toBe('note')
    expect(detectIntent('@Demo cuenta hasta 60', 'Demo')).toBe('long')
    expect(detectIntent('@Demo ayúdame con las opciones', 'Demo')).toBe('chat')
    expect(detectIntent('@Demo hola', 'Demo')).toBe('help')
    expect(detectIntent('resumen del canal')).toBe('summary')
  })

  it('extrae la nota y resume el historial', () => {
    expect(extractNote('@Demo guarda una nota: revisar el despliegue del viernes', 'Demo')).toBe(
      'revisar el despliegue del viernes',
    )
    expect(extractNote('@Demo apunta comprar café', 'Demo')).toBe('comprar café')
    const summary = summarizeHistory(parsePrompt(samplePrompt).history, '#general')
    expect(summary).toContain('3 mensajes de 2 personas')
    expect(summary).toContain('Marta: 2 mensajes')
    expect(summary).toContain('Luis: 1 mensaje')
    expect(summary).toContain('¿Publicamos el viernes?')
    expect(summarizeHistory([])).toContain('Todavía no hay historial')
  })

  it('trocea texto sin perder caracteres y responde en español', () => {
    const chunks = splitIntoChunks('uno dos tres cuatro cinco seis siete', 2)
    expect(chunks.join('')).toBe('uno dos tres cuatro cinco seis siete')
    expect(chunks).toHaveLength(4)
    expect(chatReply('@Demo ¿qué tal?', 'Demo')).toContain('¿qué tal?')
  })
})
