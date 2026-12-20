import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useReducer, useRef } from 'react'
import { checkDesktopUpdate, installDesktopUpdate, onDesktopUpdateProgress } from '../lib/desktop'
import {
  type DesktopUpdateInfo,
  formatReleaseDate,
  formatReleaseNotes,
  formatUpdateSize,
  initialUpdateState,
  readUpdateError,
  releasePageUrl,
  updateProgressPercent,
  updateReducer,
} from '../lib/updates'
import { Modal } from './Modal'
import '../styles/updates.css'

interface UpdateModalProps {
  manual: boolean
  initialInfo?: DesktopUpdateInfo | null
  currentVersion: string
  onClose: () => void
  onDismiss: (version: string) => void
}

const CHECK_FALLBACK =
  'No se pudo comprobar si hay una versión nueva. Inténtalo de nuevo más tarde.'
const INSTALL_FALLBACK = 'No se pudo instalar la actualización. Vuelve a intentarlo más tarde.'

export default function UpdateModal({
  manual,
  initialInfo = null,
  currentVersion,
  onClose,
  onDismiss,
}: UpdateModalProps) {
  const [state, dispatch] = useReducer(
    updateReducer,
    { manual, info: initialInfo },
    ({ manual, info }) => initialUpdateState(manual, info),
  )
  const { phase, info } = state
  const installCleanupRef = useRef<(() => void) | null>(null)

  const runCheck = useCallback(() => {
    dispatch({ type: 'check', manual: true })
    void checkDesktopUpdate()
      .then((result) => {
        if (result) dispatch({ type: 'available', info: result })
        else dispatch({ type: 'up-to-date' })
      })
      .catch((error: unknown) => {
        dispatch({ type: 'error', message: readUpdateError(error, CHECK_FALLBACK) })
      })
  }, [])

  useEffect(() => {
    if (initialInfo) return
    runCheck()
  }, [initialInfo, runCheck])

  useEffect(() => {
    return () => installCleanupRef.current?.()
  }, [])

  const startInstall = useCallback(() => {
    dispatch({ type: 'install' })
    let lastDownloaded = 0
    let lastTotal: number | null = info?.size ?? state.total
    let dispose: (() => void) | undefined
    let cancelled = false
    const cleanup = () => {
      cancelled = true
      dispose?.()
      dispose = undefined
    }
    installCleanupRef.current = cleanup
    void (async () => {
      try {
        dispose = await onDesktopUpdateProgress((event) => {
          if (cancelled) return
          lastDownloaded = event.downloaded
          lastTotal = event.total ?? lastTotal
          dispatch({
            type: 'progress',
            phase: event.phase,
            downloaded: event.downloaded,
            total: lastTotal,
          })
        })
        if (cancelled) return
        await installDesktopUpdate()
        if (cancelled) return
        dispatch({
          type: 'progress',
          phase: 'installing',
          downloaded: lastDownloaded,
          total: lastTotal,
        })
      } catch (error) {
        if (!cancelled) {
          dispatch({ type: 'error', message: readUpdateError(error, INSTALL_FALLBACK) })
        }
      } finally {
        dispose?.()
        installCleanupRef.current = null
      }
    })()
  }, [info, state.total])

  const busy = phase === 'downloading' || phase === 'installing'
  const close = () => {
    if (busy) return
    if (info && phase === 'available') onDismiss(info.version)
    onClose()
  }

  const percent = updateProgressPercent(state.downloaded, state.total)
  const sizeLabel = formatUpdateSize(info?.size)
  const dateLabel = formatReleaseDate(info?.date)
  const noteLines = formatReleaseNotes(info?.notes)
  const releaseUrl = info?.releaseUrl ?? releasePageUrl()

  let body: ReactNode
  let footer: ReactNode

  if (phase === 'checking') {
    body = (
      <div className="update-status" role="status" aria-live="polite">
        <LoaderCircle size={30} className="spin update-status-icon" aria-hidden="true" />
        <strong>Buscando actualizaciones…</strong>
        <p>Consultando GitHub Releases. Estás usando Nexo {currentVersion}.</p>
      </div>
    )
    footer = (
      <button type="button" className="btn-ghost" onClick={close} data-autofocus>
        Cerrar
      </button>
    )
  } else if (phase === 'available' && info) {
    body = (
      <div className="update-available">
        <div className="update-hero">
          <span className="update-hero-mark" aria-hidden="true">
            <Sparkles size={22} />
          </span>
          <div>
            <strong>Nueva versión disponible: Nexo {info.version}</strong>
            <p>
              Tienes Nexo {info.currentVersion}. La actualización es gratuita, se verifica con la
              firma de Nexo y conserva tus datos.
            </p>
          </div>
        </div>
        <dl className="update-meta">
          <div>
            <dt>Tamaño</dt>
            <dd>{sizeLabel ?? 'Se calcula al empezar la descarga'}</dd>
          </div>
          {dateLabel && (
            <div>
              <dt>Publicada</dt>
              <dd>{dateLabel}</dd>
            </div>
          )}
        </dl>
        <section className="update-notes" aria-label="Notas de la versión">
          <h3>Qué incluye</h3>
          {noteLines.length > 0 ? (
            <ul>
              {noteLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p>Consulta todos los detalles en la página de la release.</p>
          )}
        </section>
        <p className="update-safe">
          <Download size={14} aria-hidden="true" />
          Tus conversaciones, archivos y copias en NexoData no se tocan.
        </p>
      </div>
    )
    footer = (
      <>
        <a
          className="btn-ghost update-release-link"
          href={releaseUrl}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink size={15} aria-hidden="true" />
          Ver la release
        </a>
        <span className="update-footer-spacer" />
        <button type="button" className="btn-ghost" onClick={close}>
          Más tarde
        </button>
        <button type="button" className="btn-primary" onClick={startInstall} data-autofocus>
          <Download size={15} aria-hidden="true" />
          Actualizar ahora
        </button>
      </>
    )
  } else if (busy) {
    body = (
      <div className="update-progress-wrap" role="status" aria-live="polite">
        <div className="update-hero">
          <span className="update-hero-mark" aria-hidden="true">
            {phase === 'installing' ? (
              <LoaderCircle size={22} className="spin" />
            ) : (
              <Download size={22} />
            )}
          </span>
          <div>
            <strong>
              {phase === 'installing'
                ? `Instalando Nexo ${info?.version ?? ''}…`
                : `Descargando Nexo ${info?.version ?? ''}…`}
            </strong>
            <p>
              {phase === 'installing'
                ? 'La app se cerrará y se volverá a abrir sola. Tus datos en NexoData no se tocan.'
                : 'La descarga se verifica con la firma de Nexo antes de instalar.'}
            </p>
          </div>
        </div>
        {phase === 'downloading' && (
          <>
            <div
              className={`update-progress${percent === null ? ' is-indeterminate' : ''}`}
              role="progressbar"
              aria-label="Progreso de la descarga"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent ?? undefined}
            >
              <span style={percent === null ? undefined : { width: `${percent}%` }} />
            </div>
            <p className="update-progress-text">
              {percent !== null ? `${percent} %` : 'Descargando…'}
              {state.downloaded > 0 && ` · ${formatUpdateSize(state.downloaded) ?? ''}`}
              {state.total ? ` de ${formatUpdateSize(state.total)}` : ''}
            </p>
          </>
        )}
        <p className="update-safe">No cierres Nexo durante la actualización.</p>
      </div>
    )
    footer = null
  } else if (phase === 'up-to-date') {
    body = (
      <div className="update-status" role="status">
        <CheckCircle2 size={32} className="update-status-icon is-success" aria-hidden="true" />
        <strong>Nexo está al día</strong>
        <p>Tienes la última versión disponible: Nexo {currentVersion}.</p>
      </div>
    )
    footer = (
      <>
        <button type="button" className="btn-ghost" onClick={runCheck}>
          <RefreshCw size={15} aria-hidden="true" />
          Buscar de nuevo
        </button>
        <button type="button" className="btn-primary" onClick={close} data-autofocus>
          Cerrar
        </button>
      </>
    )
  } else {
    body = (
      <div className="update-error">
        <div className="update-hero">
          <span className="update-hero-mark is-error" aria-hidden="true">
            <AlertTriangle size={22} />
          </span>
          <div>
            <strong>
              {info ? 'No se pudo actualizar' : 'No se pudo comprobar la actualización'}
            </strong>
            <p role="alert">{state.error ?? INSTALL_FALLBACK}</p>
          </div>
        </div>
        <p>
          No se ha modificado nada: Nexo {currentVersion} sigue instalado y tus datos están a salvo.
          Puedes consultar la release y volver a intentarlo.
        </p>
        <a
          className="btn-ghost update-release-link"
          href={releaseUrl}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink size={15} aria-hidden="true" />
          Abrir la release en GitHub
        </a>
      </div>
    )
    footer = (
      <>
        <button type="button" className="btn-ghost" onClick={close}>
          Cerrar
        </button>
        <button type="button" className="btn-primary" onClick={runCheck} data-autofocus>
          <RefreshCw size={15} aria-hidden="true" />
          Reintentar
        </button>
      </>
    )
  }

  return (
    <Modal
      title="Actualizaciones de Nexo"
      subtitle="Comprobación automática desde GitHub Releases con firma verificada."
      size="md"
      onClose={close}
      footer={footer}
    >
      <div className="update-modal">{body}</div>
    </Modal>
  )
}
