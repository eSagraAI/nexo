import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { type WebSocket, WebSocketServer } from 'ws'
import { normalizeBridgeUrl, parseBridgeArgs } from '../src/bridge.js'
import {
  ACP_PROTOCOL_VERSION,
  AcpAgent,
  AcpClient,
  AcpError,
  AcpPeer,
  extractText,
  LineFramer,
  type RequestPermissionRequest,
  RPC_ERRORS,
  type SessionUpdate,
} from '../src/index.js'

function memoryPair(): { clientPeer: AcpPeer; agentPeer: AcpPeer; close: () => void } {
  let clientPeer: AcpPeer
  let agentPeer: AcpPeer
  clientPeer = new AcpPeer({ send: (raw) => queueMicrotask(() => agentPeer.receive(raw)) })
  agentPeer = new AcpPeer({ send: (raw) => queueMicrotask(() => clientPeer.receive(raw)) })
  return {
    clientPeer,
    agentPeer,
    close: () => {
      clientPeer.close()
      agentPeer.close()
    },
  }
}

const sleep = (ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

describe('AcpPeer y LineFramer', () => {
  it('empareja peticiones, respuestas, errores y notificaciones', async () => {
    const { clientPeer, agentPeer, close } = memoryPair()
    agentPeer.onRequest((method, params) => {
      if (method === 'sumar') {
        const { a, b } = params as { a: number; b: number }
        return { total: a + b }
      }
      throw new AcpError(RPC_ERRORS.invalidParams, 'Parámetros no válidos.')
    })
    const notifications: string[] = []
    agentPeer.onNotification((method, params) => {
      notifications.push(`${method}:${JSON.stringify(params)}`)
    })

    await expect(clientPeer.request('sumar', { a: 2, b: 3 })).resolves.toEqual({ total: 5 })
    await expect(clientPeer.request('mal', {})).rejects.toMatchObject({
      code: RPC_ERRORS.invalidParams,
      message: 'Parámetros no válidos.',
    })
    clientPeer.notify('aviso', { ok: true })
    await sleep(5)
    expect(notifications).toEqual(['aviso:{"ok":true}'])

    clientPeer.close()
    agentPeer.close()
    await expect(clientPeer.request('sumar', { a: 1, b: 1 })).rejects.toBeInstanceOf(AcpError)
    close()
  })

  it('responde method not found y agota el tiempo de espera', async () => {
    const { clientPeer, agentPeer, close } = memoryPair()
    agentPeer.onRequest((method) => {
      if (method === 'lento') return new Promise(() => undefined)
      throw new AcpError(RPC_ERRORS.methodNotFound, `Sin método: ${method}`)
    })
    await expect(clientPeer.request('inexistente')).rejects.toMatchObject({
      code: RPC_ERRORS.methodNotFound,
    })
    await expect(clientPeer.request('lento', {}, { timeoutMs: 30 })).rejects.toMatchObject({
      code: RPC_ERRORS.requestCancelled,
    })
    close()
  })

  it('reconstruye líneas partidas y con CRLF', () => {
    const framer = new LineFramer()
    expect(framer.push('{"a":')).toEqual([])
    expect(framer.push('1}\r\n{"b":2}\n{"c":')).toEqual(['{"a":1}', '{"b":2}'])
    expect(framer.push('\n  \n')).toEqual(['{"c":', '  '].filter((line) => line.trim()))
    expect(framer.push('3}')).toEqual([])
    expect(framer.flush()).toEqual(['3}'])
  })
})

describe('AcpClient y AcpAgent en memoria', () => {
  it('completa initialize, sesión, streaming, permiso y fin de turno', async () => {
    const { clientPeer, agentPeer, close } = memoryPair()
    const updates: SessionUpdate[] = []
    const permissions: RequestPermissionRequest[] = []
    const client = new AcpClient(clientPeer, {
      onSessionUpdate: (notification) => updates.push(notification.update),
      onPermissionRequest: (request) => {
        permissions.push(request)
        return { outcome: { outcome: 'selected', optionId: 'si' } }
      },
    })
    const agent = new AcpAgent(agentPeer, {
      agentInfo: { name: 'agente-prueba', version: '1.0.0' },
      onPrompt: async (context, prompt) => {
        agent.sessions.size
        context.sessionUpdate({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: `Recibido: ${extractText(prompt[0])}` },
        })
        const decision = await context.requestPermission({
          toolCall: { toolCallId: 't1', title: 'Herramienta sensible', kind: 'edit' },
          options: [
            { optionId: 'si', name: 'Sí', kind: 'allow_once' },
            { optionId: 'no', name: 'No', kind: 'reject_once' },
          ],
        })
        context.sessionUpdate({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: ` Permiso: ${JSON.stringify(decision.outcome)}` },
        })
        return 'end_turn'
      },
    })

    const info = await client.initialize({ name: 'Nexo', version: '0.1.0' })
    expect(info.protocolVersion).toBe(ACP_PROTOCOL_VERSION)
    expect(info.agentInfo?.name).toBe('agente-prueba')
    expect(agent.clientCapabilities).toMatchObject({
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    })

    const { sessionId } = await client.newSession({ cwd: process.cwd(), mcpServers: [] })
    expect(sessionId).toBeTruthy()

    const result = await client.prompt(sessionId, 'hola')
    expect(result.stopReason).toBe('end_turn')
    expect(updates.map((update) => extractText((update as { content?: unknown }).content))).toEqual(
      ['Recibido: hola', ' Permiso: {"outcome":"selected","optionId":"si"}'],
    )
    expect(permissions).toHaveLength(1)
    expect(permissions[0]?.options[1]).toMatchObject({ optionId: 'no', kind: 'reject_once' })
    close()
  })

  it('cancela un turno en curso, responde cancelled y encola el siguiente', async () => {
    const { clientPeer, agentPeer, close } = memoryPair()
    const chunks: string[] = []
    let started = 0
    const client = new AcpClient(clientPeer, {
      onSessionUpdate: (notification) => {
        if (notification.update.sessionUpdate === 'agent_message_chunk') {
          chunks.push(extractText((notification.update as { content?: unknown }).content))
        }
      },
    })
    const agent = new AcpAgent(agentPeer, {
      agentInfo: { name: 'agente-lento', version: '1.0.0' },
      onPrompt: async (context, prompt) => {
        started += 1
        const text = extractText(prompt[0])
        if (text === 'cancelable') {
          context.sessionUpdate({
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'empiezo ' },
          })
          await new Promise<void>((resolveTurn) => {
            context.signal.addEventListener('abort', () => resolveTurn(), { once: true })
          })
          return 'end_turn'
        }
        context.sessionUpdate({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'después' },
        })
        return 'end_turn'
      },
    })
    const { sessionId } = await client.newSession({ cwd: process.cwd(), mcpServers: [] })
    // Tres turnos seguidos: el segundo se cancela mientras espera y el tercero se encola.
    const first = client.prompt(sessionId, 'bloquea')
    const second = client.prompt(sessionId, 'cancelable')
    const third = client.prompt(sessionId, 'siguiente')
    expect((await first).stopReason).toBe('end_turn')
    await waitFor(() => (chunks.includes('empiezo ') ? true : undefined))
    client.cancel(sessionId)
    expect((await second).stopReason).toBe('cancelled')
    expect((await third).stopReason).toBe('end_turn')
    expect(chunks).toContain('después')
    expect(started).toBe(3)
    void agent
    close()
  })
})

function waitFor<T>(predicate: () => T | undefined, timeoutMs = 5000): Promise<T> {
  return new Promise((resolveWait, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      const value = predicate()
      if (value !== undefined) {
        clearInterval(timer)
        resolveWait(value)
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer)
        reject(new Error('Tiempo agotado esperando la condición.'))
      }
    }, 10)
  })
}

describe('puente WebSocket ↔ stdio', () => {
  const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
  const bridgeCli = join(root, 'packages/acp/src/bridge-cli.ts')
  const fixture = join(root, 'packages/acp/test/fixtures/stdio-agent.mjs')
  const tsxCli = resolve(dirname(fileURLToPath(import.meta.resolve('tsx'))), 'cli.mjs')

  function runBridge(args: string[], env: NodeJS.ProcessEnv = {}) {
    const child = spawn(process.execPath, [tsxCli, bridgeCli, ...args], {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (data) => {
      stderr += data.toString()
    })
    const done = new Promise<number>((resolveDone) => {
      child.on('exit', (code) => resolveDone(code ?? 1))
    })
    return { child, done, stderr: () => stderr }
  }

  it('parsea opciones, URL y perfiles', () => {
    const config = parseBridgeArgs(
      [
        '--url',
        'http://127.0.0.1:4000',
        '--token',
        'dummy-token',
        '--preset',
        'codex',
        '--cwd',
        'sub',
      ],
      {},
      root,
    )
    expect(config.url).toBe('ws://127.0.0.1:4000/acp')
    expect(config.command).toBe('npx')
    expect(config.args).toEqual(['-y', '@agentclientprotocol/codex-acp'])
    expect(config.cwd).toBe(join(root, 'sub'))
    expect(normalizeBridgeUrl('wss://nexo.example/ws/acp')).toBe('wss://nexo.example/ws/acp')
    expect(() => parseBridgeArgs(['--token', 'x', '--preset', 'otro'], {})).toThrow()
    const envConfig = parseBridgeArgs([], {
      NEXO_ACP_URL: 'ws://localhost:9/acp',
      NEXO_AGENT_TOKEN: 'dummy-token',
    })
    expect(envConfig.command).toBe(process.execPath)
    expect(envConfig.args[0]?.endsWith(join('apps', 'demo-agent', 'dist', 'index.js'))).toBe(true)
    expect(() => parseBridgeArgs([], {})).toThrow(/token/i)
  })

  it('retransmite JSON-RPC entre AcpClient y un agente stdio real', async () => {
    const connections = new Set<WebSocket>()
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise<void>((resolveListening) => wss.once('listening', resolveListening))
    const address = wss.address()
    if (typeof address === 'string' || address === null) throw new Error('Sin puerto.')
    const wssUrl = `ws://127.0.0.1:${address.port}/acp`

    let authorized = false
    let client: AcpClient | undefined
    const updates: string[] = []
    const seenPermissions: RequestPermissionRequest[] = []
    let promptResult: string | undefined
    let cancelResult: string | undefined

    wss.on('connection', (socket, request) => {
      authorized = request.headers.authorization === 'Bearer dummy-token-puente'
      if (!authorized) {
        socket.close(4401, 'Token no válido')
        return
      }
      connections.add(socket)
      const peer = new AcpPeer({ send: (raw) => socket.send(raw) })
      socket.on('message', (raw) => peer.receive(raw.toString()))
      socket.on('close', () => peer.close())
      const acp = new AcpClient(peer, {
        onSessionUpdate: (notification) => {
          if (notification.update.sessionUpdate === 'agent_message_chunk') {
            updates.push(extractText((notification.update as { content?: unknown }).content))
          }
        },
        onPermissionRequest: (permissionRequest) => {
          seenPermissions.push(permissionRequest)
          return { outcome: { outcome: 'selected', optionId: 'permitir' } }
        },
      })
      client = acp
      authorized = true
    })

    const bridge = runBridge([
      '--url',
      wssUrl,
      '--token',
      'dummy-token-puente',
      '--',
      process.execPath,
      fixture,
    ])
    try {
      await waitFor(() => (client && authorized ? client : undefined))
      const acp = client
      if (!acp) throw new Error('Sin cliente ACP.')
      const info = await acp.peer.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'Nexo', version: '0.1.0' },
      })
      expect(info).toMatchObject({ protocolVersion: 1, agentInfo: { name: 'fixture-acp' } })
      const session = await acp.newSession({ cwd: root, mcpServers: [] })
      expect(session.sessionId).toBe('sess_fixture')

      const first = await acp.prompt(session.sessionId, 'hola')
      expect(first.stopReason).toBe('end_turn')
      expect(updates.join('')).toBe('Hola mundo')

      const second = await acp.prompt(session.sessionId, 'necesito permiso')
      expect(second.stopReason).toBe('end_turn')
      expect(seenPermissions).toHaveLength(1)
      expect(seenPermissions[0]?.toolCall.title).toBe('Acción de prueba')
      expect(updates.at(-1)).toBe('Hecho con permiso.')

      const longTurn = acp.prompt(session.sessionId, 'texto largo')
      await waitFor(() => (updates.join('').includes('parte 2') ? true : undefined))
      acp.cancel(session.sessionId)
      cancelResult = (await longTurn).stopReason
      expect(cancelResult).toBe('cancelled')
      promptResult = first.stopReason
      expect(promptResult).toBe('end_turn')
    } finally {
      bridge.child.kill()
      await bridge.done
      for (const socket of connections) socket.terminate()
      await new Promise<void>((resolveClose) => wss.close(() => resolveClose()))
    }
  })

  it('rechaza un token incorrecto y termina con error', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise<void>((resolveListening) => wss.once('listening', resolveListening))
    const address = wss.address()
    if (typeof address === 'string' || address === null) throw new Error('Sin puerto.')
    wss.on('connection', (socket) => socket.close(4401, 'Token no válido'))
    const bridge = runBridge([
      '--url',
      `ws://127.0.0.1:${address.port}/acp`,
      '--token',
      'dummy-token-malo',
      '--',
      process.execPath,
      fixture,
    ])
    const deadline = setTimeout(() => bridge.child.kill(), 4000)
    const code = await bridge.done
    clearTimeout(deadline)
    expect(code).toBe(1)
    expect(bridge.stderr()).toMatch(/cerrada|rechaz/i)
    await new Promise<void>((resolveClose) => wss.close(() => resolveClose()))
  })

  it('propaga la caída del agente al cerrar el puente', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexo-acp-test-'))
    try {
      const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
      await new Promise<void>((resolveListening) => wss.once('listening', resolveListening))
      const address = wss.address()
      if (typeof address === 'string' || address === null) throw new Error('Sin puerto.')
      let socketRef: WebSocket | undefined
      let peerRef: AcpPeer | undefined
      const acpRef: { client?: AcpClient } = {}
      wss.on('connection', (socket) => {
        socketRef = socket
        const peer = new AcpPeer({ send: (raw) => socket.send(raw) })
        peerRef = peer
        socket.on('message', (raw) => peer.receive(raw.toString()))
        socket.on('close', () => peer.close('El agente cerró la conexión'))
        acpRef.client = new AcpClient(peer)
      })
      const bridge = runBridge(
        [
          '--url',
          `ws://127.0.0.1:${address.port}/acp`,
          '--token',
          'dummy-token-puente',
          '--cwd',
          dir,
          '--',
          process.execPath,
          fixture,
        ],
        {},
      )
      await waitFor(() => (acpRef.client && socketRef ? true : undefined))
      const acp = acpRef.client
      if (!acp) throw new Error('Sin cliente ACP.')
      const closed = new Promise<void>((resolveClosed) => {
        peerRef?.onClosed(() => resolveClosed())
      })
      await acp.newSession({ cwd: dir, mcpServers: [] })
      const turn = acp.prompt('sess_fixture', 'desconectar')
      await closed
      await expect(turn).rejects.toBeInstanceOf(AcpError)
      const code = await Promise.race([
        bridge.done,
        sleep(1500).then(() => {
          bridge.child.kill()
          return -1
        }),
      ])
      expect(code).not.toBe(-1)
      await new Promise<void>((resolveClose) => wss.close(() => resolveClose()))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
