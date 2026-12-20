import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { MeResponse, User } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { register, sleep } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-appearance-'))
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: ':memory:',
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    logger: false,
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

describe('apariencia por persona', () => {
  it('empieza con los valores por defecto y los expone en /api/me', async () => {
    const alice = await register(app, 'Alice', 'alice-appearance@example.com')
    expect(alice.user.appearance).toEqual({
      theme: 'system',
      accent: 'coral',
      density: 'comfortable',
      chatFontSize: 'medium',
    })

    const meResponse = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: alice.cookie },
    })
    expect(meResponse.statusCode, meResponse.body).toBe(200)
    const me = meResponse.json() as MeResponse
    expect(me.user.appearance).toEqual(alice.user.appearance)
  })

  it('guarda cambios parciales, los persiste y los devuelve en el usuario', async () => {
    const alice = await register(app, 'Alice', 'alice-save@example.com')
    const first = await app.inject({
      method: 'PATCH',
      url: '/api/me/appearance',
      headers: { cookie: alice.cookie },
      payload: { theme: 'nexo', accent: 'gold' },
    })
    expect(first.statusCode, first.body).toBe(200)
    const updated = first.json() as { user: User }
    expect(updated.user.appearance).toEqual({
      theme: 'nexo',
      accent: 'gold',
      density: 'comfortable',
      chatFontSize: 'medium',
    })
    expect(updated.user.name).toBe('Alice')

    const second = await app.inject({
      method: 'PATCH',
      url: '/api/me/appearance',
      headers: { cookie: alice.cookie },
      payload: { density: 'compact', chatFontSize: 'large' },
    })
    expect(second.statusCode, second.body).toBe(200)
    expect((second.json() as { user: User }).user.appearance).toEqual({
      theme: 'nexo',
      accent: 'gold',
      density: 'compact',
      chatFontSize: 'large',
    })

    const meResponse = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: alice.cookie },
    })
    const me = meResponse.json() as MeResponse
    expect(me.user.appearance).toEqual({
      theme: 'nexo',
      accent: 'gold',
      density: 'compact',
      chatFontSize: 'large',
    })

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'alice-save@example.com', password: 'dummy-clave-123' },
    })
    expect(login.statusCode, login.body).toBe(200)
    const cookie = login.headers['set-cookie'] as string | string[] | undefined
    const raw = Array.isArray(cookie) ? cookie[0] : cookie
    const newCookie = String(raw).split(';')[0]
    const relogged = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: newCookie },
    })
    expect((relogged.json() as MeResponse).user.appearance).toEqual(me.user.appearance)
  })

  it('aísla la preferencia de cada persona', async () => {
    const alice = await register(app, 'Alice', 'alice-isolate@example.com')
    const bob = await register(app, 'Bob', 'bob-isolate@example.com')

    const change = await app.inject({
      method: 'PATCH',
      url: '/api/me/appearance',
      headers: { cookie: alice.cookie },
      payload: { theme: 'contrast', accent: 'violet', density: 'compact', chatFontSize: 'small' },
    })
    expect(change.statusCode, change.body).toBe(200)

    const bobMe = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: bob.cookie },
    })
    expect((bobMe.json() as MeResponse).user.appearance).toEqual({
      theme: 'system',
      accent: 'coral',
      density: 'comfortable',
      chatFontSize: 'medium',
    })

    const aliceMe = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: alice.cookie },
    })
    expect((aliceMe.json() as MeResponse).user.appearance).toEqual({
      theme: 'contrast',
      accent: 'violet',
      density: 'compact',
      chatFontSize: 'small',
    })
  })

  it('exige sesión y rechaza valores fuera del catálogo sin modificar lo guardado', async () => {
    const anonymous = await app.inject({
      method: 'PATCH',
      url: '/api/me/appearance',
      payload: { theme: 'dark' },
    })
    expect(anonymous.statusCode).toBe(401)
    expect((anonymous.json() as { code: string }).code).toBe('UNAUTHENTICATED')

    const alice = await register(app, 'Alice', 'alice-invalid@example.com')
    const invalidBodies = [
      { theme: 'neon' },
      { accent: 'blue' },
      { density: 'tiny' },
      { chatFontSize: 'giant' },
      { theme: 3 },
    ]
    for (const payload of invalidBodies) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/me/appearance',
        headers: { cookie: alice.cookie },
        payload,
      })
      expect(response.statusCode, JSON.stringify(payload)).toBe(400)
      expect((response.json() as { code: string }).code).toBe('VALIDATION')
    }

    const meResponse = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: alice.cookie },
    })
    expect((meResponse.json() as MeResponse).user.appearance).toEqual({
      theme: 'system',
      accent: 'coral',
      density: 'comfortable',
      chatFontSize: 'medium',
    })
  })

  it('no permite que una cookie inventada cambie la apariencia de otra persona', async () => {
    const alice = await register(app, 'Alice', 'alice-cookie@example.com')
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/me/appearance',
      headers: { cookie: 'nexo_session=inventada' },
      payload: { theme: 'dark' },
    })
    expect(response.statusCode).toBe(401)

    await sleep(1)
    const meResponse = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: alice.cookie },
    })
    expect((meResponse.json() as MeResponse).user.appearance.theme).toBe('system')
  })
})
