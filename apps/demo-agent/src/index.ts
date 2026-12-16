import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AcpAgent,
  type AgentTurnContext,
  createStdioPeer,
  extractText,
  type PermissionOption,
  type StopReason,
} from '@nexo/acp'
import {
  chatReply,
  detectIntent,
  extractNote,
  helpText,
  parsePrompt,
  splitIntoChunks,
  summarizeHistory,
} from './logic.js'

const AGENT_NAME = 'Demo'
const AGENT_VERSION = '0.1.0'

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

const CHUNK_DELAY_MS = numberFromEnv('NEXO_DEMO_DELAY_MS', 22)
const LONG_DELAY_MS = numberFromEnv('NEXO_DEMO_LONG_DELAY_MS', 110)
const LONG_STEPS = numberFromEnv('NEXO_DEMO_LONG_STEPS', 60)
const USAGE_TOKENS = numberFromEnv('NEXO_DEMO_USAGE_TOKENS', 0)
const USAGE_COST_USD = numberFromEnv('NEXO_DEMO_USAGE_COST_USD', 0)
const NOTES_DIR = process.env.NEXO_DEMO_DATA_DIR || process.cwd()
const NOTES_FILE = 'nexo-demo-notas.md'

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function emitText(context: AgentTurnContext, text: string): void {
  context.sessionUpdate({
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text },
  })
}

function emitUsage(context: AgentTurnContext): void {
  if (USAGE_TOKENS <= 0 && USAGE_COST_USD <= 0) return
  const inputTokens = Math.floor(USAGE_TOKENS / 2)
  context.sessionUpdate({
    sessionUpdate: 'usage_update',
    inputTokens,
    outputTokens: USAGE_TOKENS - inputTokens,
    totalTokens: USAGE_TOKENS,
    costUsd: USAGE_COST_USD,
  })
}

async function streamText(
  context: AgentTurnContext,
  text: string,
  delayMs: number = CHUNK_DELAY_MS,
): Promise<boolean> {
  for (const chunk of splitIntoChunks(text)) {
    if (context.cancelled || context.signal.aborted) return false
    emitText(context, chunk)
    await sleep(delayMs, context.signal)
  }
  return !context.cancelled && !context.signal.aborted
}

async function runSummary(
  context: AgentTurnContext,
  prompt: ReturnType<typeof parsePrompt>,
): Promise<StopReason> {
  const toolCallId = `resumen-${Date.now().toString(36)}`
  const label = prompt.channel || 'la conversación'
  context.sessionUpdate({
    sessionUpdate: 'tool_call',
    toolCallId,
    title: 'Leer el historial reciente (resumen_canal)',
    kind: 'read',
    status: 'pending',
    rawInput: {
      herramienta: 'resumen_canal',
      mensajes: prompt.history.length,
      conversacion: label,
    },
  })
  await sleep(60, context.signal)
  if (context.cancelled) return 'cancelled'
  context.sessionUpdate({
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'in_progress',
  })
  const summary = summarizeHistory(prompt.history, label)
  await sleep(80, context.signal)
  if (context.cancelled) return 'cancelled'
  context.sessionUpdate({
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'completed',
    content: [
      {
        type: 'content',
        content: { type: 'text', text: `${prompt.history.length} mensajes analizados.` },
      },
    ],
  })
  await streamText(context, summary)
  return context.cancelled ? 'cancelled' : 'end_turn'
}

async function runNote(
  context: AgentTurnContext,
  prompt: ReturnType<typeof parsePrompt>,
): Promise<StopReason> {
  const note = extractNote(prompt.trigger, prompt.agentName || AGENT_NAME)
  const toolCallId = `nota-${Date.now().toString(36)}`
  const toolCall = {
    toolCallId,
    title: `Guardar nota en ${NOTES_FILE}`,
    kind: 'edit',
    status: 'pending',
    rawInput: { archivo: NOTES_FILE, nota: note },
  }
  context.sessionUpdate({
    sessionUpdate: 'tool_call',
    toolCallId,
    title: toolCall.title,
    kind: toolCall.kind,
    status: toolCall.status,
    rawInput: toolCall.rawInput,
  })
  const options: PermissionOption[] = [
    { optionId: 'permitir-una-vez', name: 'Permitir una vez', kind: 'allow_once' },
    { optionId: 'permitir-siempre', name: 'Permitir siempre', kind: 'allow_always' },
    { optionId: 'rechazar', name: 'Rechazar', kind: 'reject_once' },
  ]
  const decision = await context.requestPermission({ toolCall, options })
  if (context.cancelled) return 'cancelled'
  const outcome = decision.outcome
  if (outcome.outcome !== 'selected') {
    context.sessionUpdate({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' })
    await streamText(context, 'No he recibido una decisión, así que no guardo la nota.')
    return context.cancelled ? 'cancelled' : 'end_turn'
  }
  const selectedOptionId = outcome.optionId
  const selected = options.find((option) => option.optionId === selectedOptionId)
  if (!selected || selected.kind.startsWith('reject')) {
    context.sessionUpdate({
      sessionUpdate: 'tool_call_update',
      toolCallId,
      status: 'failed',
      rawOutput: { decision: selectedOptionId, ejecutada: false },
    })
    await streamText(context, 'Entendido: no guardo la nota. No se ha escrito nada en disco.')
    return context.cancelled ? 'cancelled' : 'end_turn'
  }
  context.sessionUpdate({
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'in_progress',
    rawOutput: { decision: selectedOptionId },
  })
  try {
    await mkdir(NOTES_DIR, { recursive: true })
    const path = join(NOTES_DIR, NOTES_FILE)
    const line = `- ${new Date().toISOString()} · ${prompt.author || 'alguien'}: ${note.replace(/\s+/g, ' ').trim()}\n`
    await appendFile(path, line, 'utf8')
    context.sessionUpdate({
      sessionUpdate: 'tool_call_update',
      toolCallId,
      status: 'completed',
      rawOutput: { decision: selectedOptionId, archivo: path },
      content: [
        { type: 'content', content: { type: 'text', text: `Nota añadida a ${NOTES_FILE}` } },
      ],
    })
    const reply = [
      `Nota guardada con tu permiso (${selected.name.toLowerCase()}).`,
      '',
      `La he añadido a ${NOTES_FILE} en el equipo donde corre el agente:`,
      `«${note.replace(/\s+/g, ' ').trim()}»`,
    ].join('\n')
    await streamText(context, reply)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    context.sessionUpdate({
      sessionUpdate: 'tool_call_update',
      toolCallId,
      status: 'failed',
      rawOutput: { decision: selectedOptionId, error: message },
    })
    await streamText(context, `No he podido guardar la nota: ${message}`)
  }
  return context.cancelled ? 'cancelled' : 'end_turn'
}

async function runLong(context: AgentTurnContext): Promise<StopReason> {
  const toolCallId = `largo-${Date.now().toString(36)}`
  context.sessionUpdate({
    sessionUpdate: 'tool_call',
    toolCallId,
    title: 'Tarea larga de demostración (cancelable)',
    kind: 'think',
    status: 'in_progress',
  })
  await streamText(
    context,
    'Voy a contar poco a poco. Pulsa «Detener turno» cuando quieras probar la cancelación.\n\n',
    LONG_DELAY_MS,
  )
  for (let step = 1; step <= LONG_STEPS; step += 1) {
    if (context.cancelled || context.signal.aborted) return 'cancelled'
    emitText(context, `${step}. Estoy avanzando en la tarea larga…\n`)
    await sleep(LONG_DELAY_MS, context.signal)
  }
  if (context.cancelled || context.signal.aborted) return 'cancelled'
  context.sessionUpdate({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' })
  await streamText(context, `\nHe terminado los ${LONG_STEPS} pasos de la tarea larga.`)
  return context.cancelled ? 'cancelled' : 'end_turn'
}

const peer = createStdioPeer()
new AcpAgent(peer, {
  agentInfo: {
    name: 'demo-agent-nexo',
    title: 'Agente de demostración de Nexo',
    version: AGENT_VERSION,
  },
  capabilities: { loadSession: false },
  onPrompt: async (context, prompt) => {
    const text = prompt.map((block) => extractText(block)).join('\n')
    const parsed = parsePrompt(text)
    const agentName = parsed.agentName || AGENT_NAME
    const intent = detectIntent(parsed.trigger, agentName)
    emitUsage(context)
    switch (intent) {
      case 'summary':
        return runSummary(context, parsed)
      case 'note':
        return runNote(context, parsed)
      case 'long':
        return runLong(context)
      case 'help':
        await streamText(context, helpText(agentName))
        return context.cancelled ? 'cancelled' : 'end_turn'
      default:
        await streamText(context, chatReply(parsed.trigger, agentName))
        return context.cancelled ? 'cancelled' : 'end_turn'
    }
  },
})
