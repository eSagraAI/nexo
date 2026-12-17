import {
  type CallParticipant,
  type CallSnapshot,
  type CallsConfigResponse,
  isIceServerUrl,
} from '@nexo/shared'

export type MediaResource = 'microphone' | 'camera' | 'screen'

export interface CallIceConfig {
  iceServers: RTCIceServer[]
  /** Solo las IPs/hosts extra que se anuncian como candidatos host alternativos. */
  extraHosts: string[]
}

/**
 * Construye la configuración ICE que se pasa a RTCPeerConnection: los servidores
 * de `/api/calls/config` más las URLs ICE incluidas en `NEXO_ICE_EXTRA_CANDIDATES`.
 * Las IPs de esa lista se separan para anunciarlas como candidatos host extra.
 */
export function buildCallIceConfig(
  config: Pick<CallsConfigResponse, 'iceServers' | 'extraIceCandidates'>,
): CallIceConfig {
  const iceServers: RTCIceServer[] = []
  const seenUrls = new Set<string>()
  for (const server of config.iceServers ?? []) {
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter(Boolean)
    if (urls.length === 0) continue
    const { username, credential } = server
    iceServers.push({
      urls,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    })
    for (const url of urls) seenUrls.add(url)
  }
  const extraHosts: string[] = []
  for (const raw of config.extraIceCandidates ?? []) {
    const value = raw.trim()
    if (!value) continue
    if (isIceServerUrl(value)) {
      if (seenUrls.has(value)) continue
      iceServers.push({ urls: [value] })
      seenUrls.add(value)
    } else {
      extraHosts.push(value)
    }
  }
  return { iceServers, extraHosts }
}

/** Crea la RTCPeerConnection con la configuración ICE ya resuelta. */
export function openPeerConnection(
  iceConfig: CallIceConfig,
  create: (configuration: RTCConfiguration) => RTCPeerConnection = (configuration) =>
    new RTCPeerConnection(configuration),
): RTCPeerConnection {
  return create({ iceServers: iceConfig.iceServers })
}

export function formatCallTimer(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`
}

export interface CallParticipantDiff {
  joined: CallParticipant[]
  leftIds: string[]
  nextIds: string[]
}

/** Compara la lista conocida con la nueva para detectar entradas y avisos. */
export function diffCallParticipants(
  previousIds: Iterable<string>,
  participants: CallParticipant[],
  selfId: string,
): CallParticipantDiff {
  const previous = new Set(previousIds)
  const currentIds = participants.map((participant) => participant.userId)
  const current = new Set(currentIds)
  return {
    joined: participants.filter(
      (participant) => participant.userId !== selfId && !previous.has(participant.userId),
    ),
    leftIds: [...previous].filter((id) => id !== selfId && !current.has(id)),
    nextIds: currentIds,
  }
}

/** Devuelve la llamada de otra conversación en la que ya está la persona. */
export function findOtherCallForUser(
  calls: CallSnapshot[],
  userId: string,
  targetChannelId: string,
): CallSnapshot | undefined {
  return calls.find(
    (call) =>
      call.channelId !== targetChannelId &&
      call.participants.some((participant) => participant.userId === userId),
  )
}

export function isCallFull(call: CallSnapshot | null | undefined, fallbackMax: number): boolean {
  if (!call) return false
  const limit = call.maxParticipants > 0 ? call.maxParticipants : fallbackMax
  return call.participants.length >= limit
}

/**
 * HTTP fuera de localhost no es contexto seguro: el navegador puede bloquear
 * cámara y micrófono. localhost, 127.0.0.1 y *.localhost sí se consideran seguros.
 */
export function isInsecureCallOrigin(location: { protocol: string; hostname: string }): boolean {
  if (location.protocol !== 'http:') return false
  const host = location.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost')) return false
  if (host === '127.0.0.1' || host === '::1' || host === '[::1]') return false
  return true
}

function errorName(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error) {
    return String((error as { name?: unknown }).name ?? '')
  }
  return ''
}

/** Explica en español por qué falló el acceso a micrófono, cámara o pantalla. */
export function describeMediaError(error: unknown, resource: MediaResource): string {
  const name = errorName(error)
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    if (resource === 'microphone') {
      return 'El navegador denegó el permiso para usar el micrófono. Puedes seguir escuchando la llamada y conceder el permiso para hablar.'
    }
    if (resource === 'camera') {
      return 'El navegador denegó el permiso para usar la cámara. Puedes seguir en la llamada sin vídeo.'
    }
    return 'El navegador denegó el permiso para compartir la pantalla.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    if (resource === 'microphone') {
      return 'No se encontró ningún micrófono conectado. Puedes seguir escuchando la llamada.'
    }
    if (resource === 'camera') {
      return 'No se encontró ninguna cámara conectada. Puedes seguir en la llamada sin vídeo.'
    }
    return 'No se encontró ninguna pantalla que se pueda compartir.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    if (resource === 'microphone') {
      return 'El micrófono está en uso por otra aplicación o el sistema no lo permite. Puedes seguir escuchando la llamada.'
    }
    if (resource === 'camera') {
      return 'La cámara está en uso por otra aplicación o el sistema no la permite. Puedes seguir en la llamada sin vídeo.'
    }
    return 'No se pudo iniciar la captura de pantalla. Inténtalo de nuevo.'
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return resource === 'camera'
      ? 'La cámara no admite la configuración solicitada. Prueba con otra cámara o sin vídeo.'
      : 'El dispositivo no admite la configuración solicitada.'
  }
  if (resource === 'microphone') {
    return 'No se pudo acceder al micrófono. Puedes seguir escuchando la llamada y reintentarlo.'
  }
  if (resource === 'camera') {
    return 'No se pudo acceder a la cámara. Puedes seguir en la llamada sin vídeo.'
  }
  return 'No se pudo compartir la pantalla. Inténtalo de nuevo.'
}
