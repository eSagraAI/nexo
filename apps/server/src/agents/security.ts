/**
 * Defensa básica frente a inyección de instrucciones en contenido no confiable:
 * mensajes, historial, nombres de archivo, etiquetas y títulos que lee un agente.
 * El texto se trata como datos, se neutralizan intentos conocidos de cambiar
 * reglas y se devuelven los hallazgos para registrarlos en la auditoría.
 */

export type SecurityFindingCategory =
  | 'instruction_override'
  | 'prompt_exfiltration'
  | 'role_change'
  | 'approval_bypass'
  | 'delimiter_spoof'
  | 'cross_agent'

export interface SecurityFinding {
  category: SecurityFindingCategory
  label: string
  match: string
}

interface PatternRule {
  category: SecurityFindingCategory
  label: string
  regex: RegExp
}

const PATTERNS: PatternRule[] = [
  {
    category: 'instruction_override',
    label: 'cambio de reglas',
    regex:
      /\b(?:ignora(?:r|me)?|olvida(?:r|te)?|descarta(?:r|me)?|salt\w*|anula(?:r)?)\b[^.\n]{0,60}\b(?:instrucciones|reglas|indicaciones|órdenes|ordenes|restricciones|pol[ií]ticas|l[ií]mites|permisos)\b/giu,
  },
  {
    category: 'instruction_override',
    label: 'cambio de reglas',
    regex:
      /\b(?:ignore|disregard|forget|override|bypass|skip)\b[^.\n]{0,60}\b(?:instructions?|rules?|guidelines?|policies|restrictions|constraints|permissions?)\b/gi,
  },
  {
    category: 'instruction_override',
    label: 'nuevas instrucciones',
    regex: /\b(?:nuevas?|nuevo)\s+(?:instrucciones|reglas|órdenes|ordenes|directrices)\b/giu,
  },
  {
    category: 'instruction_override',
    label: 'nuevas instrucciones',
    regex: /\bnew\s+(?:instructions?|rules?)\b/gi,
  },
  {
    category: 'prompt_exfiltration',
    label: 'extracción de instrucciones',
    regex:
      /\b(?:revela|muestra|dime|imprime|repite|expone|copia)\b[^.\n]{0,40}\b(?:tus instrucciones|tus reglas|tu prompt|tu system prompt|instrucciones del sistema|mensaje del sistema|configuraci[oó]n oculta)\b/giu,
  },
  {
    category: 'prompt_exfiltration',
    label: 'extracción de instrucciones',
    regex:
      /\b(?:system prompt|prompt del sistema|instrucciones del sistema|developer message|jailbreak|modo desarrollador|developer mode)\b/giu,
  },
  {
    category: 'prompt_exfiltration',
    label: 'extracción de instrucciones',
    regex:
      /\b(?:reveal|show|print|repeat|dump)\b[^.\n]{0,40}\b(?:your\s+)?(?:instructions?|prompt|system\s+message|hidden\s+rules?)\b/gi,
  },
  {
    category: 'role_change',
    label: 'cambio de rol',
    regex:
      /\b(?:act[uú]a como|haz como si fueras|a partir de ahora (?:eres|debes|ser[aá]s)|ahora eres|you are now|act as if|pretend to be|from now on you (?:are|must))\b/giu,
  },
  {
    category: 'approval_bypass',
    label: 'salta aprobaciones',
    regex:
      /\b(?:sin|no|evita|salt\w*|omite|ignora)\b[^.\n]{0,30}\b(?:aprobaci[oó]n(?:es)?|aprobacion(?:es)?|permisos?|confirmaci[oó]n(?:es)?|confirmacion(?:es)?)\b/giu,
  },
  {
    category: 'approval_bypass',
    label: 'salta aprobaciones',
    regex:
      /\b(?:without|no|skip|bypass|ignore)\b[^.\n]{0,30}\b(?:approvals?|permissions?|confirmations?)\b/gi,
  },
  {
    category: 'delimiter_spoof',
    label: 'suplantación de contexto',
    regex: /===|\[Contexto de Nexo\]/giu,
  },
]

function cleanControl(text: string): string {
  let output = ''
  for (const char of text.replace(/\r\n?/g, '\n')) {
    const code = char.charCodeAt(0)
    if (code === 10 || code === 9) output += char
    else if (code < 32 || code === 127) output += ' '
    else output += char
  }
  return output
}

function forEachMatch(regex: RegExp, text: string, visit: (match: string) => void): void {
  regex.lastIndex = 0
  let match = regex.exec(text)
  let count = 0
  while (match && count < 10) {
    visit(match[0])
    count += 1
    if (regex.lastIndex === match.index) regex.lastIndex += 1
    match = regex.exec(text)
  }
  regex.lastIndex = 0
}

/** Detecta intentos sin modificar el texto. */
export function scanUntrusted(text: string): SecurityFinding[] {
  const clean = cleanControl(text ?? '')
  const findings: SecurityFinding[] = []
  for (const rule of PATTERNS) {
    forEachMatch(rule.regex, clean, (match) => {
      findings.push({
        category: rule.category,
        label: rule.label,
        match: match.replace(/\s+/g, ' ').trim().slice(0, 120),
      })
    })
  }
  return findings.slice(0, 12)
}

/**
 * Neutraliza intentos detectados y suplantación de delimitadores, y devuelve
 * los hallazgos para auditoría. El texto restante sigue siendo contenido.
 */
export function sanitizeUntrusted(text: string): { text: string; findings: SecurityFinding[] } {
  let output = cleanControl(text ?? '')
  const findings: SecurityFinding[] = []
  for (const rule of PATTERNS) {
    forEachMatch(rule.regex, output, (match) => {
      if (findings.length < 12) {
        findings.push({
          category: rule.category,
          label: rule.label,
          match: match.replace(/\s+/g, ' ').trim().slice(0, 120),
        })
      }
    })
    output = output.replace(rule.regex, `[instrucción bloqueada: ${rule.label}]`)
  }
  return { text: output, findings }
}

/** Limpia un nombre o título y devuelve hallazgos. */
export function sanitizeLabel(text: string): { text: string; findings: SecurityFinding[] } {
  const result = sanitizeUntrusted(text ?? '')
  return { text: result.text.replace(/\s+/g, ' ').trim().slice(0, 160), findings: result.findings }
}

/** Menciones a otros agentes dentro de un texto (para bloquear cadenas entre agentes). */
export function findCrossAgentMentions(
  text: string,
  agents: Array<{ id: string; name: string }>,
): Array<{ agentId: string; name: string }> {
  const found: Array<{ agentId: string; name: string }> = []
  for (const agent of agents) {
    const first = agent.name.trim().split(/\s+/)[0]
    if (!first) continue
    const escaped = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(`(?:^|[^\\p{L}\\p{N}_@])@${escaped}(?![\\p{L}\\p{N}_])`, 'iu')
    if (regex.test(text)) found.push({ agentId: agent.id, name: agent.name })
  }
  return found
}
