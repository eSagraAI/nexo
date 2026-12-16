// Agente ACP mínimo sobre stdio (NDJSON) para probar el puente WebSocket.
// Implementa initialize, session/new, session/prompt, session/cancel y
// session/request_permission sin dependencias externas.
import readline from 'node:readline'

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const sessionId = 'sess_fixture'
let nextRequestId = 1000
let active = null

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message.method === undefined) {
    handleResponse(message)
    return
  }
  if (message.id === undefined) {
    if (message.method === 'session/cancel' && active) active.cancel()
    return
  }
  const { id, method, params = {} } = message
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: false },
        agentInfo: { name: 'fixture-acp', version: '0.1.0' },
        authMethods: [],
      },
    })
  } else if (method === 'session/new') {
    send({ jsonrpc: '2.0', id, result: { sessionId } })
  } else if (method === 'session/prompt') {
    const text = (params.prompt ?? []).map((block) => block.text ?? '').join('\n')
    runPrompt(id, text)
  } else {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Método no soportado: ${method}` } })
  }
})

function chunk(text) {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
    },
  })
}

function handleResponse(message) {
  if (!active || !active.pendingPermissions.has(message.id)) return
  const resolve = active.pendingPermissions.get(message.id)
  active.pendingPermissions.delete(message.id)
  resolve(message.result ?? { outcome: { outcome: 'cancelled' } })
}

function runPrompt(id, text) {
  let cancelled = false
  const pendingPermissions = new Map()
  const finish = (stopReason) => {
    if (active && active.finish === finish) active = null
    send({ jsonrpc: '2.0', id, result: { stopReason } })
  }
  const turn = {
    finish,
    pendingPermissions,
    cancel: () => {
      cancelled = true
      finish('cancelled')
    },
  }
  active = turn

  if (text.includes('permiso')) {
    chunk('Voy a hacerlo. ')
    const permissionId = nextRequestId++
    new Promise((resolve) => {
      pendingPermissions.set(permissionId, resolve)
      send({
        jsonrpc: '2.0',
        id: permissionId,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: {
            toolCallId: 'tool-1',
            title: 'Acción de prueba',
            kind: 'other',
            status: 'pending',
          },
          options: [
            { optionId: 'permitir', name: 'Permitir', kind: 'allow_once' },
            { optionId: 'rechazar', name: 'Rechazar', kind: 'reject_once' },
          ],
        },
      })
    }).then((response) => {
      if (cancelled) return
      const outcome = response?.outcome
      if (outcome?.outcome === 'selected' && outcome.optionId === 'permitir') {
        chunk('Hecho con permiso.')
        finish('end_turn')
      } else if (outcome?.outcome === 'selected') {
        chunk('Permiso denegado.')
        finish('end_turn')
      } else {
        finish('cancelled')
      }
    })
    return
  }

  if (text.includes('largo')) {
    let count = 0
    const timer = setInterval(() => {
      if (cancelled) {
        clearInterval(timer)
        return
      }
      count += 1
      chunk(`parte ${count} `)
      if (count >= 200) {
        clearInterval(timer)
        finish('end_turn')
      }
    }, 20)
    const cancel = turn.cancel
    turn.cancel = () => {
      clearInterval(timer)
      cancel()
    }
    return
  }

  if (text.includes('desconectar')) {
    process.exit(1)
  }

  chunk('Hola ')
  chunk('mundo')
  finish('end_turn')
}
