import { isIP } from 'node:net'
import type { FastifyRequest } from 'fastify'

export type CookieSecureSetting = boolean | 'auto'

export interface RemoteContext {
  /** IP real del cliente tras recorrer solo proxies de confianza. */
  ip: string
  /** Cadena de direcciones desde el cliente hasta el proxy inmediato. */
  ips: string[]
  protocol: 'http' | 'https'
  host: string
  trustedProxy: boolean
}

export interface RemoteResolveInput {
  peerAddress?: string
  headers: Record<string, string | string[] | undefined>
  encrypted?: boolean
  trustedProxies: string[]
  publicUrl?: string
}

export interface RemoteSettings {
  trustedProxies: string[]
  publicUrl?: string
  corsOrigins: string[]
}

interface ProxyRule {
  family: 4 | 6
  network: bigint
  prefix: number
}

const CONTEXT = new WeakMap<object, RemoteContext>()
const LOOPBACK_RULES = ['127.0.0.0/8', '::1/128']

export function normalizeIp(value: string | null | undefined): string | null {
  if (!value) return null
  let candidate = value.trim()
  if (!candidate) return null
  if (candidate.startsWith('[') && candidate.endsWith(']')) candidate = candidate.slice(1, -1)
  const zone = candidate.indexOf('%')
  if (zone !== -1) candidate = candidate.slice(0, zone)
  // Algunos proxies añaden el puerto al extremo IPv4 (1.2.3.4:5678).
  const v4WithPort = candidate.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/)
  if (v4WithPort?.[1]) candidate = v4WithPort[1]
  const mapped = candidate.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i)
  if (mapped?.[1] && isIP(mapped[1]) === 4) return mapped[1]
  const family = isIP(candidate)
  if (family === 4) return candidate
  if (family === 6) return candidate.toLowerCase()
  return null
}

function ipv4ToBigInt(ip: string): bigint {
  return ip.split('.').reduce((acc, part) => (acc << 8n) + BigInt(Number(part)), 0n)
}

function expandIpv6(ip: string): string[] {
  const [leftRaw = '', rightRaw = ''] = ip.split('::')
  const left = leftRaw ? leftRaw.split(':') : []
  const right = rightRaw ? rightRaw.split(':') : []
  const missing = 8 - left.length - right.length
  const groups = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right]
  return groups.flatMap((group) => {
    if (group.includes('.')) {
      const parts = group.split('.').map(Number)
      const high = ((parts[0] ?? 0) << 8) | (parts[1] ?? 0)
      const low = ((parts[2] ?? 0) << 8) | (parts[3] ?? 0)
      return [high.toString(16), low.toString(16)]
    }
    return [group || '0']
  })
}

function ipv6ToBigInt(ip: string): bigint {
  return expandIpv6(ip).reduce(
    (acc, group) => (acc << 16n) + BigInt(Number.parseInt(group, 16) || 0),
    0n,
  )
}

function ipToBigInt(ip: string, family: 4 | 6): bigint {
  return family === 4 ? ipv4ToBigInt(ip) : ipv6ToBigInt(ip)
}

function cidrRule(raw: string): ProxyRule | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const slash = trimmed.indexOf('/')
  const addressRaw = slash === -1 ? trimmed : trimmed.slice(0, slash)
  const prefixRaw = slash === -1 ? null : trimmed.slice(slash + 1)
  const address = normalizeIp(addressRaw)
  if (!address) return null
  const family = isIP(address) as 4 | 6
  const bits = family === 4 ? 32 : 128
  let prefix = bits
  if (prefixRaw !== null) {
    if (!/^\d+$/.test(prefixRaw)) return null
    prefix = Number(prefixRaw)
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return null
  }
  const value = ipToBigInt(address, family)
  const mask = prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << BigInt(bits - prefix)
  return { family, prefix, network: value & mask }
}

function ruleFor(raw: string): ProxyRule[] {
  const token = raw.trim()
  if (!token) return []
  if (token.toLowerCase() === 'loopback') {
    return LOOPBACK_RULES.map((item) => cidrRule(item)).filter(
      (item): item is ProxyRule => item !== null,
    )
  }
  const rule = cidrRule(token)
  return rule ? [rule] : []
}

function rawProxyTokens(values: string[] | string | undefined): string[] {
  if (!values) return []
  const list = Array.isArray(values) ? values : [values]
  return list.flatMap((value) => value.split(','))
}

export function parseTrustedProxies(values: string[] | string | undefined): {
  rules: ProxyRule[]
  invalid: string[]
} {
  const rules: ProxyRule[] = []
  const invalid: string[] = []
  for (const raw of rawProxyTokens(values)) {
    const token = raw.trim()
    if (!token) continue
    const parsed = ruleFor(token)
    if (parsed.length === 0) invalid.push(token)
    else rules.push(...parsed)
  }
  return { rules, invalid }
}

export function isTrustedProxy(address: string | undefined, trustedProxies: string[]): boolean {
  const ip = normalizeIp(address)
  if (!ip) return false
  const family = isIP(ip) as 4 | 6
  const value = ipToBigInt(ip, family)
  const { rules } = parseTrustedProxies(trustedProxies)
  return rules.some((rule) => {
    if (rule.family !== family) return false
    const bits = family === 4 ? 32 : 128
    const mask =
      rule.prefix === 0 ? 0n : ((1n << BigInt(rule.prefix)) - 1n) << BigInt(bits - rule.prefix)
    return (value & mask) === rule.network
  })
}

/** Direcciones 100.64.0.0/10 y fd7a:115c:a1e0::/48 que usa Tailscale. */
export function isTailscaleIp(address: string | null | undefined): boolean {
  const ip = normalizeIp(address)
  if (!ip) return false
  if (isIP(ip) === 4) {
    const parts = ip.split('.').map(Number)
    return parts[0] === 100 && (parts[1] ?? 0) >= 64 && (parts[1] ?? 0) <= 127
  }
  const value = ipv6ToBigInt(ip)
  const prefix = 48n
  const mask = ((1n << prefix) - 1n) << (128n - prefix)
  const network = ipv6ToBigInt('fd7a:115c:a1e0::')
  return (value & mask) === network
}

function headerValues(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string[] {
  const value = headers[name.toLowerCase()]
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return [value]
  return []
}

function lastHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const values = headerValues(headers, name)
  const last = values.at(-1)?.trim() ?? ''
  return last
}

function lastCommaValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  const entries = headerValues(headers, name)
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean)
  return entries.at(-1) ?? ''
}

function headerHost(raw: string | undefined): string {
  const value = (raw ?? '').trim().toLowerCase()
  if (!value || !/^[a-z0-9.\-:[\]]+$/i.test(value)) return ''
  return value
}

export function resolveRemoteContext(input: RemoteResolveInput): RemoteContext {
  const peer = normalizeIp(input.peerAddress) ?? ''
  const trusted = peer ? isTrustedProxy(peer, input.trustedProxies) : false
  let ip = peer
  let ips: string[] = peer ? [peer] : []
  let protocol: 'http' | 'https' = input.encrypted ? 'https' : 'http'
  let host = headerHost(lastHeader(input.headers, 'host'))

  if (trusted) {
    const hops = headerValues(input.headers, 'x-forwarded-for')
      .flatMap((value) => value.split(','))
      .map((value) => normalizeIp(value))
      .filter((value): value is string => value !== null)
    const cf = normalizeIp(lastHeader(input.headers, 'cf-connecting-ip'))
    if (cf) {
      ip = cf
      ips = [cf, ...hops.filter((hop) => hop !== cf), peer]
    } else if (hops.length > 0) {
      let index = hops.length - 1
      while (index >= 0 && isTrustedProxy(hops[index], input.trustedProxies)) index -= 1
      ip = (index >= 0 ? hops[index] : undefined) ?? peer
      ips = [...hops, peer]
    }
    const forwardedProto = headerValues(input.headers, 'x-forwarded-proto')
      .flatMap((value) => value.split(','))
      .map((value) => value.trim().toLowerCase())
      .reverse()
      .find((value) => value === 'http' || value === 'https')
    if (forwardedProto === 'http' || forwardedProto === 'https') protocol = forwardedProto
    const forwardedHost = headerHost(lastCommaValue(input.headers, 'x-forwarded-host'))
    if (forwardedHost) host = forwardedHost
  }

  return { ip, ips: ips.filter(Boolean), protocol, host, trustedProxy: trusted }
}

export function normalizePublicUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password || url.search || url.hash) return null
    if (url.pathname !== '/' && url.pathname !== '') return null
    return url.origin
  } catch {
    return null
  }
}

export function normalizeOrigin(raw: string | null | undefined): string | null {
  return normalizePublicUrl(raw)
}

export function buildPublicUrl(publicUrl: string | null | undefined, path: string): string | null {
  const origin = normalizePublicUrl(publicUrl)
  if (!origin) return null
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`
}

export function isAllowedOrigin(
  origin: string,
  context: RemoteContext,
  config: RemoteSettings,
): boolean {
  const normalized = normalizeOrigin(origin)
  if (!normalized) return false
  const allowed = new Set(config.corsOrigins)
  const publicOrigin = normalizePublicUrl(config.publicUrl)
  if (publicOrigin) allowed.add(publicOrigin)
  if (allowed.has(normalized)) return true
  if (!context.host) return false
  return normalized === `${context.protocol}://${context.host}`
}

export function attachRemoteContext(request: FastifyRequest, context: RemoteContext): void {
  CONTEXT.set(request, context)
  Object.defineProperties(request, {
    ip: { get: () => context.ip, configurable: true },
    ips: { get: () => context.ips, configurable: true },
    protocol: { get: () => context.protocol, configurable: true },
    host: { get: () => context.host, configurable: true },
  })
}

export function getRemoteContext(request: FastifyRequest): RemoteContext | undefined {
  return CONTEXT.get(request)
}

export function resolveClientIp(
  request: FastifyRequest,
  settings: Pick<RemoteSettings, 'trustedProxies' | 'publicUrl'>,
): string {
  const context = getRemoteContext(request)
  if (context) return context.ip
  const raw = request.raw ?? request
  return resolveRemoteContext({
    peerAddress: raw.socket?.remoteAddress,
    headers: raw.headers as Record<string, string | string[] | undefined>,
    trustedProxies: settings.trustedProxies,
    publicUrl: settings.publicUrl,
  }).ip
}

export function cookieSecureForRequest(
  config: { cookieSecure: CookieSecureSetting },
  request: FastifyRequest,
): boolean {
  if (config.cookieSecure === true) return true
  if (config.cookieSecure === false) return false
  return request.protocol === 'https'
}
