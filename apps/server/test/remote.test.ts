import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  AuthResponse,
  BootstrapResponse,
  CallsConfigResponse,
  ClientConfigResponse,
  InviteInfo,
} from '@nexo/shared'
import { extraIceCandidatesForHost, replaceIceCandidateHost } from '@nexo/shared'
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { buildApp } from '../src/app.js'
import type { AppConfig } from '../src/config.js'
import {
  buildPublicUrl,
  isTailscaleIp,
  isTrustedProxy,
  normalizeIp,
  normalizeOrigin,
  normalizePublicUrl,
  parseTrustedProxies,
  resolveRemoteContext,
} from '../src/remote.js'
import { api, bootstrap, cookieFrom, generalOf, register, WsClient } from './support.js'

let tempDir: string
const apps: FastifyInstance[] = []

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-remote-test-'))
  apps.length = 0
})

afterEach(async () => {
  for (const app of [...apps].reverse()) {
    await app.close()
  }
  fs.rmSync(tempDir, { recursive: true, force: true })
})

function baseConfig(extra: Partial<AppConfig> = {}): Partial<AppConfig> {
  return {
    dataDir: tempDir,
    dbPath: ':memory:',
    uploadsDir: path.join(tempDir, 'uploads'),
    webDistDir: path.join(tempDir, 'missing-web'),
    logger: false,
    ...extra,
  }
}

async function makeApp(
  config: Partial<AppConfig> = {},
  options: { rateLimit?: { max?: number; timeWindow?: number | string } } = {},
): Promise<FastifyInstance> {
  const app = await buildApp({
    config: baseConfig(config),
    logger: false,
    schedulerIntervalMs: 60_000,
    automationIntervalMs: 60_000,
    rateLimit: options.rateLimit,
  })
  apps.push(app)
  return app
}

function clientFrom(response: LightMyRequestResponse): { cookie: string; rawCookie: string } {
  const body = response.json() as AuthResponse
  const workspace = body.me.workspaces[0]
  if (!workspace) throw new Error('Sin espacio en el registro.')
  const header = response.headers['set-cookie']
  const raw = Array.isArray(header) ? header[0] : header
  return { cookie: cookieFrom(response), rawCookie: String(raw ?? '') }
}

function probeWs(
  url: string,
  cookie: string,
  origin: string,
): Promise<{ opened: boolean; status?: number; closeCode?: number }> {
  return new Promise((resolve) => {
    let settled = false
    let receivedHello = false
    let ws: WebSocket | null = null
    const timer = setTimeout(() => {
      ws?.terminate()
      done({ opened: false })
    }, 2500)
    const done = (result: { opened: boolean; status?: number; closeCode?: number }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    ws = new WebSocket(url, { headers: { Cookie: cookie, Origin: origin } })
    ws.on('message', () => {
      receivedHello = true
      ws?.close()
    })
    ws.on('close', (code) => {
      if (receivedHello) done({ opened: true })
      else done({ opened: false, closeCode: code })
    })
    ws.on('unexpected-response', (_request, response) => {
      response.resume()
      done({ opened: false, status: response.statusCode })
      ws?.terminate()
    })
    ws.on('error', () => done({ opened: false }))
  })
}

describe('proxies de confianza y cabeceras reenviadas', () => {
  it('normaliza IPs, CIDR y alias loopback e ignora entradas inválidas', () => {
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1')
    expect(normalizeIp('[::1]')).toBe('::1')
    expect(normalizeIp('198.51.100.4:8080')).toBe('198.51.100.4')
    expect(normalizeIp('basura')).toBeNull()

    const parsed = parseTrustedProxies('127.0.0.1, 10.0.0.0/8, nope, ::1, loopback')
    expect(parsed.invalid).toEqual(['nope'])
    expect(parsed.rules.length).toBeGreaterThan(3)

    expect(isTrustedProxy('127.0.0.9', ['127.0.0.0/8'])).toBe(true)
    expect(isTrustedProxy('::ffff:10.1.2.3', ['10.0.0.0/8'])).toBe(true)
    expect(isTrustedProxy('192.168.1.2', ['10.0.0.0/8'])).toBe(false)
    expect(isTrustedProxy('fd7a:115c:a1e0::1', ['fd7a:115c:a1e0::/48'])).toBe(true)
    expect(isTrustedProxy('::1', ['loopback'])).toBe(true)
    expect(isTrustedProxy('127.0.0.1', [])).toBe(false)

    expect(isTailscaleIp('100.64.0.1')).toBe(true)
    expect(isTailscaleIp('100.127.255.254')).toBe(true)
    expect(isTailscaleIp('100.63.255.255')).toBe(false)
    expect(isTailscaleIp('100.128.0.0')).toBe(false)
    expect(isTailscaleIp('8.8.8.8')).toBe(false)
    expect(isTailscaleIp('fd7a:115c:a1e0::1')).toBe(true)
    expect(isTailscaleIp('::1')).toBe(false)
  })

  it('ignora cabeceras falsificadas si el par no es un proxy configurado', () => {
    const context = resolveRemoteContext({
      peerAddress: '203.0.113.5',
      headers: {
        host: 'nexo.example.com',
        'x-forwarded-for': '198.51.100.20',
        'cf-connecting-ip': '198.51.100.21',
        'x-forwarded-proto': 'https',
      },
      trustedProxies: ['127.0.0.1'],
    })
    expect(context).toMatchObject({
      ip: '203.0.113.5',
      protocol: 'http',
      trustedProxy: false,
    })
  })

  it('prioriza CF-Connecting-IP y elige la IP no confiable más cercana de X-Forwarded-For', () => {
    const withCf = resolveRemoteContext({
      peerAddress: '::ffff:127.0.0.1',
      headers: {
        host: 'nexo.example.com',
        'x-forwarded-for': '203.0.113.9',
        'cf-connecting-ip': '198.51.100.20',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'nexo.example.com',
      },
      trustedProxies: ['127.0.0.1'],
    })
    expect(withCf).toMatchObject({
      ip: '198.51.100.20',
      protocol: 'https',
      host: 'nexo.example.com',
      trustedProxy: true,
    })

    // Cadena: cliente falsificado, cliente real, proxy de confianza intermedio.
    const chain = resolveRemoteContext({
      peerAddress: '127.0.0.1',
      headers: {
        'x-forwarded-for': '203.0.113.9, 198.51.100.7, 10.0.0.5',
        'x-forwarded-proto': 'ftp',
      },
      trustedProxies: ['127.0.0.1', '10.0.0.0/8'],
    })
    expect(chain.ip).toBe('198.51.100.7')
    expect(chain.protocol).toBe('http')

    const badCf = resolveRemoteContext({
      peerAddress: '127.0.0.1',
      headers: {
        'cf-connecting-ip': 'no-es-ip',
        'x-forwarded-for': '198.51.100.8',
        'x-forwarded-proto': 'https',
      },
      trustedProxies: ['127.0.0.1'],
    })
    expect(badCf.ip).toBe('198.51.100.8')
    expect(badCf.protocol).toBe('https')

    // Si toda la cadena XFF son proxies de confianza, se usa el par como IP.
    const allTrusted = resolveRemoteContext({
      peerAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '10.0.0.5' },
      trustedProxies: ['127.0.0.1', '10.0.0.0/8'],
    })
    expect(allTrusted.ip).toBe('127.0.0.1')
  })

  it('normaliza la URL pública y construye enlaces aunque la petición llegue por HTTP interno', () => {
    expect(normalizePublicUrl('https://Nexo.Example.com/')).toBe('https://nexo.example.com')
    expect(normalizePublicUrl('http://100.64.1.2:4000')).toBe('http://100.64.1.2:4000')
    expect(normalizePublicUrl('https://nexo.example.com/sub')).toBeNull()
    expect(normalizePublicUrl('https://user:pass@nexo.example.com')).toBeNull()
    expect(normalizePublicUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeOrigin('https://app.example.com/')).toBe('https://app.example.com')
    expect(buildPublicUrl('https://nexo.example.com/', '/invite/ABC')).toBe(
      'https://nexo.example.com/invite/ABC',
    )
    expect(buildPublicUrl(null, '/invite/ABC')).toBeNull()

    const mdns =
      'candidate:1 1 udp 2122260223 2222-abcd.local 55000 typ host generation 0 ufrag abcd'
    expect(replaceIceCandidateHost(mdns, '100.101.102.30')).toContain('100.101.102.30 55000')
    expect(extraIceCandidatesForHost(mdns, ['100.101.102.30', '100.101.102.31'])).toHaveLength(2)
    expect(
      replaceIceCandidateHost(
        'candidate:2 1 udp 1694498815 203.0.113.5 40000 typ srflx raddr 0.0.0.0 rport 0',
        '100.64.0.1',
      ),
    ).toBeNull()
  })
})

describe('HTTP tras túnel: cookies, CORS, URL pública y WebSocket', () => {
  it('marca cookies Secure según el HTTPS real, genera enlaces públicos y aplica CORS', async () => {
    const app = await makeApp({
      trustedProxies: ['127.0.0.1', '::1'],
      publicUrl: 'https://nexo.example.com',
      corsOrigins: ['https://app.trycloudflare.com', 'http://100.64.1.2:4000'],
      cookieSecure: 'auto',
    })

    const registration = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: '127.0.0.1',
      headers: {
        'x-forwarded-for': '198.51.100.20',
        'x-forwarded-proto': 'https',
      },
      payload: { name: 'Alice', email: 'alice@example.com', password: 'dummy-clave-123' },
    })
    expect(registration.statusCode, registration.body).toBe(201)
    const alice = clientFrom(registration)
    expect(alice.rawCookie).toContain('HttpOnly')
    expect(alice.rawCookie).toContain('SameSite=Lax')
    expect(alice.rawCookie).toContain('Secure')

    const configResponse = await app.inject({ method: 'GET', url: '/api/config' })
    expect(configResponse.statusCode).toBe(200)
    expect(configResponse.json() as ClientConfigResponse).toEqual({
      publicUrl: 'https://nexo.example.com',
    })

    const bootResponse = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${(registration.json() as AuthResponse).me.workspaces[0]?.id}/bootstrap`,
      headers: { cookie: alice.cookie },
    })
    expect(bootResponse.statusCode).toBe(200)
    const inviteCode = (bootResponse.json() as BootstrapResponse).workspace.inviteCode
    const inviteResponse = await app.inject({ method: 'GET', url: `/api/invites/${inviteCode}` })
    expect(inviteResponse.statusCode).toBe(200)
    const invite = inviteResponse.json() as InviteInfo
    expect(invite.inviteUrl).toBe(`https://nexo.example.com/invite/${inviteCode}`)

    // Un cliente directo que falsifica cabeceras no obtiene cookie Secure ni IP confiable.
    const spoofed = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: '203.0.113.50',
      headers: {
        'x-forwarded-for': '198.51.100.21',
        'cf-connecting-ip': '198.51.100.22',
        'x-forwarded-proto': 'https',
      },
      payload: { name: 'Spoof', email: 'spoof@example.com', password: 'dummy-clave-123' },
    })
    expect(spoofed.statusCode, spoofed.body).toBe(201)
    expect(clientFrom(spoofed).rawCookie).not.toContain('Secure')

    // Proxy confiable con X-Forwarded-Proto http: sin Secure.
    const plain = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: '::ffff:127.0.0.1',
      headers: {
        'x-forwarded-for': '198.51.100.23',
        'x-forwarded-proto': 'http',
      },
      payload: { name: 'Plain', email: 'plain@example.com', password: 'dummy-clave-123' },
    })
    expect(plain.statusCode, plain.body).toBe(201)
    expect(clientFrom(plain).rawCookie).not.toContain('Secure')

    // Mismo proxy con IPv4 mapeada y https real: Secure.
    const mapped = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: '::ffff:127.0.0.1',
      headers: {
        'x-forwarded-for': '198.51.100.24',
        'x-forwarded-proto': 'https',
      },
      payload: { name: 'Mapped', email: 'mapped@example.com', password: 'dummy-clave-123' },
    })
    expect(mapped.statusCode, mapped.body).toBe(201)
    expect(clientFrom(mapped).rawCookie).toContain('Secure')

    // CORS: origen permitido con credenciales y preflight.
    const cors = await app.inject({
      method: 'GET',
      url: '/api/config',
      headers: { origin: 'https://app.trycloudflare.com' },
    })
    expect(cors.statusCode).toBe(200)
    expect(cors.headers['access-control-allow-origin']).toBe('https://app.trycloudflare.com')
    expect(cors.headers['access-control-allow-credentials']).toBe('true')
    expect(cors.headers.vary).toContain('Origin')

    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/config',
      headers: {
        origin: 'https://app.trycloudflare.com',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-nexo',
      },
    })
    expect(preflight.statusCode).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe('https://app.trycloudflare.com')
    expect(String(preflight.headers['access-control-allow-methods'])).toContain('POST')
    expect(preflight.headers['access-control-allow-headers']).toBe('content-type,x-nexo')

    // Origen no permitido: sin cabeceras CORS y preflight rechazado.
    const evil = await app.inject({
      method: 'GET',
      url: '/api/config',
      headers: { origin: 'https://evil.example' },
    })
    expect(evil.statusCode).toBe(200)
    expect(evil.headers['access-control-allow-origin']).toBeUndefined()
    const evilPreflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/config',
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
      },
    })
    expect(evilPreflight.statusCode).toBe(403)
    expect(evilPreflight.headers['access-control-allow-origin']).toBeUndefined()

    // La URL pública y el mismo origen local funcionan sin listarlos en CORS.
    const publicOrigin = await app.inject({
      method: 'GET',
      url: '/api/config',
      remoteAddress: '127.0.0.1',
      headers: {
        host: 'nexo.example.com',
        origin: 'https://nexo.example.com',
        'x-forwarded-proto': 'https',
      },
    })
    expect(publicOrigin.headers['access-control-allow-origin']).toBe('https://nexo.example.com')
    const localOrigin = await app.inject({
      method: 'GET',
      url: '/api/config',
      headers: { host: '127.0.0.1:4000', origin: 'http://127.0.0.1:4000' },
    })
    expect(localOrigin.statusCode).toBe(200)
    expect(localOrigin.headers['access-control-allow-origin']).toBe('http://127.0.0.1:4000')
  })

  it('mantiene el comportamiento local sin proxies ni URL pública', async () => {
    const app = await makeApp({ cookieSecure: 'auto' })
    const alice = await register(app, 'Alice', 'alice@example.com')
    const boot = await bootstrap(app, alice)
    const config = await app.inject({ method: 'GET', url: '/api/config' })
    expect(config.json() as ClientConfigResponse).toEqual({ publicUrl: null })
    const invite = await app.inject({
      method: 'GET',
      url: `/api/invites/${boot.workspace.inviteCode}`,
    })
    expect((invite.json() as InviteInfo).inviteUrl).toBeNull()

    const registration = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: '203.0.113.90',
      headers: {
        'x-forwarded-for': '198.51.100.90',
        'x-forwarded-proto': 'https',
        'cf-connecting-ip': '198.51.100.91',
      },
      payload: { name: 'Local', email: 'local@example.com', password: 'dummy-clave-123' },
    })
    expect(registration.statusCode, registration.body).toBe(201)
    expect(clientFrom(registration).rawCookie).not.toContain('Secure')
  })

  it('valida el origen también en el WebSocket /ws', async () => {
    const app = await makeApp({
      trustedProxies: ['127.0.0.1', '::1'],
      corsOrigins: ['https://app.trycloudflare.com'],
    })
    const alice = await register(app, 'Alice', 'alice@example.com')
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`

    const allowed = await probeWs(wsUrl, alice.cookie, 'https://app.trycloudflare.com')
    expect(allowed.opened).toBe(true)
    const sameOrigin = await probeWs(wsUrl, alice.cookie, address)
    expect(sameOrigin.opened).toBe(true)
    const blocked = await probeWs(wsUrl, alice.cookie, 'https://evil.example')
    expect(blocked).toMatchObject({ opened: false, closeCode: 4403 })
  })
})

describe('limitador de peticiones con IP real', () => {
  it('no permite falsificar cabeceras y separa cubos por IP real tras el proxy', async () => {
    const app = await makeApp(
      { trustedProxies: ['127.0.0.1'] },
      { rateLimit: { max: 2, timeWindow: '1 minute' } },
    )
    const get = (options: Pick<InjectOptions, 'remoteAddress' | 'headers'>) =>
      app.inject({ method: 'GET', url: '/api/config', ...options })

    // Cliente directo no confiable: rotar XFF/CF no le da cubos nuevos.
    const spoofStatuses: number[] = []
    for (let index = 0; index < 3; index += 1) {
      const response = await get({
        remoteAddress: '203.0.113.50',
        headers: {
          'x-forwarded-for': `198.51.100.${10 + index}`,
          'cf-connecting-ip': `198.51.100.${20 + index}`,
          'x-forwarded-proto': 'https',
        },
      })
      spoofStatuses.push(response.statusCode)
    }
    expect(spoofStatuses).toEqual([200, 200, 429])

    // Proxy confiable: CF-Connecting-IP manda sobre XFF.
    const cf = (ip: string, xff?: string) =>
      get({
        remoteAddress: '127.0.0.1',
        headers: {
          'cf-connecting-ip': ip,
          ...(xff ? { 'x-forwarded-for': xff } : {}),
        },
      })
    expect((await cf('198.51.100.1')).statusCode).toBe(200)
    expect((await cf('198.51.100.1')).statusCode).toBe(200)
    expect((await cf('198.51.100.1', '203.0.113.77')).statusCode).toBe(429)
    expect((await cf('198.51.100.2', '203.0.113.77')).statusCode).toBe(200)

    // Solo XFF: la IP real es la no confiable más cercana al proxy (la derecha).
    const xff = (value: string) =>
      get({ remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': value } })
    expect((await xff('10.0.0.1, 198.51.100.9')).statusCode).toBe(200)
    expect((await xff('10.0.0.2, 198.51.100.9')).statusCode).toBe(200)
    expect((await xff('10.0.0.3, 198.51.100.9')).statusCode).toBe(429)
    expect((await xff('198.51.100.10')).statusCode).toBe(200)
  })
})

describe('llamadas con Tailscale y candidatos ICE extra', () => {
  it('expone NEXO_ICE_EXTRA_CANDIDATES y añade un candidato con la IP 100.x del emisor', async () => {
    const app = await makeApp({
      trustedProxies: ['loopback'],
      iceExtraCandidates: ['100.101.102.103', '100.101.102.104', 'stun:stun.example.com:3478'],
    })
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const general = generalOf(await bootstrap(app, alice))

    const configResponse = await api(app, alice, 'GET', '/api/calls/config')
    expect(configResponse.statusCode).toBe(200)
    const callConfig = configResponse.json() as CallsConfigResponse
    expect(callConfig.extraIceCandidates).toEqual([
      '100.101.102.103',
      '100.101.102.104',
      'stun:stun.example.com:3478',
    ])

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const aliceWs = new WsClient(wsUrl, alice.cookie, { 'X-Forwarded-For': '100.101.102.20' })
    const bobWs = new WsClient(wsUrl, bob.cookie, { 'X-Forwarded-For': '100.101.102.30' })
    await Promise.all([aliceWs.opened, bobWs.opened])

    aliceWs.send({ type: 'call.join', channelId: general.id })
    await aliceWs.waitFor('call.joined', (event) => event.call.channelId === general.id)
    bobWs.send({ type: 'call.join', channelId: general.id })
    await bobWs.waitFor('call.joined', (event) => event.call.participants.length === 2)
    await aliceWs.waitFor('call.state', (event) => event.call?.participants.length === 2)

    const mdns =
      'candidate:1 1 udp 2122260223 2222-abcd.local 55000 typ host generation 0 ufrag abcd'
    bobWs.send({
      type: 'call.signal',
      channelId: general.id,
      to: alice.user.id,
      signal: { kind: 'candidate', candidate: { candidate: mdns, sdpMLineIndex: 0 } },
    })

    const original = await aliceWs.waitFor(
      'call.signal',
      (event) =>
        event.from === bob.user.id &&
        event.signal.kind === 'candidate' &&
        event.signal.candidate.candidate.includes('2222-abcd.local'),
    )
    expect(original.signal.kind).toBe('candidate')

    const extra = await aliceWs.waitFor(
      'call.signal',
      (event) =>
        event.from === bob.user.id &&
        event.signal.kind === 'candidate' &&
        event.signal.candidate.candidate.includes('100.101.102.30'),
    )
    if (extra.signal.kind === 'candidate') {
      expect(extra.signal.candidate.candidate).toBe(
        'candidate:1 1 udp 2122260223 100.101.102.30 55000 typ host generation 0 ufrag abcd',
      )
      expect(extra.signal.candidate.sdpMLineIndex).toBe(0)
    }

    // Alice también entra por Tailscale: Bob recibe su candidato original y el extra.
    aliceWs.send({
      type: 'call.signal',
      channelId: general.id,
      to: bob.user.id,
      signal: { kind: 'candidate', candidate: { candidate: mdns, sdpMLineIndex: 0 } },
    })
    const fromAlice = await bobWs.waitFor(
      'call.signal',
      (event) =>
        event.from === alice.user.id &&
        event.signal.kind === 'candidate' &&
        event.signal.candidate.candidate.includes('2222-abcd.local'),
    )
    expect(fromAlice.signal.kind).toBe('candidate')
    // Bob también recibe el candidato extra de Alice (100.x).
    const fromAliceExtra = await bobWs.waitFor(
      'call.signal',
      (event) =>
        event.from === alice.user.id &&
        event.signal.kind === 'candidate' &&
        event.signal.candidate.candidate.includes('100.101.102.20'),
    )
    expect(fromAliceExtra.signal.kind).toBe('candidate')

    aliceWs.close()
    bobWs.close()
  })
})
