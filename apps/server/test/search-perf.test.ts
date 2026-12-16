import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SearchResponse } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { type Db, get, openDatabase } from '../src/db.js'
import { api, bootstrap, type Client, generalOf, register } from './support.js'

let app: FastifyInstance
let tempDir: string
let dbPath: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-search-perf-'))
  dbPath = path.join(tempDir, 'perf.db')
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath,
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    logger: false,
    schedulerIntervalMs: 60_000,
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

function seedLargeDataset(
  db: Db,
  client: Client,
  generalId: string,
  totalMessages: number,
): string[] {
  const alice = get<{ id: string }>(db, 'SELECT id FROM users WHERE id = ?', client.user.id)
  if (!alice) throw new Error('No se encontró el usuario de la prueba.')
  const now = Date.now()
  const channels = [generalId]
  db.exec('BEGIN IMMEDIATE')
  try {
    const insertChannel = db.prepare(
      `INSERT INTO channels (id, workspace_id, name, description, kind, channel_type, post_permission, created_by, last_seq, created_at)
       VALUES (?, ?, ?, '', 'public', 'chat', 'everyone', ?, 0, ?)`,
    )
    const insertMember = db.prepare(
      `INSERT INTO channel_members (channel_id, user_id, role, last_read_seq, joined_at)
       VALUES (?, ?, 'member', 0, ?)`,
    )
    for (let index = 1; index <= 7; index += 1) {
      const channelId = `perf-channel-${index}`
      channels.push(channelId)
      insertChannel.run(
        channelId,
        client.workspaceId,
        `perf-${index}`,
        client.user.id,
        new Date(now).toISOString(),
      )
      insertMember.run(channelId, client.user.id, new Date(now).toISOString())
    }
    const sequences = new Map<string, number>(channels.map((channelId) => [channelId, 0]))
    const insertMessage = db.prepare(
      `INSERT INTO messages (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq, created_at, edited_at, deleted_at)
       VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, NULL, NULL)`,
    )
    for (let index = 0; index < totalMessages; index += 1) {
      const channelId = channels[index % channels.length]
      if (!channelId) continue
      const seq = (sequences.get(channelId) ?? 0) + 1
      sequences.set(channelId, seq)
      const content =
        index % 25 === 0
          ? `Informe de constelación número ${index} con detalles del proyecto, seguimiento y acuerdos del equipo.`
          : `Actualización rutinaria número ${index} sobre tareas, diseño, reuniones y planificación semanal.`
      const createdAt = new Date(now - (totalMessages - index) * 1000).toISOString()
      insertMessage.run(
        `perf-msg-${index}`,
        channelId,
        client.workspaceId,
        client.user.id,
        content,
        seq,
        createdAt,
      )
    }
    const updateChannel = db.prepare('UPDATE channels SET last_seq = ? WHERE id = ?')
    for (const channelId of channels) {
      updateChannel.run(sequences.get(channelId) ?? 0, channelId)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return channels
}

describe('rendimiento de búsqueda global con datos grandes', () => {
  it('mantiene la búsqueda FTS5 por debajo de 300 ms con 10.000 mensajes', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const general = generalOf(await bootstrap(app, alice))
    const writer = openDatabase(dbPath)
    try {
      seedLargeDataset(writer, alice, general.id, 10_000)
      const indexed = get<{ count: number }>(
        writer,
        "SELECT COUNT(*) AS count FROM search_fts WHERE kind = 'message'",
      )
      expect(indexed?.count).toBe(10_000)
    } finally {
      writer.close()
    }

    for (let warmup = 0; warmup < 2; warmup += 1) {
      const response = await api(
        app,
        alice,
        'GET',
        `/api/workspaces/${alice.workspaceId}/search?q=constelacion`,
      )
      expect(response.statusCode, response.body).toBe(200)
    }

    const samples: number[] = []
    let lastBody: SearchResponse | null = null
    for (let iteration = 0; iteration < 20; iteration += 1) {
      const started = performance.now()
      const response = await api(
        app,
        alice,
        'GET',
        `/api/workspaces/${alice.workspaceId}/search?q=constelacion`,
      )
      samples.push(performance.now() - started)
      expect(response.statusCode, response.body).toBe(200)
      lastBody = response.json() as SearchResponse
    }
    expect(lastBody?.results).toHaveLength(10)
    expect(lastBody?.results.every((result) => result.type === 'message')).toBe(true)
    expect(lastBody?.counts.message).toBe(10)
    const sorted = [...samples].sort((left, right) => left - right)
    const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0
    console.info(
      `Búsqueda FTS5 con 10.000 mensajes: p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms (20 consultas, HTTP local incluido).`,
    )
    expect(p95).toBeLessThan(300)
  }, 30_000)
})
