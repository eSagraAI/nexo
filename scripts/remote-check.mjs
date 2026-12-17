#!/usr/bin/env node
// Comprueba la configuración de Nexo para funcionar detrás de Cloudflare Tunnel o Tailscale.
// No necesita servicios de pago ni modifica nada: solo lee variables, .env y el servidor local.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { isIP } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const envFile = path.join(repoRoot, '.env')
let envFileLoaded = false
let envFileError = ''
if (fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile)
    envFileLoaded = true
  } catch (error) {
    envFileError = error instanceof Error ? error.message : String(error)
  }
}

const env = process.env
const errors = []
const warnings = []
const infos = []
const okRows = []

function error(message) {
  errors.push(message)
}
function warn(message) {
  warnings.push(message)
}
function info(message) {
  infos.push(message)
}
function ok(message) {
  okRows.push(message)
}

function splitList(raw) {
  return (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

function normalizeIp(value) {
  if (!value) return null
  let candidate = value.trim()
  if (!candidate) return null
  if (candidate.startsWith('[') && candidate.endsWith(']')) candidate = candidate.slice(1, -1)
  const zone = candidate.indexOf('%')
  if (zone !== -1) candidate = candidate.slice(0, zone)
  const v4WithPort = candidate.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/)
  if (v4WithPort?.[1]) candidate = v4WithPort[1]
  const mapped = candidate.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i)
  if (mapped?.[1] && isIP(mapped[1]) === 4) return mapped[1]
  const family = isIP(candidate)
  if (family === 4) return candidate
  if (family === 6) return candidate.toLowerCase()
  return null
}

function validProxyToken(token) {
  if (token.toLowerCase() === 'loopback') return true
  const slash = token.indexOf('/')
  const addressRaw = slash === -1 ? token : token.slice(0, slash)
  const address = normalizeIp(addressRaw)
  if (!address) return false
  if (slash === -1) return true
  const prefixRaw = token.slice(slash + 1)
  if (!/^\d+$/.test(prefixRaw)) return false
  const bits = isIP(address) === 4 ? 32 : 128
  const prefix = Number(prefixRaw)
  return Number.isInteger(prefix) && prefix >= 0 && prefix <= bits
}

function parsePublicUrl(raw) {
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

function parseOrigin(raw) {
  return parsePublicUrl(raw)
}

function isIceServerUrl(value) {
  return /^(?:stun|stuns|turn|turns):[^\s,]+$/i.test(value.trim())
}

function checkBinary(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 3000 })
  if (result.error) return null
  if (result.status !== 0) return null
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  return output ?? 'instalado'
}

console.log('\nNexo — comprobación de acceso remoto')
console.log('────────────────────────────────────')
console.log(
  envFileLoaded
    ? `Configuración: ${envFile} (las variables de entorno tienen prioridad)`
    : 'Configuración: variables de entorno (no hay .env)',
)
if (envFileError) warn(`No se pudo leer .env: ${envFileError}`)

// 1. Servidor y HTTPS.
const host = (env.HOST ?? '127.0.0.1').trim()
const portRaw = (env.PORT ?? '4000').trim()
const parsedPort = Number(portRaw)
const portValid = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
const port = portValid ? parsedPort : 4000
if (!portValid) {
  warn(`PORT=«${portRaw}» no es válido; el servidor usará 4000 como valor por defecto.`)
}
const loopbackHosts = new Set(['127.0.0.1', '::1', 'localhost'])
if (loopbackHosts.has(host)) {
  ok(`Escucha en ${host}:${port} (solo local; ideal detrás de cloudflared o tailscale serve).`)
} else if (host === '0.0.0.0' || host === '::') {
  warn(
    `HOST=${host} escucha en todas las interfaces. El túnel debe apuntar a 127.0.0.1:${port}; no expongas el puerto directamente a internet.`,
  )
} else {
  info(`Escucha en ${host}:${port}. Asegúrate de que el túnel apunta a esa dirección.`)
}

// 2. Proxies de confianza.
const proxyTokens = splitList(env.NEXO_TRUSTED_PROXIES)
const invalidProxies = proxyTokens.filter((token) => !validProxyToken(token))
if (proxyTokens.length === 0) {
  error(
    'Falta NEXO_TRUSTED_PROXIES. Sin proxies de confianza se ignoran X-Forwarded-* y CF-Connecting-IP, y el limitador verá 127.0.0.1. Si cloudflared o tailscale serve corren en esta máquina, define NEXO_TRUSTED_PROXIES=127.0.0.1,::1.',
  )
} else if (invalidProxies.length > 0) {
  error(
    `NEXO_TRUSTED_PROXIES tiene entradas no válidas: ${invalidProxies.join(', ')}. Usa IPs o CIDR, por ejemplo 127.0.0.1,::1 o 10.0.0.0/8.`,
  )
} else {
  ok(`Proxies de confianza: ${proxyTokens.join(', ')}.`)
  if (host === '127.0.0.1' || host === '::1') {
    info('Las cabeceras reenviadas solo se aceptan si la conexión llega desde esas direcciones.')
  }
}

// 3. URL pública.
const publicRaw = (env.NEXO_PUBLIC_URL ?? '').trim()
const publicUrl = publicRaw ? parsePublicUrl(publicRaw) : null
if (!publicRaw) {
  warn(
    'NEXO_PUBLIC_URL no está definido (es opcional): los enlaces de invitación y permanentes usarán el origen del navegador. Con un dominio fijo conviene definirlo.',
  )
} else if (!publicUrl) {
  error(
    `NEXO_PUBLIC_URL no es una URL raíz http(s) válida: «${publicRaw}». Ejemplo: https://nexo.tudominio.com (sin ruta ni query).`,
  )
} else if (!publicUrl.startsWith('https://')) {
  error(
    `NEXO_PUBLIC_URL debe usar https:// para un túnel: «${publicUrl}». Tailscale Serve/Funnel y Cloudflare Tunnel dan HTTPS.`,
  )
} else {
  ok(`URL pública: ${publicUrl}`)
}

// 4. Cookies.
const cookieRaw = (env.COOKIE_SECURE ?? 'auto').trim().toLowerCase()
const cookieMode = ['auto', 'true', 'false', '1', '0', 'always', 'never'].includes(cookieRaw)
  ? cookieRaw
  : 'auto'
if (!['auto', 'true', 'false', '1', '0', 'always', 'never'].includes(cookieRaw)) {
  warn(`COOKIE_SECURE=«${cookieRaw}» no se reconoce; se usará auto.`)
}
if (cookieMode === 'auto') {
  ok(
    'COOKIE_SECURE=auto: la cookie de sesión será Secure cuando X-Forwarded-Proto sea https desde un proxy de confianza (o con TLS directo).',
  )
} else if (cookieMode === 'false' || cookieMode === 'never' || cookieMode === '0') {
  if (publicUrl?.startsWith('https://')) {
    warn(
      'COOKIE_SECURE=false con URL https: la cookie de sesión no llevará Secure. Usa auto (recomendado) o true.',
    )
  } else {
    info('COOKIE_SECURE=false: cookies sin Secure (solo tiene sentido con HTTP local).')
  }
} else {
  ok('COOKIE_SECURE=true: la cookie de sesión siempre llevará Secure; entra solo por HTTPS.')
}

// 5. CORS.
const corsTokens = splitList(env.NEXO_CORS_ORIGINS)
const invalidOrigins = corsTokens.filter((token) => !parseOrigin(token))
if (invalidOrigins.length > 0) {
  error(
    `NEXO_CORS_ORIGINS tiene orígenes no válidos: ${invalidOrigins.join(', ')}. Usa orígenes completos sin ruta, por ejemplo https://app.trycloudflare.com.`,
  )
}
const corsOrigins = corsTokens.map((token) => parseOrigin(token)).filter(Boolean)
if (invalidOrigins.length === 0) {
  if (corsOrigins.length === 0) {
    info(
      'CORS: sin orígenes extra. La web y la API del mismo túnel funcionan por mismo origen; añade NEXO_CORS_ORIGINS solo si abres la API desde otro origen.',
    )
  } else {
    ok(`CORS permitido para: ${corsOrigins.join(', ')}.`)
  }
  if (publicUrl) {
    info(`El mismo origen y ${publicUrl} siempre están permitidos sin añadirlos a CORS.`)
  }
}

// 6. Llamadas.
const iceTokens = splitList(env.NEXO_ICE_EXTRA_CANDIDATES)
const invalidIce = iceTokens.filter((token) => !normalizeIp(token) && !isIceServerUrl(token))
if (invalidIce.length > 0) {
  error(
    `NEXO_ICE_EXTRA_CANDIDATES tiene entradas no válidas: ${invalidIce.join(', ')}. Usa IPs o URLs ICE (stun:, turn:, turns:) separadas por comas, por ejemplo 100.101.102.103 o stun:stun.example.com:3478.`,
  )
} else if (iceTokens.length > 0) {
  ok(
    `Candidatos ICE extra: ${iceTokens.map((token) => normalizeIp(token) ?? token.trim()).join(', ')}.`,
  )
}

const turnRaw = (env.NEXO_TURN_URL ?? '').trim()
if (turnRaw) {
  const urls = splitList(turnRaw)
  const invalidTurn = urls.filter((url) => !/^turns?:\S+$/i.test(url))
  if (invalidTurn.length > 0) {
    error(
      `NEXO_TURN_URL contiene URLs no válidas: ${invalidTurn.join(', ')}. Deben empezar por turn: o turns:.`,
    )
  } else {
    ok(`coturn configurado: ${urls.join(', ')}.`)
    if (!env.NEXO_TURN_USERNAME || !env.NEXO_TURN_CREDENTIAL) {
      warn(
        'NEXO_TURN_URL está definido sin NEXO_TURN_USERNAME o NEXO_TURN_CREDENTIAL; configura credenciales de coturn.',
      )
    }
  }
} else if (!iceTokens.some((token) => /^turns?:/i.test(token.trim())) && invalidIce.length === 0) {
  warn(
    'Llamadas entre redes distintas: Cloudflare Tunnel solo transporta la web y la señalización, no el vídeo ni el audio WebRTC. Para llamadas usa Tailscale (IP 100.x) o coturn (NEXO_TURN_URL). Ver docs/REMOTE.md.',
  )
}

// 7. Servidor local en marcha.
const probeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
const urlHost = probeHost.includes(':') && !probeHost.startsWith('[') ? `[${probeHost}]` : probeHost
const localBase = `http://${urlHost}:${port}`
try {
  const response = await fetch(`${localBase}/api/config`, { signal: AbortSignal.timeout(1500) })
  if (!response.ok) {
    warn(`El servidor en ${localBase} respondió ${response.status} en /api/config.`)
  } else {
    const body = await response.json()
    const runningPublicUrl = typeof body.publicUrl === 'string' ? body.publicUrl : null
    if ((publicUrl ?? null) !== runningPublicUrl) {
      error(
        `El servidor en marcha usa NEXO_PUBLIC_URL=${runningPublicUrl ?? 'null'}, pero la configuración actual es ${publicUrl ?? 'null'}. Reinícialo con «pnpm start» para aplicar los cambios.`,
      )
    } else {
      ok(`Servidor local respondiendo en ${localBase} y con la configuración al día.`)
    }
  }
} catch {
  info(
    `No hay servidor respondiendo en ${localBase}. Arranca «pnpm start» cuando quieras probar el túnel.`,
  )
}

// 8. Herramientas opcionales instaladas.
const cloudflared = checkBinary('cloudflared', ['--version'])
const tailscale = checkBinary('tailscale', ['version'])
const tools = []
if (cloudflared) tools.push(`cloudflared: ${cloudflared}`)
if (tailscale) tools.push(`tailscale: ${tailscale.split('\n')[0]}`)
if (tools.length > 0) info(`Herramientas detectadas: ${tools.join(' · ')}.`)
else
  info(
    'No se detectaron cloudflared ni tailscale en PATH (son opcionales; instala el que vayas a usar).',
  )

console.log('')
for (const row of okRows) console.log(`✔ ${row}`)
for (const row of infos) console.log(`ℹ ${row}`)
for (const row of warnings) console.log(`⚠ ${row}`)
for (const row of errors) console.log(`✘ ${row}`)

console.log('')
if (errors.length === 0) {
  const suffix =
    warnings.length > 0 ? ` con ${warnings.length} aviso${warnings.length === 1 ? '' : 's'}` : ''
  console.log(`Resultado: LISTO para ir detrás de un túnel${suffix}.`)
} else {
  console.log(
    `Resultado: NO LISTO todavía (${errors.length} error${errors.length === 1 ? '' : 'es'}, ${warnings.length} aviso${warnings.length === 1 ? '' : 's'}).`,
  )
}
console.log('')
console.log('Siguientes pasos:')
console.log('  1. Aplica los cambios y arranca: pnpm build && pnpm start')
console.log(`  2. Cloudflare (pruebas): cloudflared tunnel --url http://127.0.0.1:${port}`)
console.log(`     Tailscale (solo tu tailnet): tailscale serve --bg ${port}`)
console.log(`     Tailscale (internet): tailscale funnel --bg ${port}`)
console.log('  3. Comprueba con: curl https://TU_URL/api/config y abre la app en el navegador.')
console.log('  4. Guía completa, variables por caso y llamadas: docs/REMOTE.md')
console.log('')
console.log('Para uso local en tu ordenador no hace falta configurar nada de esto.')
console.log('')
process.exit(errors.length > 0 ? 1 : 0)
