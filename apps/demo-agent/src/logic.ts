export interface DemoHistoryEntry {
  time: string
  author: string
  text: string
}

export interface DemoPrompt {
  space: string
  channel: string
  agentName: string
  history: DemoHistoryEntry[]
  author: string
  trigger: string
}

export type DemoIntent = 'summary' | 'note' | 'long' | 'help' | 'chat'

const HISTORY_START = '=== HISTORIAL ==='
const CURRENT_START = '=== MENSAJE ACTUAL ==='

/**
 * Interpreta el prompt que construye el servidor de Nexo:
 * cabecera con Espacio/Conversación/Agente, bloque === HISTORIAL === y
 * bloque === MENSAJE ACTUAL === con "De: <autor>" y el texto del mensaje.
 */
export function parsePrompt(raw: string): DemoPrompt {
  const historyIndex = raw.indexOf(HISTORY_START)
  const currentIndex = raw.indexOf(CURRENT_START)
  const header =
    historyIndex >= 0 ? raw.slice(0, historyIndex) : raw.slice(0, Math.max(0, currentIndex))

  const field = (label: string): string => {
    const match = new RegExp(`^${label}:\\s*(.+)$`, 'm').exec(header)
    return match?.[1]?.trim() ?? ''
  }

  const history: DemoHistoryEntry[] = []
  if (historyIndex >= 0) {
    const start = historyIndex + HISTORY_START.length
    const end = currentIndex > historyIndex ? currentIndex : raw.length
    const block = raw.slice(start, end)
    for (const line of block.split(/\r?\n/)) {
      const match = /^\[([^\]]+)\]\s+([^:]+):\s?(.*)$/.exec(line.trim())
      if (match?.[2] && match[1] !== undefined) {
        history.push({ time: match[1], author: match[2].trim(), text: match[3] ?? '' })
      }
    }
  }

  let author = ''
  let trigger = ''
  if (currentIndex >= 0) {
    const block = raw.slice(currentIndex + CURRENT_START.length).replace(/^\r?\n/, '')
    const lines = block.split(/\r?\n/)
    const first = lines[0] ?? ''
    const authorMatch = /^De:\s*(.+)$/.exec(first.trim())
    if (authorMatch) {
      author = authorMatch[1]?.trim() ?? ''
      trigger = lines.slice(1).join('\n').trim()
    } else {
      trigger = block.trim()
    }
  } else if (historyIndex < 0) {
    trigger = raw.trim()
  }

  return {
    space: field('Espacio'),
    channel: field('Conversación'),
    agentName: field('Agente').replace(/\s+\([^)]*\)$/, ''),
    history,
    author,
    trigger,
  }
}

function stripMentions(text: string, agentName: string): string {
  let result = text.trim()
  if (agentName) {
    const escaped = agentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    result = result.replace(new RegExp(`^(?:@${escaped}\\b\\s*)+`, 'i'), '')
  }
  result = result.replace(/^(?:@[\w.-]+\s+)+/, '')
  return result.trim()
}

export function detectIntent(trigger: string, agentName = ''): DemoIntent {
  const text = stripMentions(trigger, agentName).toLowerCase()
  if (/(cuenta hasta|tarea larga|modo lento|escribe largo|texto largo|algo largo)/.test(text)) {
    return 'long'
  }
  if (/^(guarda|apunta|anota|registra)\b/.test(text) || /guarda (una|esta) nota/.test(text)) {
    return 'note'
  }
  if (
    /(resumen|resume|sintetiza|qué se ha dicho|que se ha dicho|de qué se habla|de que se habla)/.test(
      text,
    )
  ) {
    return 'summary'
  }
  if (/(^|\s)(ayuda|help|hola|buenas|qué puedes hacer|que puedes hacer|capacidades)\b/.test(text)) {
    return 'help'
  }
  return 'chat'
}

/** Texto de la nota sensible a partir del mensaje del usuario. */
export function extractNote(trigger: string, agentName = ''): string {
  const clean = stripMentions(trigger, agentName)
  const afterColon = /:\s*(.+)$/s.exec(clean)
  if (afterColon?.[1]?.trim()) return afterColon[1].trim()
  const withoutVerb = clean.replace(
    /^(guarda|apunta|anota|registra)\s+(una\s+|esta\s+|la\s+)?(nota\s*)?(de\s+|sobre\s+|que\s+)?/i,
    '',
  )
  return withoutVerb.trim() || clean
}

function shorten(text: string, max = 120): string {
  const single = text.replace(/\s+/g, ' ').trim()
  return single.length > max ? `${single.slice(0, max - 1)}…` : single
}

/** Resumen local y determinista del historial reciente (sin modelo ni red). */
export function summarizeHistory(
  history: DemoHistoryEntry[],
  channelLabel = 'esta conversación',
): string {
  if (history.length === 0) {
    return `Todavía no hay historial en ${channelLabel}. Cuando haya mensajes, haré un resumen con participantes y temas recientes.`
  }
  const counts = new Map<string, number>()
  for (const entry of history) {
    counts.set(entry.author, (counts.get(entry.author) ?? 0) + 1)
  }
  const people = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const lines: string[] = []
  lines.push(
    `Resumen de ${channelLabel}: ${history.length} ${history.length === 1 ? 'mensaje' : 'mensajes'} de ${people.length} ${people.length === 1 ? 'persona' : 'personas'} en el historial reciente.`,
  )
  lines.push('')
  lines.push('Participación:')
  for (const [name, count] of people.slice(0, 6)) {
    lines.push(`• ${name}: ${count} ${count === 1 ? 'mensaje' : 'mensajes'}`)
  }
  const recent = history.slice(-3)
  if (recent.length > 0) {
    lines.push('')
    lines.push('Últimos mensajes:')
    for (const entry of recent) {
      lines.push(`• ${entry.author} (${entry.time || 'sin hora'}): «${shorten(entry.text)}»`)
    }
  }
  return lines.join('\n')
}

/** Divide un texto en trozos de varias palabras para simular streaming. */
export function splitIntoChunks(text: string, wordsPerChunk = 3): string[] {
  const pieces = text.match(/\S+\s*/g) ?? []
  if (pieces.length === 0) return []
  const chunks: string[] = []
  for (let index = 0; index < pieces.length; index += wordsPerChunk) {
    chunks.push(pieces.slice(index, index + wordsPerChunk).join(''))
  }
  return chunks
}

export function helpText(agentName: string): string {
  return [
    `Hola, soy ${agentName || 'Demo'}, el agente de demostración de Nexo. Funciono en local y sin servicios de pago.`,
    '',
    'Puedes pedirme:',
    '• «resumen del canal»: leo el historial reciente con la herramienta resumen_canal (no necesita permiso).',
    '• «guarda una nota: …»: uso la herramienta guardar_nota, que pide permiso a una persona antes de escribir.',
    '• «cuenta hasta 60» o «tarea larga»: respondo en streaming poco a poco para probar el botón Detener turno.',
    '• Cualquier otra cosa: te contesto con un mensaje breve.',
    '',
    'Solo veo los canales donde me han añadido y respondo cuando me mencionan o en mensaje directo.',
  ].join('\n')
}

export function chatReply(trigger: string, agentName: string): string {
  const text = stripMentions(trigger, agentName)
  if (!text) {
    return 'Te leo. Escríbeme «ayuda» para ver lo que puedo hacer.'
  }
  return `Te leo: «${shorten(text, 140)}». Soy un agente de demostración local; pídeme «resumen del canal», «guarda una nota: …» o «cuenta hasta 60» para probar herramientas, permisos y cancelación.`
}
