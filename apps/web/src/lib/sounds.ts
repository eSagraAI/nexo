import type { NotificationKind } from '@nexo/shared'

export interface SoundTone {
  frequency: number
  startMs: number
  durationMs: number
  wave: OscillatorType
  gain: number
}

/** Patrones breves y propios de Nexo; cada tipo de aviso tiene su propio timbre. */
export const NOTIFICATION_SOUND_PATTERNS: Record<NotificationKind, SoundTone[]> = {
  mention: [
    { frequency: 659.25, startMs: 0, durationMs: 110, wave: 'triangle', gain: 0.09 },
    { frequency: 880, startMs: 105, durationMs: 170, wave: 'triangle', gain: 0.1 },
  ],
  thread: [
    { frequency: 523.25, startMs: 0, durationMs: 90, wave: 'sine', gain: 0.08 },
    { frequency: 523.25, startMs: 120, durationMs: 120, wave: 'sine', gain: 0.07 },
  ],
  keyword: [
    { frequency: 783.99, startMs: 0, durationMs: 75, wave: 'triangle', gain: 0.075 },
    { frequency: 987.77, startMs: 80, durationMs: 75, wave: 'triangle', gain: 0.075 },
    { frequency: 1174.66, startMs: 160, durationMs: 120, wave: 'triangle', gain: 0.07 },
  ],
  channel: [{ frequency: 440, startMs: 0, durationMs: 140, wave: 'sine', gain: 0.06 }],
  dm: [
    { frequency: 698.46, startMs: 0, durationMs: 110, wave: 'sine', gain: 0.085 },
    { frequency: 587.33, startMs: 105, durationMs: 150, wave: 'sine', gain: 0.08 },
  ],
}

type AudioContextLike = AudioContext

let sharedContext: AudioContextLike | null = null

function audioContextConstructor(): (new () => AudioContextLike) | null {
  if (typeof window === 'undefined') return null
  const scope = window as typeof window & {
    webkitAudioContext?: new () => AudioContextLike
  }
  return scope.AudioContext ?? scope.webkitAudioContext ?? null
}

function getContext(): AudioContextLike | null {
  if (sharedContext) return sharedContext
  const Ctor = audioContextConstructor()
  if (!Ctor) return null
  try {
    sharedContext = new Ctor()
    return sharedContext
  } catch {
    return null
  }
}

/**
 * Reproduce el sonido del tipo de aviso con Web Audio API, sin archivos ni librerías.
 * Si el navegador bloquea el audio o no existe, falla en silencio.
 */
export function playNotificationSound(
  kind: NotificationKind,
  options: { enabled?: boolean } = {},
): void {
  if (options.enabled === false) return
  const pattern = NOTIFICATION_SOUND_PATTERNS[kind]
  if (!pattern || pattern.length === 0) return
  const context = getContext()
  if (!context) return
  try {
    if (context.state === 'suspended') void context.resume().catch(() => undefined)
    const base = context.currentTime + 0.01
    for (const tone of pattern) {
      const oscillator = context.createOscillator()
      const envelope = context.createGain()
      oscillator.type = tone.wave
      oscillator.frequency.setValueAtTime(tone.frequency, base + tone.startMs / 1000)
      const start = base + tone.startMs / 1000
      const end = start + tone.durationMs / 1000
      envelope.gain.setValueAtTime(0.0001, start)
      envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, tone.gain), start + 0.015)
      envelope.gain.exponentialRampToValueAtTime(0.0001, end)
      oscillator.connect(envelope)
      envelope.connect(context.destination)
      oscillator.start(start)
      oscillator.stop(end + 0.02)
    }
  } catch {
    // Audio no disponible en este entorno.
  }
}
