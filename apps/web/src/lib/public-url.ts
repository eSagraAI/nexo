let configuredOrigin: string | null = null

/** Acepta solo un origen http(s) sin ruta, credenciales ni query. */
export function normalizePublicOrigin(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password || url.search || url.hash) return null
    if (url.pathname !== '/' && url.pathname !== '') return null
    return url.origin
  } catch {
    return null
  }
}

/** Fija el origen público que devuelve el servidor (NEXO_PUBLIC_URL). */
export function setPublicOrigin(value: string | null | undefined): void {
  configuredOrigin = normalizePublicOrigin(value)
}

/** Origen configurado o, si no hay, el del navegador. */
export function getPublicOrigin(): string {
  if (configuredOrigin) return configuredOrigin
  return typeof window !== 'undefined' ? window.location.origin : 'http://nexo.local'
}

export function publicUrl(path: string): string {
  const origin = getPublicOrigin().replace(/\/$/, '')
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`
}

export function inviteUrl(code: string): string {
  return publicUrl(`/invite/${encodeURIComponent(code)}`)
}
