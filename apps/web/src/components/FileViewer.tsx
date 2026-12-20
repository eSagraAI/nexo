import {
  type Attachment,
  FILE_PREVIEW_TEXT_MAX_BYTES,
  type FilePreviewKind,
  filePreviewKind,
  isFilePreviewTooLarge,
  isTextPreviewKind,
} from '@nexo/shared'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Minus,
  Music,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  countPdfPages,
  formatMediaTime,
  PREVIEW_ZOOM_MAX,
  PREVIEW_ZOOM_MIN,
  parseCsvPreview,
  pdfViewerUrl,
  previewKindLabel,
  stepZoom,
} from '../lib/file-preview'
import { trapTabKey } from '../lib/focus'
import { cn, formatBytes } from '../lib/format'
import '../styles/file-viewer.css'

interface FileViewerProps {
  attachment: Attachment
  onClose: () => void
}

type TextState = { status: 'loading' } | { status: 'ready'; text: string } | { status: 'error' }

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]

function KindIcon({ kind }: { kind: FilePreviewKind }) {
  if (kind === 'image') return <ImageIcon size={19} aria-hidden="true" />
  if (kind === 'video') return <Film size={19} aria-hidden="true" />
  if (kind === 'audio') return <Music size={19} aria-hidden="true" />
  if (kind === 'csv') return <FileSpreadsheet size={19} aria-hidden="true" />
  return <FileText size={19} aria-hidden="true" />
}

function PreviewError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="fv-notice" role="alert">
      <AlertTriangle size={30} aria-hidden="true" />
      <h3>No se pudo cargar la vista previa</h3>
      <p>{message}</p>
      <button type="button" className="fv-btn" onClick={onRetry}>
        <RotateCcw size={15} aria-hidden="true" />
        <span>Reintentar</span>
      </button>
    </div>
  )
}

export default function FileViewer({ attachment, onClose }: FileViewerProps) {
  const kind = filePreviewKind(attachment.mime, attachment.name)
  const tooLarge = isFilePreviewTooLarge(kind, attachment.size)
  const blocking = kind === 'unsupported' || tooLarge

  const cardRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const closeCb = useRef(onClose)
  closeCb.current = onClose

  const [imageFit, setImageFit] = useState(true)
  const [imageZoom, setImageZoom] = useState(1)
  const [imageLoaded, setImageLoaded] = useState(false)
  const [imageError, setImageError] = useState(false)
  const [imageAttempt, setImageAttempt] = useState(0)

  const [page, setPage] = useState(1)
  const [pageCount, setPageCount] = useState<number | null>(null)
  const [pdfZoom, setPdfZoom] = useState(1)
  const [pdfLoading, setPdfLoading] = useState(true)

  const [mediaTime, setMediaTime] = useState(0)
  const [mediaDuration, setMediaDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [mediaReady, setMediaReady] = useState(false)
  const [mediaError, setMediaError] = useState(false)
  const [mediaReload, setMediaReload] = useState(0)
  const mediaRef = useRef<HTMLMediaElement | null>(null)
  const setMediaNode = useCallback((node: HTMLMediaElement | null) => {
    mediaRef.current = node
  }, [])

  const [textState, setTextState] = useState<TextState>({ status: 'loading' })
  const [textAttempt, setTextAttempt] = useState(0)

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeCb.current()
        return
      }
      trapTabKey(cardRef.current, event)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      previousFocus?.focus?.()
    }
  }, [])

  useEffect(() => {
    if (kind !== 'pdf' || blocking) return
    const controller = new AbortController()
    setPageCount(null)
    fetch(attachment.url, { credentials: 'same-origin', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('No se pudo leer el PDF.')
        return response.arrayBuffer()
      })
      .then((buffer) => {
        if (!controller.signal.aborted) setPageCount(countPdfPages(new Uint8Array(buffer)))
      })
      .catch(() => {
        if (!controller.signal.aborted) setPageCount(null)
      })
    return () => controller.abort()
  }, [attachment.url, blocking, kind])

  useEffect(() => {
    if (pageCount && page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  useEffect(() => {
    if (kind !== 'pdf' || blocking) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault()
        setPage((current) => (pageCount ? Math.min(pageCount, current + 1) : current + 1))
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault()
        setPage((current) => Math.max(1, current - 1))
      } else if (event.key === 'Home') {
        event.preventDefault()
        setPage(1)
      } else if (event.key === 'End' && pageCount) {
        event.preventDefault()
        setPage(pageCount)
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        setPdfZoom((current) => stepZoom(current, 1))
      } else if (event.key === '-') {
        event.preventDefault()
        setPdfZoom((current) => stepZoom(current, -1))
      } else if (event.key === '0') {
        event.preventDefault()
        setPdfZoom(1)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [blocking, kind, pageCount])

  // biome-ignore lint/correctness/useExhaustiveDependencies: textAttempt fuerza un nuevo intento de carga.
  useEffect(() => {
    if (!isTextPreviewKind(kind) || tooLarge) return
    const controller = new AbortController()
    setTextState({ status: 'loading' })
    fetch(attachment.url, { credentials: 'same-origin', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('No se pudo leer el archivo.')
        return response.text()
      })
      .then((text) => {
        if (!controller.signal.aborted) setTextState({ status: 'ready', text })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof DOMException && error.name === 'AbortError') return
        setTextState({ status: 'error' })
      })
    return () => controller.abort()
  }, [attachment.url, kind, textAttempt, tooLarge])

  useEffect(() => {
    if (mediaRef.current) mediaRef.current.playbackRate = playbackRate
  }, [playbackRate])

  const changeImageZoom = (direction: 1 | -1) => {
    if (imageFit) {
      setImageFit(false)
      setImageZoom(direction === 1 ? 1.25 : 0.75)
      return
    }
    setImageZoom((current) => stepZoom(current, direction))
  }

  const resetImage = () => {
    setImageFit(true)
    setImageZoom(1)
    setImageError(false)
    setImageLoaded(false)
    setImageAttempt((current) => current + 1)
  }

  const retryMedia = () => {
    setMediaReady(false)
    setMediaError(false)
    setMediaTime(0)
    setMediaDuration(0)
    setMediaReload((current) => current + 1)
  }

  const mediaEvents = {
    onLoadedMetadata: (event: { currentTarget: HTMLMediaElement }) => {
      const element = event.currentTarget
      setMediaDuration(element.duration)
      setMediaReady(true)
      element.playbackRate = playbackRate
    },
    onLoadedData: () => setMediaReady(true),
    onTimeUpdate: (event: { currentTarget: HTMLMediaElement }) =>
      setMediaTime(event.currentTarget.currentTime),
    onDurationChange: (event: { currentTarget: HTMLMediaElement }) =>
      setMediaDuration(event.currentTarget.duration),
    onError: () => setMediaError(true),
  }

  const renderMediaBar = () => (
    <div className="fv-media-bar">
      <span className="fv-media-time">
        {formatMediaTime(mediaTime)} /{' '}
        {Number.isFinite(mediaDuration) && mediaDuration > 0
          ? formatMediaTime(mediaDuration)
          : '--:--'}
      </span>
      <label className="fv-rate">
        <span>Velocidad</span>
        <select
          value={playbackRate}
          onChange={(event) => setPlaybackRate(Number(event.target.value))}
          aria-label="Velocidad de reproducción"
        >
          {PLAYBACK_RATES.map((rate) => (
            <option key={rate} value={rate}>
              {rate}x
            </option>
          ))}
        </select>
      </label>
    </div>
  )

  const renderBlocking = () => (
    <div className="fv-notice" role="status">
      <AlertTriangle size={30} aria-hidden="true" />
      <h3>{tooLarge ? 'Archivo demasiado grande' : 'Vista previa no disponible'}</h3>
      <p>
        {tooLarge
          ? `La vista previa de texto, Markdown y CSV está limitada a ${formatBytes(FILE_PREVIEW_TEXT_MAX_BYTES)}. Descarga el archivo o ábrelo en una pestaña para verlo completo.`
          : `No hay vista previa para archivos ${attachment.mime || 'de este tipo'}. Puedes descargarlo o abrirlo en una pestaña.`}
      </p>
      <div className="fv-notice-actions">
        <a className="fv-btn is-primary" href={attachment.url} download={attachment.name}>
          <Download size={15} aria-hidden="true" />
          <span>Descargar</span>
        </a>
        <a
          className="fv-btn"
          href={attachment.url}
          target="_blank"
          rel="noreferrer noopener"
          aria-label="Abrir en pestaña"
        >
          <ExternalLink size={15} aria-hidden="true" />
          <span>Abrir en pestaña</span>
        </a>
      </div>
    </div>
  )

  const renderImage = () => (
    <div className="fv-content">
      <div className="fv-toolbar">
        <div className="fv-tool-group">
          <button
            type="button"
            className="fv-tool"
            onClick={() => changeImageZoom(-1)}
            disabled={!imageFit && imageZoom <= PREVIEW_ZOOM_MIN}
            aria-label="Alejar imagen"
            title="Alejar"
          >
            <Minus size={17} aria-hidden="true" />
          </button>
          <span className="fv-zoom-value" aria-live="polite">
            {imageFit ? 'Ajustada' : `${Math.round(imageZoom * 100)} %`}
          </span>
          <button
            type="button"
            className="fv-tool"
            onClick={() => changeImageZoom(1)}
            disabled={!imageFit && imageZoom >= PREVIEW_ZOOM_MAX}
            aria-label="Acercar imagen"
            title="Acercar"
          >
            <Plus size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="fv-tool is-text"
            onClick={resetImage}
            aria-pressed={imageFit && imageZoom === 1}
            title="Ajustar a la ventana"
          >
            Ajustar
          </button>
        </div>
        <span className="fv-hint">Usa − y + para ampliar o reducir</span>
      </div>
      <div className="fv-stage">
        {imageError ? (
          <PreviewError message="Revisa tu conexión e inténtalo de nuevo." onRetry={resetImage} />
        ) : (
          <>
            {!imageLoaded && (
              <div className="fv-loading">
                <LoaderCircle size={19} aria-hidden="true" />
                Cargando imagen…
              </div>
            )}
            <img
              key={imageAttempt}
              className={cn('fv-image', imageFit && 'is-fit', !imageLoaded && 'is-loading')}
              src={attachment.url}
              alt={attachment.name}
              draggable={false}
              style={
                imageFit
                  ? undefined
                  : { width: `${Math.round(imageZoom * 100)}%`, maxWidth: 'none' }
              }
              onLoad={() => setImageLoaded(true)}
              onError={() => setImageError(true)}
            />
          </>
        )}
      </div>
    </div>
  )

  const renderPdf = () => (
    <div className="fv-content">
      <div className="fv-toolbar">
        <div className="fv-tool-group">
          <button
            type="button"
            className="fv-tool"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={page <= 1}
            aria-label="Página anterior"
            title="Página anterior (←)"
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <span className="fv-page-info" aria-live="polite">
            Página {page}
            {pageCount ? ` de ${pageCount}` : ''}
          </span>
          <button
            type="button"
            className="fv-tool"
            onClick={() =>
              setPage((current) => (pageCount ? Math.min(pageCount, current + 1) : current + 1))
            }
            disabled={pageCount !== null && page >= pageCount}
            aria-label="Página siguiente"
            title="Página siguiente (→)"
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="fv-tool-group">
          <button
            type="button"
            className="fv-tool"
            onClick={() => setPdfZoom((current) => stepZoom(current, -1))}
            disabled={pdfZoom <= PREVIEW_ZOOM_MIN}
            aria-label="Alejar PDF"
            title="Alejar (−)"
          >
            <Minus size={17} aria-hidden="true" />
          </button>
          <span className="fv-zoom-value" aria-live="polite">
            {Math.round(pdfZoom * 100)} %
          </span>
          <button
            type="button"
            className="fv-tool"
            onClick={() => setPdfZoom((current) => stepZoom(current, 1))}
            disabled={pdfZoom >= PREVIEW_ZOOM_MAX}
            aria-label="Acercar PDF"
            title="Acercar (+)"
          >
            <Plus size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="fv-tool is-text"
            onClick={() => setPdfZoom(1)}
            disabled={pdfZoom === 1}
            title="Tamaño normal (0)"
          >
            Ajustar
          </button>
        </div>
        <span className="fv-hint">← → páginas · + − zoom</span>
      </div>
      <div className="fv-frame-wrap">
        {pdfLoading && (
          <div className="fv-loading">
            <LoaderCircle size={19} aria-hidden="true" />
            Cargando PDF…
          </div>
        )}
        <iframe
          className="fv-frame"
          src={pdfViewerUrl(attachment.url, page, pdfZoom)}
          title={`Vista previa de ${attachment.name}, página ${page}`}
          onLoad={() => setPdfLoading(false)}
        />
      </div>
    </div>
  )

  const renderVideo = () =>
    mediaError ? (
      <PreviewError message="El vídeo no se pudo reproducir." onRetry={retryMedia} />
    ) : (
      <div className="fv-content">
        <div className="fv-media-stage is-video">
          {!mediaReady && (
            <div className="fv-loading is-dark">
              <LoaderCircle size={19} aria-hidden="true" />
              Cargando vídeo…
            </div>
          )}
          <video
            key={mediaReload}
            ref={setMediaNode}
            className="fv-video"
            src={attachment.url}
            controls
            playsInline
            preload="metadata"
            {...mediaEvents}
          />
        </div>
        {renderMediaBar()}
      </div>
    )

  const renderAudio = () =>
    mediaError ? (
      <PreviewError message="El audio no se pudo reproducir." onRetry={retryMedia} />
    ) : (
      <div className="fv-content">
        <div className="fv-media-stage is-audio">
          <div className="fv-audio-card">
            <span className="fv-audio-art" aria-hidden="true">
              <Music size={30} />
            </span>
            <div className="fv-audio-main">
              <strong title={attachment.name}>{attachment.name}</strong>
              <span>
                {previewKindLabel(kind)} · {formatBytes(attachment.size)}
              </span>
              <audio
                key={mediaReload}
                ref={setMediaNode}
                src={attachment.url}
                controls
                preload="metadata"
                {...mediaEvents}
              />
            </div>
          </div>
          {!mediaReady && (
            <div className="fv-loading is-soft">
              <LoaderCircle size={19} aria-hidden="true" />
              Cargando audio…
            </div>
          )}
        </div>
        {renderMediaBar()}
      </div>
    )

  const renderText = () => {
    if (textState.status === 'error') {
      return (
        <PreviewError
          message="Revisa tu conexión e inténtalo de nuevo."
          onRetry={() => setTextAttempt((current) => current + 1)}
        />
      )
    }
    if (textState.status === 'loading') {
      return (
        <div className="fv-loading is-panel">
          <LoaderCircle size={19} aria-hidden="true" />
          Cargando vista previa…
        </div>
      )
    }
    if (kind === 'csv') {
      const csv = parseCsvPreview(textState.text)
      if (csv.rows.length === 0) {
        return (
          <div className="fv-notice" role="status">
            <FileSpreadsheet size={30} aria-hidden="true" />
            <h3>CSV vacío</h3>
            <p>Este archivo no tiene filas que mostrar.</p>
          </div>
        )
      }
      const hasHeader = csv.rows.length > 1
      const header = hasHeader ? csv.rows[0] : undefined
      const bodyRows = hasHeader ? csv.rows.slice(1) : csv.rows
      return (
        <div className="fv-content">
          <div className="fv-csv-wrap">
            <section
              className="fv-table-scroll"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: la región desplazable necesita foco para recorrerse con teclado.
              tabIndex={0}
              aria-label={`Contenido de ${attachment.name}`}
            >
              <table className="fv-table">
                {header && (
                  <thead>
                    <tr>
                      {header.map((cell, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: la tabla CSV es estática y no se reordena.
                        <th key={index} scope="col" title={cell}>
                          {cell || <span className="fv-empty-cell">—</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody>
                  {bodyRows.map((row, rowIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: la tabla CSV es estática y no se reordena.
                    <tr key={rowIndex}>
                      {row.map((cell, cellIndex) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: la tabla CSV es estática y no se reordena.
                        <td key={cellIndex} title={cell}>
                          {cell || <span className="fv-empty-cell">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            {(csv.truncatedRows || csv.truncatedColumns) && (
              <p className="fv-note">
                Vista previa limitada a las primeras 500 filas y 50 columnas. Descarga el archivo
                para verlo completo.
              </p>
            )}
          </div>
        </div>
      )
    }
    return (
      <div className="fv-content">
        <section
          className="fv-text"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: el texto desplazable necesita foco para recorrerse con teclado.
          tabIndex={0}
          aria-label={`Contenido de ${attachment.name}`}
          data-kind={kind}
        >
          <pre className="fv-text-pre">{textState.text}</pre>
        </section>
      </div>
    )
  }

  const renderBody = () => {
    if (blocking) return renderBlocking()
    if (kind === 'image') return renderImage()
    if (kind === 'pdf') return renderPdf()
    if (kind === 'video') return renderVideo()
    if (kind === 'audio') return renderAudio()
    return renderText()
  }

  return (
    <div className="fv-layer">
      <button
        type="button"
        className="fv-scrim"
        aria-label="Cerrar vista previa"
        onClick={onClose}
        tabIndex={-1}
      />
      <div
        className="fv-card"
        role="dialog"
        aria-modal="true"
        aria-label={`Vista previa de ${attachment.name}`}
        ref={cardRef}
        tabIndex={-1}
      >
        <header className="fv-head">
          <span className="fv-kind-icon" aria-hidden="true">
            <KindIcon kind={kind} />
          </span>
          <div className="fv-title">
            <h2 title={attachment.name}>{attachment.name}</h2>
            <p>
              {previewKindLabel(kind)} · {formatBytes(attachment.size)}
              {tooLarge ? ' · demasiado grande para vista previa' : ''}
            </p>
          </div>
          <div className="fv-actions">
            <a
              className="fv-btn"
              href={attachment.url}
              target="_blank"
              rel="noreferrer noopener"
              aria-label="Abrir en pestaña"
              title="Abrir en pestaña"
            >
              <ExternalLink size={16} aria-hidden="true" />
              <span>Abrir en pestaña</span>
            </a>
            <a
              className="fv-btn is-primary"
              href={attachment.url}
              download={attachment.name}
              aria-label="Descargar"
              title="Descargar"
            >
              <Download size={16} aria-hidden="true" />
              <span>Descargar</span>
            </a>
            <button
              ref={closeRef}
              type="button"
              className="fv-close"
              onClick={onClose}
              aria-label="Cerrar vista previa"
              title="Cerrar (Esc)"
            >
              <X size={19} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="fv-body">{renderBody()}</div>
      </div>
    </div>
  )
}
