import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'
import { LineFramer } from './peer.js'

export type AgentPreset = 'demo' | 'claude' | 'codex'

export interface BridgeConfig {
  url: string
  token: string
  cwd: string
  command: string
  args: string[]
  preset?: AgentPreset
  /** Etiqueta legible del comando, solo para los registros. */
  label: string
}

export interface BridgeLog {
  info: (message: string) => void
  error: (message: string) => void
}

const DEFAULT_LOG: BridgeLog = {
  info: (message) => console.error(`[puente ACP] ${message}`),
  error: (message) => console.error(`[puente ACP] ${message}`),
}

export const BRIDGE_HELP = `Uso: nexo-acp-bridge [opciones] [-- comando...]

Conecta un agente ACP local (stdio) al servidor de Nexo por WebSocket.

Opciones:
  --preset <demo|claude|codex>  Agente preconfigurado (por defecto: demo)
  --url <ws://...>              URL del puente (env NEXO_ACP_URL; por defecto ws://127.0.0.1:4000/acp)
  --token <token>               Token del agente (env NEXO_AGENT_TOKEN)
  --cwd <ruta>                  Directorio de trabajo que se pasa al agente
  --                            Todo lo que sigue es el comando del agente
  --help                        Muestra esta ayuda

Ejemplos:
  pnpm agent:demo -- --token nexo_ag_...
  pnpm agent:claude -- --token nexo_ag_...
  pnpm agent:codex -- --token nexo_ag_...
  pnpm agent:bridge -- --token nexo_ag_... -- mi-agente-acp --stdio`

function repoRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  return resolve(here, '../../..')
}

/** Convierte http(s)://host en ws(s)://host/acp si no se indicó ruta. */
export function normalizeBridgeUrl(input: string): string {
  let parsed: URL
  try {
    parsed = new URL(input)
  } catch {
    throw new Error(`URL del puente no válida: ${input}`)
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'ws:'
  if (parsed.protocol === 'https:') parsed.protocol = 'wss:'
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error(`El puente solo admite ws:// o wss:// (recibido ${parsed.protocol}).`)
  }
  if (parsed.pathname === '' || parsed.pathname === '/') parsed.pathname = '/acp'
  return parsed.toString()
}

export function resolvePreset(preset: AgentPreset): {
  command: string
  args: string[]
  label: string
} {
  if (preset === 'claude') {
    return {
      command: 'npx',
      args: ['-y', '@agentclientprotocol/claude-agent-acp'],
      label: 'Claude Code (ACP)',
    }
  }
  if (preset === 'codex') {
    return {
      command: 'npx',
      args: ['-y', '@agentclientprotocol/codex-acp'],
      label: 'Codex (ACP)',
    }
  }
  const entry = resolve(repoRoot(), 'apps/demo-agent/dist/index.js')
  if (!existsSync(entry)) {
    throw new Error(
      `No se encuentra el agente de demostración compilado (${entry}). Ejecuta "pnpm build" antes.`,
    )
  }
  return { command: process.execPath, args: [entry], label: 'Agente de demostración' }
}

export function parseBridgeArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  baseCwd: string = process.cwd(),
): BridgeConfig {
  let url = env.NEXO_ACP_URL ?? 'ws://127.0.0.1:4000/acp'
  let token = env.NEXO_AGENT_TOKEN ?? ''
  let cwd: string | undefined
  let preset: AgentPreset | undefined
  let custom: string[] | undefined

  const separator = argv.indexOf('--')
  const flags = separator >= 0 ? argv.slice(0, separator) : argv
  if (separator >= 0) custom = argv.slice(separator + 1)

  for (let index = 0; index < flags.length; index += 1) {
    const flag = flags[index]
    const next = (): string => {
      const value = flags[index + 1]
      if (value === undefined) throw new Error(`Falta el valor de ${flag}.`)
      index += 1
      return value
    }
    switch (flag) {
      case '--url':
        url = next()
        break
      case '--token':
        token = next()
        break
      case '--cwd':
        cwd = resolve(baseCwd, next())
        break
      case '--preset': {
        const value = next()
        if (value !== 'demo' && value !== 'claude' && value !== 'codex') {
          throw new Error(`Preset desconocido: ${value}. Usa demo, claude o codex.`)
        }
        preset = value
        break
      }
      case '--help':
      case '-h':
        throw new BridgeHelpRequested()
      default:
        throw new Error(`Opción no reconocida: ${flag}. Usa --help para ver la ayuda.`)
    }
  }

  if (custom && custom.length === 0) throw new Error('Después de -- falta el comando del agente.')

  const normalizedUrl = normalizeBridgeUrl(url)
  const urlToken = new URL(normalizedUrl).searchParams.has('token')
  if (!token && !urlToken) {
    throw new Error('Falta el token del agente. Pásalo con --token o define NEXO_AGENT_TOKEN.')
  }

  let command: string
  let args: string[]
  let label: string
  if (custom) {
    const [executable, ...rest] = custom
    if (!executable) throw new Error('Falta el comando del agente.')
    command = executable
    args = rest
    label = custom.join(' ')
  } else {
    const selected = preset ?? 'demo'
    const resolved = resolvePreset(selected)
    command = resolved.command
    args = resolved.args
    label = resolved.label
    preset = selected
  }

  return {
    url: normalizedUrl,
    token,
    cwd: cwd ?? baseCwd,
    command,
    args,
    preset,
    label,
  }
}

export class BridgeHelpRequested extends Error {
  constructor() {
    super(BRIDGE_HELP)
    this.name = 'BridgeHelpRequested'
  }
}

export interface BridgeHandle {
  /** Cierra el puente, el WebSocket y el proceso del agente. */
  stop: () => void
  /** Se resuelve cuando el puente termina. */
  done: Promise<number>
}

function needsShell(command: string): boolean {
  if (process.platform !== 'win32') return false
  return command === 'npx' || /\.(cmd|bat)$/i.test(command)
}

/** Lanza el agente local y lo conecta al servidor de Nexo por WebSocket. */
export function startBridge(config: BridgeConfig, log: BridgeLog = DEFAULT_LOG): BridgeHandle {
  const child: ChildProcessWithoutNullStreams = spawn(config.command, config.args, {
    cwd: config.cwd,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: needsShell(config.command),
    windowsHide: true,
  })
  const childOut = new LineFramer()
  const headers: Record<string, string> = {}
  if (config.token) headers.Authorization = `Bearer ${config.token}`

  let stopping = false
  let exited = false
  let wsOpen = false
  const pendingOut: string[] = []
  let resolveDone: (code: number) => void = () => undefined
  const done = new Promise<number>((resolve) => {
    resolveDone = resolve
  })

  const socket = new WebSocket(config.url, { headers, handshakeTimeout: 10_000 })

  const finish = (code: number): void => {
    if (exited) return
    exited = true
    resolveDone(code)
  }

  const stop = (code = 0): void => {
    if (stopping) return
    stopping = true
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      try {
        socket.close(1000, 'Puente detenido')
      } catch {
        socket.terminate()
      }
    }
    if (child.exitCode === null && !child.killed) {
      child.stdin.end()
      child.kill()
    }
    setTimeout(() => finish(code), 150)
  }

  const sendToSocket = (line: string): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(line)
    else pendingOut.push(line)
  }

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    for (const line of childOut.push(chunk)) sendToSocket(line)
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    const text = chunk.trimEnd()
    if (text) log.error(`[${config.label}] ${text}`)
  })
  child.on('error', (error) => {
    log.error(`No se pudo iniciar el agente (${config.command}): ${error.message}`)
    stopping = true
    try {
      socket.close(1000, 'Agente no disponible')
    } catch {
      // Ignorar.
    }
    finish(1)
  })
  child.on('exit', (code, signal) => {
    for (const line of childOut.flush()) sendToSocket(line)
    if (!stopping) {
      log.error(`El agente terminó (${signal ? `señal ${signal}` : `código ${code ?? 1}`}).`)
      try {
        socket.close(1000, 'Agente terminado')
      } catch {
        // Ignorar.
      }
      finish(code ?? 0)
    }
  })
  child.stdin.on('error', () => {
    // El agente cerró su entrada; el evento exit del proceso lo gestiona.
  })

  socket.on('open', () => {
    wsOpen = true
    log.info(`Conectado a ${config.url} como ${config.label}.`)
    while (pendingOut.length > 0) {
      const line = pendingOut.shift()
      if (line !== undefined && socket.readyState === WebSocket.OPEN) socket.send(line)
    }
  })
  socket.on('message', (raw) => {
    // Cada frame WebSocket es un mensaje JSON-RPC (puede traer varios separados por saltos de línea).
    const text = typeof raw === 'string' ? raw : raw.toString()
    for (const part of text.split('\n')) {
      const line = part.trim()
      if (!line || child.stdin.destroyed) continue
      child.stdin.write(`${line}\n`)
    }
  })
  socket.on('unexpected-response', (_request, response) => {
    const status = response.statusCode
    log.error(
      status === 401 || status === 403
        ? `El servidor rechazó el token del agente (HTTP ${status}).`
        : `El servidor respondió HTTP ${status} al conectar el puente.`,
    )
    stopping = true
    if (child.exitCode === null) child.kill()
    finish(1)
  })
  socket.on('error', (error) => {
    if (stopping) return
    log.error(`Error del WebSocket: ${error.message}`)
    if (!wsOpen) {
      stopping = true
      if (child.exitCode === null) child.kill()
      finish(1)
    }
  })
  socket.on('close', (code, reasonBuffer) => {
    if (stopping) return
    const reason = reasonBuffer.toString()
    log.error(`Conexión cerrada por el servidor (código ${code}${reason ? `: ${reason}` : ''}).`)
    stopping = true
    if (child.exitCode === null) child.kill()
    finish(1)
  })

  const onSignal = (): void => stop(0)
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  const originalStop = stop
  return {
    done,
    stop: () => {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
      originalStop(0)
    },
  }
}

export async function runBridgeCli(argv: string[]): Promise<number> {
  let config: BridgeConfig
  try {
    config = parseBridgeArgs(argv)
  } catch (error) {
    if (error instanceof BridgeHelpRequested) {
      console.error(BRIDGE_HELP)
      return 0
    }
    console.error(`[puente ACP] ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
  const handle = startBridge(config)
  return handle.done
}
