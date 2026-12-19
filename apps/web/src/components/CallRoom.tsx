import {
  type CallParticipant,
  type CallSignal,
  type CallSnapshot,
  type ClientRealtimeEvent,
  extraIceCandidatesForHost,
  type User,
} from '@nexo/shared'
import {
  AlertCircle,
  LoaderCircle,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Video,
  Volume2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import {
  buildCallIceConfig,
  type CallIceConfig,
  describeMediaError,
  diffCallParticipants,
  formatCallTimer,
  isInsecureCallOrigin,
  openPeerConnection,
} from '../lib/calls'
import { trapTabKey } from '../lib/focus'
import { cn } from '../lib/format'
import { subscribeRealtime } from '../lib/realtime-bus'
import { Avatar } from './Avatar'
import '../styles/calls.css'

interface CallRoomProps {
  channelId: string
  channelName: string
  channelKind: 'public' | 'private' | 'dm'
  me: User
  sendRealtime: (event: ClientRealtimeEvent) => void
  minimized: boolean
  onMinimize: () => void
  onRestore: () => void
  onClose: () => void
  /** Origen actual; en la app es window.location. Se inyecta en pruebas de render. */
  location?: { protocol: string; hostname: string }
}

type CallStatus = 'joining' | 'joined' | 'ended' | 'error'

interface RemoteStreams {
  audio?: MediaStream
  camera?: MediaStream
  screen?: MediaStream
}

interface PeerState {
  pc: RTCPeerConnection
  iceQueue: RTCIceCandidateInit[]
  remoteReady: boolean
}

interface MeterNode {
  source: MediaStreamAudioSourceNode
  analyser: AnalyserNode
  gain: GainNode
  data: Uint8Array<ArrayBuffer>
}

interface EngineControls {
  toggleMute: () => void
  toggleCamera: () => Promise<void>
  toggleScreen: () => Promise<void>
  retryMic: () => Promise<void>
  hangup: () => void
  resumeAudio: () => void
}

interface CallVideoProps {
  stream: MediaStream | null | undefined
  muted?: boolean
  className?: string
  onBlocked?: () => void
}

function CallVideo({ stream, muted = false, className, onBlocked }: CallVideoProps) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (element.srcObject !== (stream ?? null)) element.srcObject = stream ?? null
    if (stream) {
      const play = element.play()
      if (play) {
        void play.catch((error: unknown) => {
          const name = (error as { name?: string } | null)?.name
          if (name === 'NotAllowedError') onBlocked?.()
        })
      }
    }
  }, [stream, onBlocked])
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} />
}

function CallAudio({ stream, onBlocked }: { stream: MediaStream; onBlocked: () => void }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (element.srcObject !== stream) element.srcObject = stream
    const play = element.play()
    if (play) {
      void play.catch((error: unknown) => {
        const name = (error as { name?: string } | null)?.name
        if (name === 'NotAllowedError') onBlocked()
      })
    }
  }, [stream, onBlocked])
  // biome-ignore lint/a11y/useMediaCaption: audio en directo de la llamada; no hay pista de subtítulos.
  return <audio ref={ref} className="call-remote-audio" autoPlay playsInline />
}

function statusIconsClass(active: boolean): string {
  return cn('call-tile-flag', active && 'is-on')
}

function participantFlagsLabel(participant: CallParticipant, isSelf: boolean, speaking: boolean) {
  const flags: string[] = []
  if (participant.muted) flags.push('micrófono silenciado')
  else flags.push('micrófono activo')
  if (participant.cameraOn) flags.push('cámara activada')
  if (participant.screenSharing) flags.push('compartiendo pantalla')
  if (speaking) flags.push('hablando')
  return `${participant.name}${isSelf ? ' (tú)' : ''}: ${flags.join(', ')}`
}

export default function CallRoom({
  channelId,
  channelName,
  channelKind,
  me,
  sendRealtime,
  minimized,
  onMinimize,
  onRestore,
  onClose,
  location,
}: CallRoomProps) {
  const [status, setStatus] = useState<CallStatus>('joining')
  const [snapshot, setSnapshot] = useState<CallSnapshot | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [endMessage, setEndMessage] = useState('La llamada ha terminado.')
  const [muted, setMuted] = useState(false)
  const [micAvailable, setMicAvailable] = useState(false)
  const [micNotice, setMicNotice] = useState<string | null>(null)
  const [cameraOn, setCameraOn] = useState(false)
  const [screenSharing, setScreenSharing] = useState(false)
  const [mediaAlert, setMediaAlert] = useState<string | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, RemoteStreams>>({})
  const [localPreview, setLocalPreview] = useState<{
    camera: MediaStream | null
    screen: MediaStream | null
  }>({ camera: null, screen: null })
  const [speakingIds, setSpeakingIds] = useState<Set<string>>(() => new Set())
  const [joinedNotice, setJoinedNotice] = useState('')
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [clockNow, setClockNow] = useState(() => Date.now())

  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const engineRef = useRef<EngineControls | null>(null)
  const sendRealtimeRef = useRef(sendRealtime)
  const onCloseRef = useRef(onClose)
  sendRealtimeRef.current = sendRealtime
  onCloseRef.current = onClose

  const handleAutoplayBlocked = useCallback(() => setAudioBlocked(true), [])

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    panelRef.current?.focus()
    return () => {
      previousFocusRef.current?.focus?.()
    }
  }, [])

  useEffect(() => {
    let disposed = false
    let attemptedJoin = true
    let joined = false
    let leftExplicitly = false
    let iceConfig: CallIceConfig = { iceServers: [], extraHosts: [] }
    let micStream: MediaStream | null = null
    let camStream: MediaStream | null = null
    let screenStream: MediaStream | null = null
    let micTrack: MediaStreamTrack | null = null
    let camTrack: MediaStreamTrack | null = null
    let screenTrack: MediaStreamTrack | null = null
    let mutedNow = false
    let cameraOnNow = false
    let screenSharingNow = false
    let audioCtx: AudioContext | null = null
    let meterTimer: number | undefined
    let clockTimer: number | undefined
    let joinRetryTimer: number | undefined
    let joinTimeoutTimer: number | undefined
    let lastSpeakingKey = ''

    const clearJoinTimers = () => {
      if (joinRetryTimer) window.clearTimeout(joinRetryTimer)
      if (joinTimeoutTimer) window.clearTimeout(joinTimeoutTimer)
      joinRetryTimer = undefined
      joinTimeoutTimer = undefined
    }

    const peers = new Map<string, PeerState>()
    const pendingCandidates = new Map<string, RTCIceCandidateInit[]>()
    const meters = new Map<string, MeterNode>()
    const loudUntil = new Map<string, number>()
    let knownIds = new Set<string>()

    const send = (event: ClientRealtimeEvent) => sendRealtimeRef.current(event)

    const sendSignal = (to: string, signal: CallSignal) => {
      send({ type: 'call.signal', channelId, to, signal })
    }

    const setRemoteStream = (
      peerId: string,
      slot: keyof RemoteStreams,
      stream: MediaStream | null,
    ) => {
      if (disposed) return
      setRemoteStreams((previous) => {
        const current = previous[peerId] ?? {}
        if (!stream && !(slot in current)) return previous
        const nextPeer: RemoteStreams = { ...current }
        if (stream) nextPeer[slot] = stream
        else delete nextPeer[slot]
        const next = { ...previous }
        if (Object.keys(nextPeer).length === 0) delete next[peerId]
        else next[peerId] = nextPeer
        return next
      })
    }

    const removeMeter = (id: string) => {
      const meter = meters.get(id)
      if (!meter) return
      try {
        meter.source.disconnect()
        meter.analyser.disconnect()
        meter.gain.disconnect()
      } catch {
        // Los nodos ya estaban desconectados.
      }
      meters.delete(id)
      loudUntil.delete(id)
    }

    const ensureAudio = (): AudioContext | null => {
      try {
        if (!audioCtx) audioCtx = new AudioContext()
        if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => undefined)
        return audioCtx
      } catch {
        return null
      }
    }

    const registerMeter = (id: string, stream: MediaStream) => {
      removeMeter(id)
      try {
        const context = ensureAudio()
        if (!context) return
        const source = context.createMediaStreamSource(stream)
        const analyser = context.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.5
        const gain = context.createGain()
        gain.gain.value = 0
        source.connect(analyser)
        analyser.connect(gain)
        gain.connect(context.destination)
        meters.set(id, {
          source,
          analyser,
          gain,
          data: new Uint8Array(new ArrayBuffer(analyser.fftSize)),
        })
      } catch {
        // La medición de volumen es opcional.
      }
    }

    const playAudioElements = () => {
      const root = rootRef.current
      if (!root) return
      for (const element of root.querySelectorAll<HTMLAudioElement>('audio.call-remote-audio')) {
        const play = element.play()
        if (play) {
          void play.catch((error: unknown) => {
            if ((error as { name?: string } | null)?.name === 'NotAllowedError') {
              setAudioBlocked(true)
            }
          })
        }
      }
    }

    const playJoinTone = () => {
      try {
        const context = ensureAudio()
        if (!context) return
        const start = context.currentTime + 0.03
        const tones = [
          { frequency: 660, at: 0, duration: 0.12 },
          { frequency: 880, at: 0.14, duration: 0.16 },
        ]
        for (const tone of tones) {
          const oscillator = context.createOscillator()
          const gain = context.createGain()
          oscillator.type = 'sine'
          oscillator.frequency.value = tone.frequency
          gain.gain.setValueAtTime(0.0001, start + tone.at)
          gain.gain.exponentialRampToValueAtTime(0.075, start + tone.at + 0.02)
          gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.at + tone.duration)
          oscillator.connect(gain)
          gain.connect(context.destination)
          oscillator.start(start + tone.at)
          oscillator.stop(start + tone.at + tone.duration + 0.03)
        }
      } catch {
        // Sin audio disponible para el tono.
      }
    }

    const setLocalTracksOnPeer = (pc: RTCPeerConnection) => {
      const transceivers = pc.getTransceivers()
      if (transceivers.length < 3) return
      void transceivers[0]?.sender.replaceTrack(micTrack).catch(() => undefined)
      void transceivers[1]?.sender.replaceTrack(camTrack).catch(() => undefined)
      void transceivers[2]?.sender.replaceTrack(screenTrack).catch(() => undefined)
    }

    const syncLocalTracks = () => {
      for (const peer of peers.values()) setLocalTracksOnPeer(peer.pc)
    }

    const closePeer = (remoteId: string, updateState = true) => {
      const peer = peers.get(remoteId)
      if (!peer) return
      peers.delete(remoteId)
      peer.pc.onicecandidate = null
      peer.pc.ontrack = null
      peer.pc.onconnectionstatechange = null
      try {
        peer.pc.close()
      } catch {
        // La conexión ya estaba cerrada.
      }
      pendingCandidates.delete(remoteId)
      removeMeter(remoteId)
      if (updateState && !disposed) {
        setRemoteStreams((previous) => {
          if (!(remoteId in previous)) return previous
          const next = { ...previous }
          delete next[remoteId]
          return next
        })
      }
    }

    const flushCandidates = async (peer: PeerState) => {
      if (!peer.remoteReady) return
      while (peer.iceQueue.length > 0) {
        const candidate = peer.iceQueue.shift()
        if (!candidate) continue
        try {
          await peer.pc.addIceCandidate(candidate)
        } catch {
          // Un candidato caducado no debe cortar la negociación.
        }
      }
    }

    const handleRemoteTrack = (remoteId: string, pc: RTCPeerConnection, event: RTCTrackEvent) => {
      if (disposed) return
      const index = pc.getTransceivers().indexOf(event.transceiver)
      const slot: keyof RemoteStreams | null =
        index === 0 ? 'audio' : index === 1 ? 'camera' : index === 2 ? 'screen' : null
      if (!slot) return
      const track = event.track
      const stream = new MediaStream([track])
      setRemoteStream(remoteId, slot, stream)
      if (slot === 'audio') {
        registerMeter(remoteId, stream)
        track.addEventListener('unmute', playAudioElements)
      }
      track.addEventListener('ended', () => {
        setRemoteStream(remoteId, slot, null)
        if (slot === 'audio') removeMeter(remoteId)
      })
    }

    const newPeerConnection = (remoteId: string): PeerState => {
      const pc = openPeerConnection(iceConfig)
      const peer: PeerState = { pc, iceQueue: [], remoteReady: false }
      const queued = pendingCandidates.get(remoteId)
      if (queued) {
        peer.iceQueue.push(...queued)
        pendingCandidates.delete(remoteId)
      }
      pc.onicecandidate = (event) => {
        const candidate = event.candidate
        if (!candidate?.candidate) return
        const base = {
          sdpMid: candidate.sdpMid ?? null,
          sdpMLineIndex: candidate.sdpMLineIndex ?? null,
          usernameFragment: candidate.usernameFragment ?? null,
        }
        sendSignal(remoteId, {
          kind: 'candidate',
          candidate: { candidate: candidate.candidate, ...base },
        })
        // Anuncia también las IPs extra configuradas (por ejemplo Tailscale 100.x)
        // conservando el puerto del candidato host original.
        for (const extra of extraIceCandidatesForHost(candidate.candidate, iceConfig.extraHosts)) {
          sendSignal(remoteId, {
            kind: 'candidate',
            candidate: { candidate: extra, ...base },
          })
        }
      }
      pc.ontrack = (event) => handleRemoteTrack(remoteId, pc, event)
      pc.onconnectionstatechange = () => {
        if (disposed) return
        if (pc.connectionState === 'failed') {
          try {
            pc.restartIce()
          } catch {
            // El navegador no permite reiniciar ICE.
          }
        }
      }
      peers.set(remoteId, peer)
      return peer
    }

    const ensureInitiatorPeer = (remoteId: string) => {
      if (disposed || !joined || remoteId === me.id || peers.has(remoteId)) return
      const peer = newPeerConnection(remoteId)
      const pc = peer.pc
      pc.addTransceiver('audio', { direction: 'sendrecv' })
      pc.addTransceiver('video', { direction: 'sendrecv' })
      pc.addTransceiver('video', { direction: 'sendrecv' })
      setLocalTracksOnPeer(pc)
      void (async () => {
        try {
          const offer = await pc.createOffer()
          if (disposed || peers.get(remoteId) !== peer) return
          await pc.setLocalDescription(offer)
          if (disposed || peers.get(remoteId) !== peer) return
          const sdp = pc.localDescription?.sdp ?? offer.sdp
          if (sdp) sendSignal(remoteId, { kind: 'offer', sdp })
        } catch {
          if (peers.get(remoteId) === peer) closePeer(remoteId)
        }
      })()
    }

    const handleOffer = async (remoteId: string, sdp: string) => {
      closePeer(remoteId)
      const peer = newPeerConnection(remoteId)
      const pc = peer.pc
      try {
        await pc.setRemoteDescription({ type: 'offer', sdp })
        if (disposed || peers.get(remoteId) !== peer) return
        peer.remoteReady = true
        for (const transceiver of pc.getTransceivers().slice(0, 3)) {
          transceiver.direction = 'sendrecv'
        }
        setLocalTracksOnPeer(pc)
        const answer = await pc.createAnswer()
        if (disposed || peers.get(remoteId) !== peer) return
        await pc.setLocalDescription(answer)
        if (disposed || peers.get(remoteId) !== peer) return
        const answerSdp = pc.localDescription?.sdp ?? answer.sdp
        if (answerSdp) sendSignal(remoteId, { kind: 'answer', sdp: answerSdp })
        await flushCandidates(peer)
      } catch {
        if (peers.get(remoteId) === peer) closePeer(remoteId)
      }
    }

    const handleAnswer = async (remoteId: string, sdp: string) => {
      const peer = peers.get(remoteId)
      if (!peer || disposed) return
      try {
        if (peer.pc.signalingState !== 'have-local-offer') return
        await peer.pc.setRemoteDescription({ type: 'answer', sdp })
        if (disposed || peers.get(remoteId) !== peer) return
        peer.remoteReady = true
        await flushCandidates(peer)
      } catch {
        // Si la respuesta no encaja, el iniciador volverá a intentarlo al cambiar el estado.
      }
    }

    const handleCandidate = async (remoteId: string, candidate: RTCIceCandidateInit) => {
      const peer = peers.get(remoteId)
      if (!peer) {
        const queue = pendingCandidates.get(remoteId) ?? []
        queue.push(candidate)
        pendingCandidates.set(remoteId, queue)
        return
      }
      if (!peer.remoteReady) {
        peer.iceQueue.push(candidate)
        return
      }
      try {
        await peer.pc.addIceCandidate(candidate)
      } catch {
        // Candidato tardío o duplicado.
      }
    }

    const releaseLocalMedia = (updateState: boolean) => {
      if (micTrack) {
        micTrack.onended = null
        micTrack.stop()
      }
      if (camTrack) {
        camTrack.onended = null
        camTrack.stop()
      }
      if (screenTrack) {
        screenTrack.onended = null
        screenTrack.stop()
      }
      micStream?.getTracks().forEach((track) => {
        track.stop()
      })
      camStream?.getTracks().forEach((track) => {
        track.stop()
      })
      screenStream?.getTracks().forEach((track) => {
        track.stop()
      })
      micTrack = null
      camTrack = null
      screenTrack = null
      micStream = null
      camStream = null
      screenStream = null
      cameraOnNow = false
      screenSharingNow = false
      removeMeter(me.id)
      if (updateState && !disposed) {
        setCameraOn(false)
        setScreenSharing(false)
        setLocalPreview({ camera: null, screen: null })
        setMicAvailable(false)
      }
    }

    const endByPeer = (message: string) => {
      if (leftExplicitly) return
      joined = false
      attemptedJoin = false
      leftExplicitly = true
      clearJoinTimers()
      for (const remoteId of [...peers.keys()]) closePeer(remoteId)
      releaseLocalMedia(true)
      if (!disposed) {
        setSnapshot(null)
        setEndMessage(message)
        setStatus('ended')
        setJoinedNotice('')
        setRemoteStreams({})
        setAudioBlocked(false)
      }
    }

    const stopCamera = (announce: boolean) => {
      if (!cameraOnNow && !camTrack) return
      cameraOnNow = false
      if (camTrack) {
        camTrack.onended = null
        camTrack.stop()
      }
      camTrack = null
      camStream = null
      if (!disposed) {
        setCameraOn(false)
        setLocalPreview((previous) => ({ ...previous, camera: null }))
      }
      syncLocalTracks()
      if (announce && joined) send({ type: 'call.update', channelId, cameraOn: false })
    }

    const stopScreen = (announce: boolean) => {
      if (!screenSharingNow && !screenTrack) return
      screenSharingNow = false
      if (screenTrack) {
        screenTrack.onended = null
        screenTrack.stop()
      }
      screenTrack = null
      screenStream = null
      if (!disposed) {
        setScreenSharing(false)
        setLocalPreview((previous) => ({ ...previous, screen: null }))
      }
      syncLocalTracks()
      if (announce && joined) send({ type: 'call.update', channelId, screenSharing: false })
    }

    const startMic = async () => {
      if (disposed || !navigator.mediaDevices?.getUserMedia) {
        if (!disposed) {
          setMicAvailable(false)
          setMicNotice(
            'Este navegador no permite usar el micrófono en este contexto. Puedes seguir escuchando la llamada.',
          )
        }
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
        if (disposed) {
          stream.getTracks().forEach((track) => {
            track.stop()
          })
          return
        }
        const track = stream.getAudioTracks()[0]
        if (!track) {
          stream.getTracks().forEach((item) => {
            item.stop()
          })
          throw new Error('Sin pista de audio')
        }
        micStream = stream
        micTrack = track
        track.enabled = !mutedNow
        track.onended = () => {
          if (disposed) return
          micTrack = null
          micStream = null
          removeMeter(me.id)
          setMicAvailable(false)
          setMicNotice('Se perdió el acceso al micrófono. Puedes seguir escuchando la llamada.')
          syncLocalTracks()
        }
        registerMeter(me.id, stream)
        setMicAvailable(true)
        setMicNotice(null)
        syncLocalTracks()
      } catch (error) {
        if (disposed) return
        setMicAvailable(false)
        setMicNotice(describeMediaError(error, 'microphone'))
      }
    }

    const toggleCamera = async () => {
      if (cameraOnNow) {
        stopCamera(true)
        return
      }
      if (disposed) return
      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaAlert(
          'No se puede usar la cámara en este navegador o contexto. Puedes seguir sin vídeo.',
        )
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (disposed || !joined) {
          stream.getTracks().forEach((track) => {
            track.stop()
          })
          return
        }
        const track = stream.getVideoTracks()[0]
        if (!track) {
          stream.getTracks().forEach((item) => {
            item.stop()
          })
          throw new Error('Sin pista de vídeo')
        }
        camStream = stream
        camTrack = track
        cameraOnNow = true
        track.onended = () => {
          if (cameraOnNow) stopCamera(true)
        }
        setCameraOn(true)
        setLocalPreview((previous) => ({ ...previous, camera: stream }))
        setMediaAlert(null)
        syncLocalTracks()
        send({ type: 'call.update', channelId, cameraOn: true })
      } catch (error) {
        if (!disposed) setMediaAlert(describeMediaError(error, 'camera'))
      }
    }

    const toggleScreen = async () => {
      if (screenSharingNow) {
        stopScreen(true)
        return
      }
      if (disposed) return
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setMediaAlert(
          'Compartir pantalla no está disponible en este navegador o contexto (necesita HTTPS o localhost).',
        )
        return
      }
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        if (disposed || !joined) {
          stream.getTracks().forEach((track) => {
            track.stop()
          })
          return
        }
        const track = stream.getVideoTracks()[0]
        if (!track) {
          stream.getTracks().forEach((item) => {
            item.stop()
          })
          throw new Error('Sin pista de pantalla')
        }
        screenStream = stream
        screenTrack = track
        screenSharingNow = true
        track.onended = () => {
          if (screenSharingNow) stopScreen(true)
        }
        setScreenSharing(true)
        setLocalPreview((previous) => ({ ...previous, screen: stream }))
        setMediaAlert(null)
        syncLocalTracks()
        send({ type: 'call.update', channelId, screenSharing: true })
      } catch (error) {
        if (!disposed) setMediaAlert(describeMediaError(error, 'screen'))
      }
    }

    const toggleMute = () => {
      if (!micTrack) return
      mutedNow = !mutedNow
      micTrack.enabled = !mutedNow
      if (mutedNow) loudUntil.delete(me.id)
      setMuted(mutedNow)
      send({ type: 'call.update', channelId, muted: mutedNow })
    }

    const hangup = () => {
      if (leftExplicitly) return
      leftExplicitly = true
      if (joined || attemptedJoin) send({ type: 'call.leave', channelId })
      joined = false
      attemptedJoin = false
      onCloseRef.current()
    }

    const resumeAudio = () => {
      ensureAudio()
      playAudioElements()
      setAudioBlocked(false)
    }

    const unsubscribe = subscribeRealtime((event) => {
      if (disposed) return
      if (event.type === 'call.joined' && event.call.channelId === channelId) {
        if (joined) return
        joined = true
        attemptedJoin = true
        clearJoinTimers()
        knownIds = new Set(event.call.participants.map((participant) => participant.userId))
        setSnapshot(event.call)
        setStatus('joined')
        setClockNow(Date.now())
        if (!clockTimer) {
          clockTimer = window.setInterval(() => {
            if (!disposed) setClockNow(Date.now())
          }, 500)
        }
        for (const participant of event.call.participants) {
          if (participant.userId !== me.id) ensureInitiatorPeer(participant.userId)
        }
        return
      }
      if (event.type === 'call.state' && event.channelId === channelId) {
        if (!joined) return
        if (!event.call) {
          endByPeer('La llamada ha terminado.')
          return
        }
        if (!event.call.participants.some((participant) => participant.userId === me.id)) {
          endByPeer('Tu sesión salió de la llamada.')
          return
        }
        const diff = diffCallParticipants(knownIds, event.call.participants, me.id)
        knownIds = new Set(diff.nextIds)
        setSnapshot(event.call)
        for (const remoteId of [...peers.keys()]) {
          if (!diff.nextIds.includes(remoteId)) closePeer(remoteId)
        }
        if (diff.joined.length > 0) {
          const names = diff.joined.map((participant) => participant.name)
          setJoinedNotice(
            names.length === 1
              ? `${names[0]} entró a la llamada.`
              : `${names.join(', ')} entraron a la llamada.`,
          )
          playJoinTone()
        } else if (diff.leftIds.length > 0) {
          setJoinedNotice('')
        }
        return
      }
      if (event.type === 'call.signal' && event.channelId === channelId) {
        if (!joined || event.from === me.id) return
        if (event.signal.kind === 'offer') {
          void handleOffer(event.from, event.signal.sdp)
        } else if (event.signal.kind === 'answer') {
          void handleAnswer(event.from, event.signal.sdp)
        } else {
          const raw = event.signal.candidate
          const candidate: RTCIceCandidateInit = { candidate: raw.candidate }
          if (raw.sdpMid != null) candidate.sdpMid = raw.sdpMid
          if (raw.sdpMLineIndex != null) candidate.sdpMLineIndex = raw.sdpMLineIndex
          if (raw.usernameFragment != null) candidate.usernameFragment = raw.usernameFragment
          void handleCandidate(event.from, candidate)
        }
        return
      }
      if (event.type === 'call.error' && event.channelId === channelId) {
        if (joined && event.code === 'bad_signal') return
        attemptedJoin = false
        clearJoinTimers()
        setErrorMessage(event.message)
        setStatus('error')
      }
    })

    engineRef.current = {
      toggleMute,
      toggleCamera,
      toggleScreen,
      retryMic: startMic,
      hangup,
      resumeAudio,
    }

    // El tono y los medidores necesitan un reloj ligero; se apaga al cerrar la llamada.
    meterTimer = window.setInterval(() => {
      if (disposed) return
      const now = performance.now()
      for (const [id, meter] of meters) {
        meter.analyser.getByteTimeDomainData(meter.data)
        let sum = 0
        for (let index = 0; index < meter.data.length; index += 1) {
          const value = ((meter.data[index] ?? 128) - 128) / 128
          sum += value * value
        }
        const rms = Math.sqrt(sum / meter.data.length)
        if (rms > 0.03) loudUntil.set(id, now + 650)
      }
      const next = new Set<string>()
      for (const [id, until] of loudUntil) {
        if (now < until) next.add(id)
        else loudUntil.delete(id)
      }
      if (mutedNow || !micTrack) next.delete(me.id)
      const key = [...next].sort().join(',')
      if (key !== lastSpeakingKey) {
        lastSpeakingKey = key
        setSpeakingIds(next)
      }
    }, 110)

    const loadConfig = async () => {
      try {
        const config = await api.callConfig()
        iceConfig = buildCallIceConfig(config)
      } catch {
        iceConfig = { iceServers: [], extraHosts: [] }
      }
    }

    void loadConfig().then(() => {
      if (disposed || !attemptedJoin) return
      send({ type: 'call.join', channelId })
      joinRetryTimer = window.setTimeout(() => {
        if (!disposed && !joined && attemptedJoin) send({ type: 'call.join', channelId })
      }, 3000)
      joinTimeoutTimer = window.setTimeout(() => {
        if (disposed || joined || !attemptedJoin) return
        attemptedJoin = false
        setErrorMessage(
          'No se pudo conectar con la llamada. Comprueba la conexión e inténtalo de nuevo.',
        )
        setStatus('error')
      }, 12000)
    })
    void startMic()
    setClockNow(Date.now())

    return () => {
      disposed = true
      unsubscribe()
      if (attemptedJoin && !leftExplicitly) {
        sendRealtimeRef.current({ type: 'call.leave', channelId })
      }
      clearJoinTimers()
      if (meterTimer) window.clearInterval(meterTimer)
      if (clockTimer) window.clearInterval(clockTimer)
      for (const remoteId of [...peers.keys()]) closePeer(remoteId, false)
      releaseLocalMedia(false)
      for (const id of [...meters.keys()]) removeMeter(id)
      try {
        void audioCtx?.close().catch(() => undefined)
      } catch {
        // El contexto de audio ya estaba cerrado.
      }
      audioCtx = null
      if (engineRef.current?.hangup === hangup) engineRef.current = null
    }
  }, [channelId, me.id])

  const participants = useMemo<CallParticipant[]>(() => {
    if (!snapshot) return []
    return snapshot.participants.map((participant) => {
      if (participant.userId !== me.id) return participant
      return {
        ...participant,
        muted: muted || !micAvailable,
        cameraOn,
        screenSharing,
      }
    })
  }, [snapshot, me.id, muted, micAvailable, cameraOn, screenSharing])

  const screenShare = participants.find((participant) => participant.screenSharing)
  const screenShareStream = screenShare
    ? screenShare.userId === me.id
      ? localPreview.screen
      : remoteStreams[screenShare.userId]?.screen
    : null

  const elapsed = snapshot ? clockNow - new Date(snapshot.startedAt).getTime() : 0
  const liveCount = participants.length
  const maxParticipants = snapshot?.maxParticipants ?? 6
  const title = channelKind === 'dm' ? `Llamada con ${channelName}` : `Llamada en #${channelName}`
  const insecureConnection = isInsecureCallOrigin(location ?? window.location)

  const callEngine = (action: keyof EngineControls) => {
    const engine = engineRef.current
    if (!engine) return
    if (action === 'toggleCamera') void engine.toggleCamera()
    else if (action === 'toggleScreen') void engine.toggleScreen()
    else if (action === 'retryMic') void engine.retryMic()
    else engine[action]()
  }

  const audioBank = (
    <div className="call-audio-bank" aria-hidden="true">
      {Object.entries(remoteStreams).map(([peerId, streams]) =>
        streams.audio ? (
          <CallAudio key={peerId} stream={streams.audio} onBlocked={handleAutoplayBlocked} />
        ) : null,
      )}
    </div>
  )

  if (minimized && status === 'joined' && snapshot) {
    return (
      <section className="call-mini" aria-label="Llamada minimizada">
        {audioBank}
        <span className="call-mini-dot" aria-hidden="true" />
        <span className="call-mini-text">
          <strong>{title}</strong>
          <small>
            {formatCallTimer(elapsed)} · {liveCount} {liveCount === 1 ? 'persona' : 'personas'}
          </small>
        </span>
        <div className="call-mini-actions">
          <button
            type="button"
            className="call-control call-mini-restore"
            onClick={onRestore}
            aria-label="Volver a la llamada"
            title="Volver a la llamada"
          >
            <Maximize2 size={15} aria-hidden="true" />
            <span>Volver</span>
          </button>
          <button
            type="button"
            className="call-control is-danger"
            onClick={() => callEngine('hangup')}
            aria-label="Colgar llamada"
            title="Colgar"
          >
            <PhoneOff size={15} aria-hidden="true" />
          </button>
        </div>
      </section>
    )
  }

  return (
    <div className="call-overlay" ref={rootRef}>
      {audioBank}
      <div
        className="call-room"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && status === 'joined') {
            event.stopPropagation()
            onMinimize()
            return
          }
          trapTabKey(panelRef.current, event.nativeEvent)
        }}
      >
        <header className="call-head">
          <span className="call-head-mark" aria-hidden="true">
            <Phone size={17} />
          </span>
          <div className="call-head-text">
            <h2>{title}</h2>
            <p>
              {status === 'joined' && snapshot ? (
                <>
                  <span className="call-live-dot" aria-hidden="true" />
                  {formatCallTimer(elapsed)} · {liveCount} de {maxParticipants} participantes
                </>
              ) : status === 'joining' ? (
                'Conectando…'
              ) : status === 'ended' ? (
                'Finalizada'
              ) : (
                'Sin conexión'
              )}
            </p>
          </div>
          {status === 'joined' && (
            <div className="call-head-actions">
              <button
                type="button"
                className="icon-btn"
                onClick={onMinimize}
                aria-label="Minimizar llamada"
                title="Minimizar llamada"
              >
                <Minimize2 size={17} />
              </button>
              <button
                type="button"
                className="call-control is-danger call-head-hangup"
                onClick={() => callEngine('hangup')}
                aria-label="Colgar llamada"
                title="Colgar"
              >
                <PhoneOff size={15} aria-hidden="true" />
                <span>Colgar</span>
              </button>
            </div>
          )}
        </header>

        {insecureConnection && (
          <div className="call-alert call-insecure-warning" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span className="call-alert-text">
              La conexión no es segura (HTTP fuera de localhost): la cámara y el micrófono pueden no
              estar disponibles. Abre Nexo por HTTPS con Tailscale Serve, Cloudflare Tunnel o un
              proxy con TLS.
            </span>
          </div>
        )}

        {status === 'joining' && (
          <div className="call-state" role="status">
            <span className="call-state-icon">
              <LoaderCircle size={24} className="spin" aria-hidden="true" />
            </span>
            <h3>Entrando en la llamada…</h3>
            <p>Estamos preparando el audio y la señalización. Puede tardar un instante.</p>
            <button type="button" className="btn-ghost" onClick={() => callEngine('hangup')}>
              Cancelar
            </button>
          </div>
        )}

        {status === 'error' && (
          <div className="call-state" role="alert">
            <span className="call-state-icon is-error">
              <AlertCircle size={24} aria-hidden="true" />
            </span>
            <h3>No se pudo entrar a la llamada</h3>
            <p>{errorMessage || 'La llamada no está disponible en este momento.'}</p>
            <button type="button" className="btn-primary" onClick={onClose}>
              Volver
            </button>
          </div>
        )}

        {status === 'ended' && (
          <div className="call-state" role="status">
            <span className="call-state-icon">
              <PhoneOff size={24} aria-hidden="true" />
            </span>
            <h3>Llamada finalizada</h3>
            <p>{endMessage}</p>
            <button type="button" className="btn-primary" onClick={onClose}>
              Cerrar
            </button>
          </div>
        )}

        {status === 'joined' && snapshot && (
          <div className="call-body">
            {joinedNotice && (
              <p className="call-notice" role="status" aria-live="polite">
                {joinedNotice}
              </p>
            )}
            {audioBlocked && (
              <div className="call-alert" role="alert">
                <Volume2 size={16} aria-hidden="true" />
                <span className="call-alert-text">
                  El navegador ha bloqueado la reproducción automática del audio.
                </span>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => callEngine('resumeAudio')}
                >
                  Activar sonido
                </button>
              </div>
            )}
            {(micNotice || mediaAlert) && (
              <div
                className={cn('call-alert', mediaAlert && 'is-error')}
                role={mediaAlert ? 'alert' : 'status'}
              >
                <AlertCircle size={16} aria-hidden="true" />
                <span className="call-alert-text">{mediaAlert ?? micNotice}</span>
                {!mediaAlert && micNotice && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => callEngine('retryMic')}
                  >
                    Reintentar micrófono
                  </button>
                )}
                {mediaAlert && (
                  <button
                    type="button"
                    className="icon-btn call-alert-close"
                    onClick={() => setMediaAlert(null)}
                    aria-label="Cerrar aviso"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            )}

            {screenShare && (
              <>
                <section
                  className="call-screen call-screen-desktop"
                  aria-label={`Pantalla compartida de ${screenShare.name}`}
                >
                  <div className="call-screen-head">
                    <ScreenShare size={14} aria-hidden="true" />
                    <span>Pantalla de {screenShare.name}</span>
                  </div>
                  {screenShareStream ? (
                    <CallVideo
                      stream={screenShareStream}
                      muted={screenShare.userId === me.id}
                      className="call-screen-video"
                    />
                  ) : (
                    <div className="call-screen-wait">Compartiendo pantalla…</div>
                  )}
                </section>
                <details className="call-screen-mobile" open>
                  <summary>Pantalla compartida de {screenShare.name}</summary>
                  <div className="call-screen-mobile-body">
                    {screenShareStream ? (
                      <CallVideo
                        stream={screenShareStream}
                        muted={screenShare.userId === me.id}
                        className="call-screen-video"
                      />
                    ) : (
                      <div className="call-screen-wait">Compartiendo pantalla…</div>
                    )}
                  </div>
                </details>
              </>
            )}

            <ul
              className={cn('call-grid', screenShare && 'has-screen')}
              data-count={Math.min(6, participants.length)}
              aria-label={`Participantes (${participants.length} de ${maxParticipants})`}
            >
              {participants.map((participant) => {
                const isSelf = participant.userId === me.id
                const speaking = speakingIds.has(participant.userId) && !participant.muted
                const cameraStream = isSelf
                  ? localPreview.camera
                  : remoteStreams[participant.userId]?.camera
                const showCamera = participant.cameraOn && Boolean(cameraStream)
                return (
                  <li
                    key={participant.userId}
                    className={cn('call-tile', isSelf && 'is-self', speaking && 'is-speaking')}
                    aria-label={participantFlagsLabel(participant, isSelf, speaking)}
                  >
                    {showCamera && cameraStream ? (
                      <CallVideo
                        stream={cameraStream}
                        muted={isSelf}
                        className="call-tile-video is-camera"
                      />
                    ) : (
                      <div className="call-tile-placeholder">
                        <Avatar
                          name={participant.name}
                          color={participant.avatarColor}
                          size={58}
                          agent={participant.isAgent}
                        />
                      </div>
                    )}
                    {speaking && (
                      <span className="call-speaking-chip" aria-hidden="true">
                        Hablando
                      </span>
                    )}
                    <div className="call-tile-name">
                      <span className="call-tile-label">
                        {participant.name}
                        {isSelf ? ' (tú)' : ''}
                      </span>
                      <span className="call-tile-flags" aria-hidden="true">
                        {participant.muted ? (
                          <span className={statusIconsClass(true)} title="Micrófono silenciado">
                            <MicOff size={12} />
                          </span>
                        ) : (
                          <span className={statusIconsClass(false)} title="Micrófono activo">
                            <Mic size={12} />
                          </span>
                        )}
                        {participant.cameraOn && (
                          <span className={statusIconsClass(true)} title="Cámara activada">
                            <Video size={12} />
                          </span>
                        )}
                        {participant.screenSharing && (
                          <span className={statusIconsClass(true)} title="Compartiendo pantalla">
                            <ScreenShare size={12} />
                          </span>
                        )}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>

            <div className="call-controls" role="toolbar" aria-label="Controles de llamada">
              <button
                type="button"
                className="call-control"
                aria-pressed={muted}
                aria-label={
                  !micAvailable
                    ? 'Micrófono no disponible'
                    : muted
                      ? 'Activar micrófono'
                      : 'Silenciar micrófono'
                }
                title={!micAvailable ? 'No hay micrófono disponible' : undefined}
                disabled={!micAvailable}
                onClick={() => callEngine('toggleMute')}
              >
                {muted || !micAvailable ? (
                  <MicOff size={17} aria-hidden="true" />
                ) : (
                  <Mic size={17} aria-hidden="true" />
                )}
                <span>
                  {!micAvailable ? 'Sin micrófono' : muted ? 'Activar micrófono' : 'Silenciar'}
                </span>
              </button>
              <button
                type="button"
                className="call-control"
                aria-pressed={cameraOn}
                aria-label={cameraOn ? 'Apagar cámara' : 'Activar cámara'}
                onClick={() => callEngine('toggleCamera')}
              >
                <Video size={17} aria-hidden="true" />
                <span>{cameraOn ? 'Apagar cámara' : 'Activar cámara'}</span>
              </button>
              <button
                type="button"
                className="call-control"
                aria-pressed={screenSharing}
                aria-label={screenSharing ? 'Dejar de compartir pantalla' : 'Compartir pantalla'}
                onClick={() => callEngine('toggleScreen')}
              >
                {screenSharing ? (
                  <ScreenShareOff size={17} aria-hidden="true" />
                ) : (
                  <ScreenShare size={17} aria-hidden="true" />
                )}
                <span>{screenSharing ? 'Dejar de compartir' : 'Compartir pantalla'}</span>
              </button>
              <button
                type="button"
                className="call-control is-danger"
                aria-label="Colgar llamada"
                onClick={() => callEngine('hangup')}
              >
                <PhoneOff size={17} aria-hidden="true" />
                <span>Colgar</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
