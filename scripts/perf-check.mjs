#!/usr/bin/env node
// Medición reproducible de los objetivos locales de latencia del servidor.
// Arranca el servidor compilado con una base temporal, ejecuta un flujo real
// (registro, espacio, mensajes, búsqueda, actividad) y comprueba los presupuestos.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ENTRY = path.resolve(process.cwd(), 'apps', 'server', 'dist', 'index.js')
const BUDGETS = {
  'send-ack': { p95: 200, label: 'Acuse del servidor al enviar' },
  'messages-list': { p95: 150, label: 'Carga de mensajes del canal' },
  search: { p95: 300, label: 'Búsqueda' },
  activity: { p95: 300, label: 'Bandeja de actividad' },
  bootstrap: { p95: 2000, label: 'Carga inicial (bootstrap)' },
  'forum-topics': { p95: 200, label: 'Listado de temas del foro' },
  'forum-search': { p95: 300, label: 'Búsqueda dentro del foro' },
  'forum-topic': { p95: 150, label: 'Carga de un tema con respuestas' },
  'forum-reply': { p95: 200, label: 'Acuse al responder en un tema' },
  'note-save': { p95: 200, label: 'Guardar documento de nota' },
  'note-get': { p95: 150, label: 'Cargar nota' },
  'list-detail': { p95: 150, label: 'Cargar lista con filas' },
  'list-row': { p95: 200, label: 'Actualizar fila de lista' },
  assets: { p95: 150, label: 'Assets del compositor' },
  'scheduled-create': { p95: 200, label: 'Programar mensaje' },
  'reminder-create': { p95: 200, label: 'Crear recordatorio' },
}

if (!fs.existsSync(ENTRY)) {
  console.error(`No se encontró ${ENTRY}. Ejecuta «pnpm build» antes de medir.`)
  process.exit(1)
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-perf-'))
const port = 41000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`

const server = spawn(process.execPath, [ENTRY], {
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    NEXO_DATA_DIR: tempDir,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})

let serverOutput = ''
server.stdout.on('data', (chunk) => {
  serverOutput += chunk.toString()
})
server.stderr.on('data', (chunk) => {
  serverOutput += chunk.toString()
})

function cleanup() {
  try {
    server.kill()
  } catch {
    // El proceso ya terminó.
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true })
  } catch {
    // La carpeta temporal ya no existe.
  }
}

async function waitForServer(timeoutMs = 15000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (server.exitCode !== null) {
      throw new Error(`El servidor terminó antes de arrancar:\n${serverOutput}`)
    }
    try {
      const response = await fetch(`${base}/api/me`)
      if (response.status === 401 || response.status === 200) return
    } catch {
      // Todavía no escucha.
    }
    await new Promise((resolve) => setTimeout(resolve, 80))
  }
  throw new Error(`El servidor no respondió a tiempo:\n${serverOutput}`)
}

function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))
  return sorted[index] ?? 0
}

const samples = {}

async function measure(name, fn) {
  const started = performance.now()
  const result = await fn()
  const ms = performance.now() - started
  if (!samples[name]) samples[name] = []
  samples[name].push(ms)
  return result
}

async function main() {
  await waitForServer()

  const stamp = Date.now()
  const registerResponse = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Perfil de Medición',
      email: `perf-${stamp}@example.com`,
      password: 'dummy-clave-123',
    }),
  })
  if (registerResponse.status !== 201) {
    throw new Error(`Registro falló (${registerResponse.status}): ${await registerResponse.text()}`)
  }
  const cookie = (registerResponse.headers.getSetCookie?.() ?? [])
    .map((value) => value.split(';')[0])
    .find(Boolean)
  if (!cookie) throw new Error('El registro no devolvió cookie de sesión.')
  const auth = await registerResponse.json()
  const workspaceId = auth.me.workspaces[0].id
  const headers = { cookie, 'Content-Type': 'application/json' }
  const api = (url, options = {}) => fetch(`${base}/api${url}`, { ...options, headers })

  for (let index = 0; index < 10; index += 1) {
    await measure('bootstrap', async () => {
      const response = await api(`/workspaces/${workspaceId}/bootstrap`)
      if (!response.ok) throw new Error(`bootstrap ${response.status}`)
      return response.json()
    })
  }
  const boot = await (await api(`/workspaces/${workspaceId}/bootstrap`)).json()
  const channelId = boot.channels[0].id

  for (let index = 0; index < 40; index += 1) {
    await measure('send-ack', async () => {
      const response = await api(`/channels/${channelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: `Mensaje de medición ${index} con una frase razonable para el cuerpo.`,
          clientMsgId: `perf-${stamp}-${index}`,
        }),
      })
      if (!response.ok) throw new Error(`send ${response.status}`)
      return response.json()
    })
  }

  for (let index = 0; index < 20; index += 1) {
    await measure('messages-list', async () => {
      const response = await api(`/channels/${channelId}/messages?limit=50`)
      if (!response.ok) throw new Error(`messages ${response.status}`)
      return response.json()
    })
  }

  for (let index = 0; index < 10; index += 1) {
    await measure('search', async () => {
      const response = await api(
        `/workspaces/${workspaceId}/search?q=${encodeURIComponent('medición')}`,
      )
      if (!response.ok) throw new Error(`search ${response.status}`)
      return response.json()
    })
  }

  for (let index = 0; index < 10; index += 1) {
    await measure('activity', async () => {
      const response = await api(`/workspaces/${workspaceId}/activity`)
      if (!response.ok) throw new Error(`activity ${response.status}`)
      return response.json()
    })
  }

  // Foros: canal de tipo foro, temas con etiquetas y respuestas reales.
  const forumResponse = await api(`/workspaces/${workspaceId}/channels`, {
    method: 'POST',
    body: JSON.stringify({
      name: 'foro-medicion',
      kind: 'public',
      channelType: 'forum',
    }),
  })
  if (!forumResponse.ok) throw new Error(`forum channel ${forumResponse.status}`)
  const forum = await forumResponse.json()
  const tags = ['ayuda', 'diseno', 'soporte']
  let measuredTopic = null
  for (let index = 0; index < 24; index += 1) {
    const topicResponse = await api(`/channels/${forum.id}/forum/topics`, {
      method: 'POST',
      body: JSON.stringify({
        title: `Tema de medición ${index}`,
        content: `Contenido de medición ${index} con una pregunta razonable sobre el producto.`,
        tags: [tags[index % tags.length]],
      }),
    })
    if (!topicResponse.ok) throw new Error(`forum topic ${topicResponse.status}`)
    const topic = await topicResponse.json()
    if (index === 0) measuredTopic = topic
  }
  if (!measuredTopic) throw new Error('No se creó el tema de medición.')
  for (let index = 0; index < 12; index += 1) {
    await measure('forum-reply', async () => {
      const response = await api(`/channels/${forum.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          parentId: measuredTopic.post.id,
          content: `Respuesta de medición ${index} al tema inicial.`,
          clientMsgId: `perf-forum-${stamp}-${index}`,
        }),
      })
      if (!response.ok) throw new Error(`forum reply ${response.status}`)
      return response.json()
    })
  }
  for (let index = 0; index < 25; index += 1) {
    await measure('forum-topics', async () => {
      const response = await api(`/channels/${forum.id}/forum/topics`)
      if (!response.ok) throw new Error(`forum topics ${response.status}`)
      return response.json()
    })
  }
  for (let index = 0; index < 12; index += 1) {
    await measure('forum-search', async () => {
      const response = await api(
        `/channels/${forum.id}/forum/topics?q=${encodeURIComponent('medición')}&tag=ayuda&state=open&sort=newest`,
      )
      if (!response.ok) throw new Error(`forum search ${response.status}`)
      return response.json()
    })
  }
  for (let index = 0; index < 20; index += 1) {
    await measure('forum-topic', async () => {
      const response = await api(`/forum/topics/${measuredTopic.topic.id}`)
      if (!response.ok) throw new Error(`forum topic detail ${response.status}`)
      return response.json()
    })
  }

  // Notas, listas, programados y recordatorios.
  const noteResponse = await api('/notes', {
    method: 'POST',
    body: JSON.stringify({ scopeType: 'channel', scopeId: channelId }),
  })
  if (!noteResponse.ok) throw new Error(`note create ${noteResponse.status}`)
  const note = (await noteResponse.json()).note
  const noteBlocks = [
    { id: 'perf-h', type: 'heading1', text: 'Nota de medición' },
    { id: 'perf-p', type: 'paragraph', text: 'Contenido de medición con varias palabras.' },
    { id: 'perf-t', type: 'todo', text: 'Revisar resultados', checked: false },
    { id: 'perf-c', type: 'code', text: 'pnpm check' },
    {
      id: 'perf-tab',
      type: 'table',
      text: '',
      rows: [
        ['Tema', 'Responsable'],
        ['Medición', 'Equipo'],
      ],
    },
  ]
  for (let index = 0; index < 20; index += 1) {
    await measure('note-save', async () => {
      const response = await api(`/notes/${note.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ document: { blocks: noteBlocks } }),
      })
      if (!response.ok) throw new Error(`note save ${response.status}`)
      return response.json()
    })
  }
  for (let index = 0; index < 20; index += 1) {
    await measure('note-get', async () => {
      const response = await api(`/notes/${note.id}`)
      if (!response.ok) throw new Error(`note get ${response.status}`)
      return response.json()
    })
  }

  const listResponse = await api(`/channels/${channelId}/lists`, {
    method: 'POST',
    body: JSON.stringify({ title: 'Lista de medición', template: 'tasks' }),
  })
  if (!listResponse.ok) throw new Error(`list create ${listResponse.status}`)
  let list = await listResponse.json()
  if (!list.rows[0]) {
    const rowResponse = await api(`/lists/${list.list.id}/rows`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    if (!rowResponse.ok) throw new Error(`list row create ${rowResponse.status}`)
    list = await rowResponse.json()
  }
  const listRowId = list.rows[0].id
  const listTextColumn = list.columns[0].id
  for (let index = 0; index < 20; index += 1) {
    await measure('list-detail', async () => {
      const response = await api(`/lists/${list.list.id}`)
      if (!response.ok) throw new Error(`list detail ${response.status}`)
      return response.json()
    })
  }
  for (let index = 0; index < 20; index += 1) {
    await measure('list-row', async () => {
      const response = await api(`/lists/${list.list.id}/rows/${listRowId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          cells: { [listTextColumn]: `Tarea de medición ${index}` },
          dueDate: '2026-12-31',
        }),
      })
      if (!response.ok) throw new Error(`list row ${response.status}`)
      return response.json()
    })
  }
  for (let index = 0; index < 20; index += 1) {
    await measure('assets', async () => {
      const response = await api(`/channels/${channelId}/assets`)
      if (!response.ok) throw new Error(`assets ${response.status}`)
      return response.json()
    })
  }

  const reminderMessageResponse = await api(`/channels/${channelId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content: 'Mensaje para recordatorio de medición.' }),
  })
  if (!reminderMessageResponse.ok)
    throw new Error(`reminder message ${reminderMessageResponse.status}`)
  const reminderMessage = await reminderMessageResponse.json()
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  for (let index = 0; index < 10; index += 1) {
    await measure('scheduled-create', async () => {
      const response = await api('/scheduled-messages', {
        method: 'POST',
        body: JSON.stringify({
          channelId,
          content: `Mensaje programado de medición ${index}`,
          scheduledFor: future,
        }),
      })
      if (!response.ok) throw new Error(`scheduled create ${response.status}`)
      return response.json()
    })
  }
  for (let index = 0; index < 10; index += 1) {
    await measure('reminder-create', async () => {
      const response = await api('/reminders', {
        method: 'POST',
        body: JSON.stringify({ messageId: reminderMessage.id, remindAt: future }),
      })
      if (!response.ok) throw new Error(`reminder create ${response.status}`)
      return response.json()
    })
  }

  console.log('\nObjetivos locales medidos (servidor compilado, base temporal)')
  console.log('──────────────────────────────────────────────────────────────')
  let failed = false
  for (const [name, budget] of Object.entries(BUDGETS)) {
    const values = samples[name] ?? []
    const p50 = percentile(values, 0.5)
    const p95 = percentile(values, 0.95)
    const ok = p95 <= budget.p95
    if (!ok) failed = true
    console.log(
      `${ok ? '✔' : '✘'} ${budget.label.padEnd(34)} p50 ${p50.toFixed(2).padStart(7)} ms · p95 ${p95
        .toFixed(2)
        .padStart(7)} ms · objetivo p95 < ${budget.p95} ms (n=${values.length})`,
    )
  }
  console.log('\nNota: mide latencia del servidor local. Los tiempos de interfaz')
  console.log('(cambio de canal en caché, eco local) se registran en window.__nexoPerf.\n')

  if (failed) {
    console.error('Algún objetivo local superó su presupuesto.')
    process.exitCode = 1
  }
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  cleanup()
}
