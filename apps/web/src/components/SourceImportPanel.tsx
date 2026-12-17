import type {
  MeResponse,
  SourceImportAnalysis,
  SourceImportFileSample,
  SourceImportJobStatus,
  SourceImportProgress,
  SourceImportProvider,
  SourceImportResult,
  SourceImportWarning,
  StartSourceImportResponse,
} from '@nexo/shared'
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Info,
  LoaderCircle,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react'
import { type ChangeEvent, useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { formatBytes } from '../lib/format'
import '../styles/source-import.css'

const MAX_UPLOAD_BYTES = 512 * 1024 * 1024
const MAX_DISCORD_FILES = 200
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export interface SourceImportPanelProps {
  scope: 'empty' | 'workspace'
  workspaceId?: string
  /** Si se indica, el origen ya está elegido fuera del panel y no se muestra el selector. */
  fixedProvider?: SourceImportProvider
  onEmptyAuthed?: (me: MeResponse) => void
  onCompleted?: (response: StartSourceImportResponse) => void | Promise<void>
}

type Stage = 'pick' | 'analyzing' | 'ready' | 'importing' | 'result' | 'cancelled'

const PROVIDER_LABEL: Record<SourceImportProvider, string> = {
  slack: 'Slack',
  discord: 'Discord',
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function validateSelection(provider: SourceImportProvider, files: File[]): string | null {
  if (files.length === 0) {
    return provider === 'slack'
      ? 'Elige el ZIP de exportación estándar de Slack.'
      : 'Elige un ZIP de DiscordChatExporter o uno o varios archivos JSON.'
  }
  if (provider === 'slack') {
    if (files.length !== 1) return 'Para importar desde Slack, sube un único archivo ZIP.'
    const file = files[0]
    if (!file || !/\.zip$/i.test(file.name)) {
      return 'Para importar desde Slack, el archivo debe ser un ZIP de exportación.'
    }
  } else {
    if (files.length > MAX_DISCORD_FILES) {
      return `Puedes subir como máximo ${MAX_DISCORD_FILES} archivos JSON de Discord.`
    }
    const zips = files.filter((file) => /\.zip$/i.test(file.name))
    if (zips.length > 1 || (zips.length === 1 && files.length > 1)) {
      return 'Sube un solo ZIP de DiscordChatExporter o varios JSON, no ambos.'
    }
    if (zips.length === 0 && files.some((file) => !/\.json$/i.test(file.name))) {
      return 'Los archivos de Discord deben ser .json de DiscordChatExporter o un único ZIP.'
    }
  }
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  if (totalBytes > MAX_UPLOAD_BYTES) {
    return 'La exportación supera el límite de 512 MB.'
  }
  return null
}

function WarningList({ warnings }: { warnings: SourceImportWarning[] }) {
  if (warnings.length === 0) return null
  return (
    <div className="source-import-warnings">
      <div className="source-import-subhead">
        <Info size={15} aria-hidden="true" />
        <strong>Avisos ({warnings.length})</strong>
      </div>
      <ul>
        {warnings.map((warning) => (
          <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>
        ))}
      </ul>
    </div>
  )
}

function FileSampleList({ samples }: { samples: SourceImportFileSample[] }) {
  if (samples.length === 0) return null
  return (
    <div className="source-import-files-preview">
      <div className="source-import-subhead">
        <FileText size={15} aria-hidden="true" />
        <strong>Archivos</strong>
      </div>
      <ul>
        {samples.map((sample) => (
          <li
            key={`${sample.name}-${sample.size ?? 'sin-tamano'}-${sample.included ? 'incluido' : (sample.reason ?? 'omitido')}`}
            className={sample.included ? '' : 'is-skipped'}
          >
            <span className="source-import-file-name">{sample.name}</span>
            <span className="source-import-file-meta">
              {sample.size !== null ? formatBytes(sample.size) : 'Tamaño desconocido'}
              {' · '}
              {sample.included ? 'Se incluye' : `Se omite: ${sample.reason ?? 'no disponible'}`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function AnalysisSummary({ analysis }: { analysis: SourceImportAnalysis }) {
  const fileHint =
    analysis.filesReferenced > analysis.files
      ? `de ${analysis.filesReferenced} referenciados`
      : analysis.filesSkipped > 0
        ? `${analysis.filesSkipped} omitidos`
        : undefined
  return (
    <>
      <div className="source-import-stats">
        <div>
          <strong>{analysis.channels}</strong>
          <span>Canales</span>
        </div>
        <div>
          <strong>{analysis.messages}</strong>
          <span>Mensajes</span>
        </div>
        <div>
          <strong>{analysis.users}</strong>
          <span>Usuarios</span>
        </div>
        <div>
          <strong>{analysis.files}</strong>
          <span>Archivos</span>
          {fileHint && <small>{fileHint}</small>}
        </div>
      </div>
      <p className="source-import-meta">
        {analysis.threads} {analysis.threads === 1 ? 'hilo' : 'hilos'} · {analysis.reactions}{' '}
        {analysis.reactions === 1 ? 'reacción' : 'reacciones'} · {analysis.skippedMessages}{' '}
        {analysis.skippedMessages === 1 ? 'mensaje omitido' : 'mensajes omitidos'}
      </p>
      <FileSampleList samples={analysis.fileSamples} />
      <WarningList warnings={analysis.warnings} />
    </>
  )
}

export default function SourceImportPanel({
  scope,
  workspaceId,
  fixedProvider,
  onEmptyAuthed,
  onCompleted,
}: SourceImportPanelProps) {
  const [provider, setProvider] = useState<SourceImportProvider>(fixedProvider ?? 'slack')
  const [files, setFiles] = useState<File[]>([])
  const [stage, setStage] = useState<Stage>('pick')
  const [job, setJob] = useState<SourceImportJobStatus | null>(null)
  const [progress, setProgress] = useState<SourceImportProgress | null>(null)
  const [result, setResult] = useState<SourceImportResult | null>(null)
  const [authMe, setAuthMe] = useState<MeResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [ownerName, setOwnerName] = useState('')
  const [ownerEmail, setOwnerEmail] = useState('')
  const [ownerSecret, setOwnerSecret] = useState('')
  const runRef = useRef(0)

  useEffect(() => {
    return () => {
      runRef.current += 1
    }
  }, [])

  const resetAll = () => {
    runRef.current += 1
    setStage('pick')
    setJob(null)
    setProgress(null)
    setResult(null)
    setAuthMe(null)
    setError(null)
    setFileError(null)
    setCancelling(false)
    setFiles([])
    setOwnerSecret('')
  }

  const switchProvider = (next: SourceImportProvider) => {
    if (next === provider || stage !== 'pick') return
    setProvider(next)
    setFiles([])
    setFileError(null)
    setError(null)
  }

  const onFilesChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? [])
    const next = provider === 'slack' ? selected.slice(0, 1) : selected
    setFiles(next)
    setFileError(next.length > 0 ? validateSelection(provider, next) : null)
    setError(null)
  }

  const removeFile = (target: File) => {
    const next = files.filter((file) => file !== target)
    setFiles(next)
    setFileError(next.length > 0 ? validateSelection(provider, next) : null)
  }

  const startAnalysis = async () => {
    if (stage === 'analyzing' || stage === 'importing') return
    const validation = validateSelection(provider, files)
    if (validation) {
      setFileError(validation)
      return
    }
    setStage('analyzing')
    setError(null)
    setFileError(null)
    try {
      const status = await api.analyzeSourceImport({
        provider,
        files,
        workspaceId: scope === 'workspace' ? workspaceId : undefined,
      })
      setJob(status)
      setProgress(status.progress)
      setStage('ready')
    } catch (caught) {
      setError(errorMessage(caught))
      setStage('pick')
    }
  }

  const pollJob = async (jobId: string, runId: number) => {
    while (runRef.current === runId) {
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (runRef.current !== runId) return
      try {
        const status = await api.sourceImportJob(jobId)
        if (runRef.current !== runId) return
        setJob(status)
        setProgress(status.progress)
        if (
          status.status === 'completed' ||
          status.status === 'failed' ||
          status.status === 'cancelled'
        ) {
          return
        }
      } catch {
        return
      }
    }
  }

  const startImport = async () => {
    if (!job || stage !== 'ready') return
    if (scope === 'empty') {
      if (!ownerName.trim()) {
        setError('Escribe tu nombre para crear la cuenta de propietario.')
        return
      }
      if (!EMAIL_PATTERN.test(ownerEmail.trim())) {
        setError('Escribe un correo válido para la cuenta de propietario.')
        return
      }
      if (ownerSecret.length < 8) {
        setError('La contraseña debe tener al menos 8 caracteres.')
        return
      }
    }
    const jobId = job.jobId
    runRef.current += 1
    const runId = runRef.current
    setStage('importing')
    setError(null)
    setCancelling(false)
    setProgress({
      phase: 'queued',
      label: 'Preparando la importación…',
      processed: 0,
      total: 0,
      percent: 0,
    })
    void pollJob(jobId, runId)
    try {
      const owner = {
        name: ownerName.trim(),
        email: ownerEmail.trim(),
        ...{ ['password']: ownerSecret },
      }
      const response = await api.startSourceImport(jobId, scope === 'empty' ? owner : undefined)
      if (runRef.current !== runId) return
      runRef.current += 1
      setResult(response.result)
      setJob((current) =>
        current
          ? {
              ...current,
              status: 'completed',
              result: response.result,
              progress: { ...current.progress, phase: 'done', percent: 100 },
            }
          : current,
      )
      if (response.auth) setAuthMe(response.auth.me)
      setStage('result')
      if (scope === 'workspace' && onCompleted) {
        try {
          await onCompleted(response)
        } catch {
          // El resultado ya es visible; un fallo al refrescar no invalida la importación.
        }
      }
    } catch (caught) {
      if (runRef.current !== runId) return
      runRef.current += 1
      if (caught instanceof ApiError && caught.code === 'IMPORT_CANCELLED') {
        setJob((current) => (current ? { ...current, status: 'cancelled' } : current))
        setStage('cancelled')
        return
      }
      setJob(null)
      setProgress(null)
      setError(errorMessage(caught))
      setStage('pick')
    }
  }

  const cancelImport = async () => {
    if (!job || cancelling) return
    setCancelling(true)
    setError(null)
    try {
      await api.cancelSourceImport(job.jobId)
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'JOB_FINISHED') {
        return
      }
      setError(errorMessage(caught))
      setCancelling(false)
    }
  }

  const accept =
    provider === 'slack' ? '.zip,application/zip' : '.zip,.json,application/zip,application/json'
  const percent = Math.min(100, Math.max(0, Math.round(progress?.percent ?? 0)))

  if (stage === 'analyzing') {
    return (
      <div className="source-import source-import-state" role="status">
        <LoaderCircle size={26} className="spin" aria-hidden="true" />
        <strong>Analizando la exportación de {PROVIDER_LABEL[provider]}…</strong>
        <p>
          Se están leyendo canales, mensajes y archivos. Todavía no se ha modificado nada en Nexo.
        </p>
      </div>
    )
  }

  if (stage === 'importing') {
    return (
      <div className="source-import">
        <div className="source-import-progress" role="status" aria-live="polite">
          <div className="source-import-progress-head">
            <strong>{progress?.label ?? 'Importando el espacio…'}</strong>
            <span>{percent} %</span>
          </div>
          <div
            className="source-import-bar"
            role="progressbar"
            aria-label="Progreso de la importación"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ width: `${percent}%` }} />
          </div>
          {progress && progress.total > 0 && (
            <p className="source-import-meta">
              {progress.processed} de {progress.total}
            </p>
          )}
          <p className="source-import-note">
            Puedes cancelar mientras se procesa la exportación. Si cancelas, el espacio queda
            exactamente como estaba.
          </p>
          <div className="source-import-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void cancelImport()}
              disabled={cancelling}
            >
              {cancelling ? (
                <LoaderCircle size={15} className="spin" aria-hidden="true" />
              ) : (
                <X size={15} aria-hidden="true" />
              )}
              {cancelling ? 'Cancelando…' : 'Cancelar importación'}
            </button>
          </div>
          {error && (
            <div className="form-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>
    )
  }

  if (stage === 'cancelled') {
    return (
      <div className="source-import">
        <div className="source-import-cancelled" role="status">
          <Info size={20} aria-hidden="true" />
          <div>
            <strong>Importación cancelada</strong>
            <p>No se añadió nada al espacio. Puedes analizar otra exportación cuando quieras.</p>
          </div>
        </div>
        <div className="source-import-actions">
          <button type="button" className="btn-primary" onClick={resetAll}>
            Elegir otro archivo
          </button>
        </div>
      </div>
    )
  }

  if (stage === 'result' && result) {
    const isWorkspace = scope === 'workspace'
    return (
      <div className="source-import">
        <div className="source-import-result-head">
          <span className="source-import-result-icon" aria-hidden="true">
            <CheckCircle2 size={22} />
          </span>
          <div>
            <h3>{isWorkspace ? 'Importación completada' : 'Tu espacio ya está en Nexo'}</h3>
            <p>
              {result.workspaceName} · {PROVIDER_LABEL[result.provider]}
            </p>
          </div>
        </div>

        <div className="source-import-stats">
          <div>
            <strong>{result.channels}</strong>
            <span>Canales</span>
          </div>
          <div>
            <strong>{result.messages}</strong>
            <span>Mensajes</span>
          </div>
          <div>
            <strong>{result.users}</strong>
            <span>Usuarios</span>
            <small>{result.usersCreated} creados</small>
          </div>
          <div>
            <strong>{result.files}</strong>
            <span>Archivos</span>
            {result.filesSkipped > 0 && <small>{result.filesSkipped} omitidos</small>}
          </div>
        </div>
        <p className="source-import-meta">
          {result.threads} {result.threads === 1 ? 'hilo' : 'hilos'} · {result.reactions}{' '}
          {result.reactions === 1 ? 'reacción' : 'reacciones'} · {result.skippedMessages}{' '}
          {result.skippedMessages === 1 ? 'mensaje omitido' : 'mensajes omitidos'}
        </p>
        <WarningList warnings={result.warnings} />
        <div className="source-import-info">
          <ShieldCheck size={16} aria-hidden="true" />
          <p>
            Los usuarios importados conservan su nombre y la autoría de sus mensajes. No podrán
            iniciar sesión hasta que les invites o les asignes acceso.
          </p>
        </div>
        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        <div className="source-import-actions">
          {isWorkspace ? (
            <button type="button" className="btn-primary" onClick={resetAll}>
              Importar otro archivo
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              onClick={() => authMe && onEmptyAuthed?.(authMe)}
              disabled={!authMe}
            >
              Entrar en el espacio
            </button>
          )}
        </div>
      </div>
    )
  }

  if (stage === 'ready' && job) {
    return (
      <div className="source-import">
        <div className="source-import-ready-head">
          <div>
            <span className="source-import-provider-badge">{PROVIDER_LABEL[job.provider]}</span>
            <h3>{job.analysis.workspaceName}</h3>
            <p>Resumen previo. Revisa lo que se importará antes de continuar.</p>
          </div>
        </div>
        <AnalysisSummary analysis={job.analysis} />

        {scope === 'empty' && (
          <div className="source-import-owner">
            <div className="source-import-subhead">
              <strong>Tu cuenta de propietario</strong>
            </div>
            <p className="source-import-note">
              Si el correo coincide con una persona de la exportación, recuperarás su perfil y su
              autoría. Si no, se crea una cuenta nueva.
            </p>
            <label className="field">
              <span>Tu nombre</span>
              <input
                type="text"
                value={ownerName}
                onChange={(event) => setOwnerName(event.target.value)}
                placeholder="Ada Lovelace"
                autoComplete="name"
                maxLength={60}
                required
              />
            </label>
            <label className="field">
              <span>Correo</span>
              <input
                type="email"
                value={ownerEmail}
                onChange={(event) => setOwnerEmail(event.target.value)}
                placeholder="hola@tucasa.local"
                autoComplete="email"
                maxLength={254}
                required
              />
            </label>
            <label className="field">
              <span>Contraseña</span>
              <input
                type="password"
                value={ownerSecret}
                onChange={(event) => setOwnerSecret(event.target.value)}
                placeholder="Mínimo 8 caracteres"
                autoComplete="new-password"
                minLength={8}
                maxLength={200}
                required
              />
            </label>
          </div>
        )}

        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="source-import-actions">
          <button type="button" className="btn-primary" onClick={() => void startImport()}>
            <Upload size={15} aria-hidden="true" />
            {scope === 'empty' ? 'Importar espacio' : 'Importar en este espacio'}
          </button>
          <button type="button" className="btn-ghost" onClick={resetAll}>
            Elegir otro archivo
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="source-import">
      {scope === 'workspace' && (
        <div className="source-import-intro">
          <h3>Importar desde Slack o Discord</h3>
          <p>
            Sube una exportación y revísala antes de importar. Se añaden canales, mensajes, hilos,
            reacciones y archivos al espacio actual; los usuarios importados quedan como miembros
            sin acceso hasta que les invites.
          </p>
        </div>
      )}

      {!fixedProvider && (
        <div
          className="source-import-providers"
          role="tablist"
          aria-label="Origen de la exportación"
        >
          <button
            type="button"
            role="tab"
            aria-selected={provider === 'slack'}
            className={provider === 'slack' ? 'is-active' : ''}
            onClick={() => switchProvider('slack')}
          >
            <strong>Slack</strong>
            <span>ZIP de exportación estándar</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={provider === 'discord'}
            className={provider === 'discord' ? 'is-active' : ''}
            onClick={() => switchProvider('discord')}
          >
            <strong>Discord</strong>
            <span>ZIP o JSON de DiscordChatExporter</span>
          </button>
        </div>
      )}

      <label className="field source-import-file-field">
        <span>
          {provider === 'slack'
            ? 'Exportación de Slack (.zip)'
            : 'Exportación de DiscordChatExporter (.zip o .json)'}
        </span>
        <input
          key={provider}
          type="file"
          accept={accept}
          multiple={provider === 'discord'}
          onChange={onFilesChange}
          disabled={stage !== 'pick'}
        />
      </label>
      <p className="source-import-note">
        {provider === 'slack'
          ? 'Un único ZIP con canales, usuarios y mensajes. Si incluye archivos en files/, también se importan.'
          : 'Un ZIP con los JSON y su carpeta _Files, o varios JSON sueltos. Los adjuntos enlazados a Discord no se descargan.'}{' '}
        Máximo 512 MB y 200 archivos.
      </p>

      {files.length > 0 && (
        <ul className="source-import-selected">
          {files.map((file) => (
            <li key={`${file.name}-${file.size}-${file.lastModified}`}>
              <FileText size={15} aria-hidden="true" />
              <span className="source-import-file-name">{file.name}</span>
              <span className="source-import-file-meta">{formatBytes(file.size)}</span>
              <button
                type="button"
                className="source-import-remove"
                onClick={() => removeFile(file)}
                aria-label={`Quitar ${file.name}`}
                disabled={stage !== 'pick'}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {fileError && (
        <div className="form-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{fileError}</span>
        </div>
      )}
      {error && (
        <div className="form-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="source-import-actions">
        <button
          type="button"
          className="btn-primary"
          onClick={() => void startAnalysis()}
          disabled={files.length === 0 || Boolean(fileError)}
        >
          <Upload size={15} aria-hidden="true" />
          {files.length > 1 ? 'Analizar archivos' : 'Analizar archivo'}
        </button>
      </div>

      <div className="source-import-info">
        <ShieldCheck size={16} aria-hidden="true" />
        <p>
          Solo se leen los archivos que subes: no se conecta con Slack ni con Discord. No se
          importan tokens, contraseñas, integraciones ni bots activos.
        </p>
      </div>
    </div>
  )
}
