import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  FILE_MAX_BYTES,
  type SourceImportAnalysis,
  type SourceImportJobStatus,
  type SourceImportPhase,
  type SourceImportProgress,
  type SourceImportProvider,
  type SourceImportResult,
} from '@nexo/shared'
import { logWorkspaceAudit } from './audit.js'
import type { AppConfig } from './config.js'
import { all, type Db, get, run, tx } from './db.js'
import { HttpError } from './errors.js'
import { seedRolesForWorkspaceMembers } from './permissions.js'
import type { RealtimeHub } from './realtime.js'
import { hashPassword, pickAvatarColor } from './security.js'
import { parseDiscordSource } from './source-import-discord.js'
import {
  IMPORTED_PASSWORD_HASH,
  type ParsedSource,
  type ParsedSourceChannel,
  type ParsedSourceFile,
  type ParseHooks,
  plural,
  SOURCE_IMPORT_MAX_JSON_BYTES,
  SOURCE_IMPORT_MAX_UNCOMPRESSED_BYTES,
  SOURCE_IMPORT_MAX_ZIP_ENTRIES,
  SourceFormatError,
  SourceImportCancelledError,
  type SourceImportUploadFile,
  stableHash,
  uniqueStrings,
  yieldToEventLoop,
} from './source-import-format.js'
import { parseSlackSource } from './source-import-slack.js'
import { getWorkspaceById } from './store.js'
import { isImportAvailable } from './workspace-import.js'
import { generateInviteCode, normalizeChannelName, slugifyWorkspace } from './workspace-service.js'
import { openZipFile, ZipFormatError } from './zip.js'

const PROVIDER_LABELS: Record<SourceImportProvider, string> = {
  slack: 'Slack',
  discord: 'Discord',
}

export type SourceImportScope =
  { kind: 'empty' } | { kind: 'workspace'; workspaceId: string; analyzedBy: string }

interface ImportJob {
  id: string
  provider: SourceImportProvider
  scope: SourceImportScope
  uploadDir: string
  uploadFiles: SourceImportUploadFile[]
  analysis: SourceImportAnalysis
  status: 'ready' | 'running' | 'completed' | 'failed' | 'cancelled'
  progress: SourceImportProgress
  cancelRequested: boolean
  result?: SourceImportResult
  error?: string
  cleanupTimer?: ReturnType<typeof setTimeout>
}

export interface SourceImportManagerDeps {
  db: Db
  config: AppConfig
  hub: RealtimeHub
  now: () => Date
}

export interface StartEmptySourceImportInput {
  name: string
  email: string
  password: string
}

export interface SourceImportStartOutcome {
  result: SourceImportResult
  ownerUserId?: string
}

function initialProgress(): SourceImportProgress {
  return {
    phase: 'queued',
    label: 'Listo para importar',
    processed: 0,
    total: 0,
    percent: 0,
  }
}

function cancelledProgress(previous: SourceImportProgress): SourceImportProgress {
  return {
    phase: 'cancelled',
    label: 'Importación cancelada',
    processed: previous.processed,
    total: previous.total,
    percent: previous.percent,
  }
}

function mapError(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  if (error instanceof SourceFormatError) {
    return new HttpError(400, error.message, 'INVALID_SOURCE')
  }
  return new HttpError(
    500,
    'No se pudo completar la importación. Inténtalo de nuevo.',
    'IMPORT_FAILED',
  )
}

function snapshot(job: ImportJob): SourceImportJobStatus {
  return {
    jobId: job.id,
    provider: job.provider,
    scope: job.scope.kind,
    status: job.status,
    analysis: {
      ...job.analysis,
      warnings: job.analysis.warnings.map((warning) => ({ ...warning })),
      fileSamples: job.analysis.fileSamples.map((file) => ({ ...file })),
    },
    progress: { ...job.progress },
    ...(job.result
      ? { result: { ...job.result, warnings: job.result.warnings.map((w) => ({ ...w })) } }
      : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

function skipReasonLabel(reason: string | null): string | null {
  switch (reason) {
    case 'missing':
      return 'No está en la subida'
    case 'external':
      return 'Enlace externo, no se descarga'
    case 'size':
      return 'Supera los 10 MB por archivo'
    case 'limit':
      return 'Límite de archivos alcanzado'
    case null:
      return null
    default:
      return 'No incluido'
  }
}

function sourceFiles(parsed: ParsedSource): ParsedSourceFile[] {
  const files: ParsedSourceFile[] = []
  for (const channel of parsed.channels) {
    for (const message of channel.messages) files.push(...message.files)
  }
  return files
}

function summarize(parsed: ParsedSource): SourceImportAnalysis {
  const files = sourceFiles(parsed)
  const included = files.filter((file) => file.included).length
  const fileSamples = files.slice(0, 8).map((file) => ({
    name: file.name,
    size: file.size > 0 ? file.size : null,
    included: file.included,
    reason: skipReasonLabel(file.skipReason),
  }))
  let messages = 0
  for (const channel of parsed.channels) messages += channel.messages.length
  return {
    provider: parsed.provider,
    sourceName: parsed.sourceName,
    workspaceName: parsed.workspaceName,
    users: parsed.users.length,
    channels: parsed.channels.length,
    messages,
    threads: parsed.threads,
    reactions: parsed.reactions,
    files: included,
    filesReferenced: files.length,
    filesSkipped: files.length - included,
    skippedMessages: parsed.skippedMessages,
    fileSamples,
    warnings: parsed.warnings.list(),
  }
}

async function loadParsedSource(
  provider: SourceImportProvider,
  files: SourceImportUploadFile[],
  hooks?: ParseHooks,
): Promise<ParsedSource> {
  if (provider === 'slack') return parseSlackSource(files, hooks)
  return parseDiscordSource(files, hooks)
}

function normalizeWorkspaceName(raw: string, provider: SourceImportProvider): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 60)
  if (cleaned.length >= 2) return cleaned
  return `Espacio importado de ${PROVIDER_LABELS[provider]}`
}

function placeholderEmail(provider: SourceImportProvider, name: string, key: string): string {
  const domain = provider === 'slack' ? 'slack.importado.local' : 'discord.importado.local'
  const base = name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 36)
  return `${base || `usuario.${stableHash(key).slice(0, 6)}`}@${domain}`
}

function uniquePlaceholderEmail(
  provider: SourceImportProvider,
  name: string,
  key: string,
  usedEmails: Set<string>,
): string {
  const baseEmail = placeholderEmail(provider, name, key)
  if (!usedEmails.has(baseEmail)) return baseEmail
  const at = baseEmail.lastIndexOf('@')
  const local = baseEmail.slice(0, at)
  const domain = baseEmail.slice(at)
  let counter = 2
  while (usedEmails.has(`${local}.${counter}${domain}`)) counter += 1
  return `${local}.${counter}${domain}`
}

function uniqueChannelName(
  rawName: string,
  takenNames: Set<string>,
): { name: string; renamed: boolean } {
  const normalized = normalizeChannelName(rawName)
  const baseRaw = normalized.length >= 2 ? normalized : 'canal'
  const base = baseRaw.slice(0, 40)
  let candidate = base
  let counter = 2
  let renamed = false
  while (takenNames.has(candidate.toLowerCase())) {
    const suffix = `-${counter}`
    candidate = `${base.slice(0, Math.max(2, 40 - suffix.length))}${suffix}`
    counter += 1
    renamed = true
  }
  takenNames.add(candidate.toLowerCase())
  return { name: candidate, renamed }
}

interface UserRowPlan {
  id: string
  email: string
  name: string
  title: string
  passwordHash: string
  fromSource: boolean
}

interface ChannelPlan {
  source: ParsedSourceChannel
  id: string
  name: string
  kind: 'public' | 'private' | 'dm'
  dmKey: string | null
  dmGroup: boolean
  description: string
  creatorId: string
  createdAt: string
  memberIds: string[]
}

export class SourceImportManager {
  private readonly db: Db
  private readonly config: AppConfig
  private readonly hub: RealtimeHub
  private readonly now: () => Date
  private readonly jobs = new Map<string, ImportJob>()
  private runningJobId: string | null = null

  constructor(deps: SourceImportManagerDeps) {
    this.db = deps.db
    this.config = deps.config
    this.hub = deps.hub
    this.now = deps.now
  }

  async analyze(
    scope: SourceImportScope,
    provider: SourceImportProvider,
    uploadDir: string,
    files: SourceImportUploadFile[],
  ): Promise<SourceImportJobStatus> {
    try {
      const parsed = await loadParsedSource(provider, files, {
        nowIso: this.now().toISOString(),
      })
      const analysis = summarize(parsed)
      const job: ImportJob = {
        id: randomUUID(),
        provider,
        scope,
        uploadDir,
        uploadFiles: files,
        analysis,
        status: 'ready',
        progress: initialProgress(),
        cancelRequested: false,
      }
      this.jobs.set(job.id, job)
      this.pruneOldJobs()
      this.scheduleExpiry(job.id, 30 * 60 * 1000)
      return snapshot(job)
    } catch (error) {
      await fs.rm(uploadDir, { recursive: true, force: true }).catch(() => undefined)
      throw mapError(error)
    }
  }

  jobScope(jobId: string): SourceImportScope | null {
    const job = this.jobs.get(jobId)
    return job ? job.scope : null
  }

  getStatus(jobId: string): SourceImportJobStatus | null {
    const job = this.jobs.get(jobId)
    return job ? snapshot(job) : null
  }

  async cancel(jobId: string): Promise<{ cancelled: true }> {
    const job = this.jobs.get(jobId)
    if (!job) {
      throw new HttpError(404, 'La importación no existe o ha caducado.', 'JOB_NOT_FOUND')
    }
    if (job.status === 'running') {
      job.cancelRequested = true
      return { cancelled: true }
    }
    if (job.status === 'ready') {
      job.status = 'cancelled'
      job.progress = cancelledProgress(job.progress)
      await fs.rm(job.uploadDir, { recursive: true, force: true }).catch(() => undefined)
      this.scheduleDelete(job.id, 60_000)
      return { cancelled: true }
    }
    if (job.status === 'cancelled') return { cancelled: true }
    throw new HttpError(409, 'La importación ya ha terminado.', 'JOB_FINISHED')
  }

  async startEmpty(
    jobId: string,
    input: StartEmptySourceImportInput,
  ): Promise<SourceImportStartOutcome> {
    const job = this.requireJob(jobId)
    if (job.scope.kind !== 'empty') {
      throw new HttpError(
        409,
        'Esta importación pertenece a un espacio existente.',
        'JOB_SCOPE_MISMATCH',
      )
    }
    if (!isImportAvailable(this.db)) {
      throw new HttpError(
        409,
        'Solo se puede importar en una instalación vacía, sin usuarios ni espacios.',
        'NOT_EMPTY',
      )
    }
    return this.execute(job, {
      mode: 'empty',
      ownerName: input.name.trim(),
      ownerEmail: input.email.trim().toLowerCase(),
      ownerPassword: input.password,
    })
  }

  async startWorkspace(
    jobId: string,
    actor: { id: string; name: string },
  ): Promise<SourceImportStartOutcome> {
    const job = this.requireJob(jobId)
    if (job.scope.kind !== 'workspace') {
      throw new HttpError(
        409,
        'Esta importación pertenece a una instalación vacía.',
        'JOB_SCOPE_MISMATCH',
      )
    }
    return this.execute(job, {
      mode: 'workspace',
      workspaceId: job.scope.workspaceId,
      actorId: actor.id,
      actorName: actor.name,
    })
  }

  private requireJob(jobId: string): ImportJob {
    const job = this.jobs.get(jobId)
    if (!job) {
      throw new HttpError(404, 'La importación no existe o ha caducado.', 'JOB_NOT_FOUND')
    }
    return job
  }

  private async execute(
    job: ImportJob,
    mode:
      | { mode: 'empty'; ownerName: string; ownerEmail: string; ownerPassword: string }
      | { mode: 'workspace'; workspaceId: string; actorId: string; actorName: string },
  ): Promise<SourceImportStartOutcome> {
    if (job.status !== 'ready') {
      if (job.status === 'running') {
        throw new HttpError(409, 'La importación ya está en marcha.', 'JOB_RUNNING')
      }
      throw new HttpError(
        409,
        'Esta importación ya no está disponible. Analiza el archivo de nuevo.',
        'JOB_NOT_READY',
      )
    }
    if (this.runningJobId) {
      throw new HttpError(
        409,
        'Ya hay una importación en curso. Espera a que termine.',
        'IMPORT_IN_PROGRESS',
      )
    }

    this.runningJobId = job.id
    job.status = 'running'
    job.cancelRequested = false
    job.error = undefined
    job.progress = {
      phase: 'reading',
      label: 'Preparando la importación…',
      processed: 0,
      total: 0,
      percent: 3,
    }

    const createdUploads: string[] = []
    let committed = false

    const setProgress = (
      phase: SourceImportPhase,
      label: string,
      processed: number,
      total: number,
      percent: number,
    ): void => {
      job.progress = {
        phase,
        label,
        processed,
        total,
        percent: Math.max(0, Math.min(100, Math.round(percent))),
      }
    }

    const assertNotCancelled = (): void => {
      if (job.cancelRequested) throw new SourceImportCancelledError()
    }

    try {
      let currentLabel = 'Leyendo la exportación…'
      const hooks: ParseHooks = {
        checkCancelled: assertNotCancelled,
        nowIso: this.now().toISOString(),
        onPhase: (phase, label) => {
          currentLabel = label
          setProgress(phase, label, 0, 0, phase === 'reading' ? 5 : 30)
        },
        onProgress: (phase, processed, total) => {
          const ratio = total > 0 ? Math.min(1, processed / total) : 0
          if (phase === 'reading') {
            setProgress('reading', currentLabel, processed, total, 5 + ratio * 25)
          } else {
            setProgress('converting', currentLabel, processed, total, 30 + ratio * 40)
          }
        },
      }
      const parsed = await loadParsedSource(job.provider, job.uploadFiles, hooks)
      assertNotCancelled()

      const files = sourceFiles(parsed)
      const includedFiles = files.filter((file) => file.included)
      setProgress(
        'files',
        includedFiles.length > 0 ? 'Guardando archivos adjuntos…' : 'Preparando el guardado…',
        0,
        includedFiles.length,
        70,
      )

      if (includedFiles.length > 0) {
        const upload = job.uploadFiles[0]
        if (!upload || !/\.zip$/i.test(upload.originalName)) {
          throw new SourceFormatError('No se encontró el ZIP que contenía los archivos adjuntos.')
        }
        let archive: Awaited<ReturnType<typeof openZipFile>>
        try {
          archive = await openZipFile(upload.diskPath, {
            maxEntries: SOURCE_IMPORT_MAX_ZIP_ENTRIES,
            maxEntryUncompressed: Math.max(SOURCE_IMPORT_MAX_JSON_BYTES, FILE_MAX_BYTES),
            maxTotalUncompressed: SOURCE_IMPORT_MAX_UNCOMPRESSED_BYTES,
          })
        } catch (error) {
          if (error instanceof ZipFormatError) throw new SourceFormatError(error.message)
          throw error
        }
        try {
          await fs.mkdir(this.config.uploadsDir, { recursive: true })
          let processedFiles = 0
          for (const file of includedFiles) {
            assertNotCancelled()
            if (!file.archivePath) {
              throw new SourceFormatError(`No se encontró el archivo adjunto «${file.name}».`)
            }
            let data: Buffer
            try {
              data = await archive.extract(file.archivePath)
            } catch (error) {
              if (error instanceof ZipFormatError) throw new SourceFormatError(error.message)
              throw error
            }
            if (data.length > FILE_MAX_BYTES) {
              throw new SourceFormatError(
                `El archivo «${file.name}» supera el límite de 10 MB por archivo.`,
              )
            }
            const storageKey = randomUUID()
            const target = path.join(this.config.uploadsDir, storageKey)
            await fs.writeFile(target, data, { flag: 'wx' })
            createdUploads.push(target)
            file.storageKey = storageKey
            file.size = data.length
            processedFiles += 1
            const ratio = processedFiles / includedFiles.length
            setProgress(
              'files',
              'Guardando archivos adjuntos…',
              processedFiles,
              includedFiles.length,
              70 + ratio * 20,
            )
            await yieldToEventLoop(hooks)
          }
        } finally {
          await archive.close().catch(() => undefined)
        }
      }

      assertNotCancelled()
      setProgress('saving', 'Guardando canales, mensajes y usuarios…', 0, 0, 92)

      const outcome = tx(this.db, () => this.writeWorkspaceData(parsed, files, job, mode))
      committed = true

      const result = outcome.result
      job.status = 'completed'
      job.result = result
      job.progress = {
        phase: 'done',
        label: 'Importación completada',
        processed: 0,
        total: 0,
        percent: 100,
      }
      try {
        this.hub.emitToWorkspace(result.workspaceId, { type: 'workspace.refresh' })
      } catch {
        // La importación ya está guardada; un aviso en tiempo real fallido no debe revertirla.
      }
      return { result, ownerUserId: outcome.ownerUserId }
    } catch (error) {
      if (!committed) {
        for (const target of createdUploads) {
          await fs.rm(target, { force: true }).catch(() => undefined)
        }
      }
      if (error instanceof SourceImportCancelledError) {
        job.status = 'cancelled'
        job.progress = cancelledProgress(job.progress)
        job.error = undefined
        throw new HttpError(
          409,
          'Importación cancelada. No se añadió nada al espacio.',
          'IMPORT_CANCELLED',
        )
      }
      const mapped = mapError(error)
      job.status = 'failed'
      job.error = mapped.message
      job.progress = {
        ...job.progress,
        label: 'No se pudo completar la importación',
      }
      throw mapped
    } finally {
      this.runningJobId = null
      await fs.rm(job.uploadDir, { recursive: true, force: true }).catch(() => undefined)
      this.scheduleDelete(job.id, 120_000)
    }
  }

  private writeWorkspaceData(
    parsed: ParsedSource,
    files: ParsedSourceFile[],
    job: ImportJob,
    mode:
      | { mode: 'empty'; ownerName: string; ownerEmail: string; ownerPassword: string }
      | { mode: 'workspace'; workspaceId: string; actorId: string; actorName: string },
  ): { result: SourceImportResult; ownerUserId?: string } {
    const db = this.db
    const nowIso = this.now().toISOString()
    const providerLabel = PROVIDER_LABELS[job.provider]

    let workspaceId: string
    let workspaceName: string
    let actorId: string
    let actorName: string
    let ownerUserId: string | undefined

    if (mode.mode === 'empty') {
      if (!isImportAvailable(db)) {
        throw new HttpError(
          409,
          'Solo se puede importar en una instalación vacía, sin usuarios ni espacios.',
          'NOT_EMPTY',
        )
      }
      workspaceId = randomUUID()
      workspaceName = normalizeWorkspaceName(parsed.workspaceName, job.provider)
      actorId = ''
      actorName = mode.ownerName
    } else {
      const workspace = getWorkspaceById(db, mode.workspaceId)
      if (!workspace) throw new HttpError(404, 'Espacio no encontrado.')
      const actorMembership = get<{ role: string }>(
        db,
        'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?',
        mode.workspaceId,
        mode.actorId,
      )
      if (
        !actorMembership ||
        (actorMembership.role !== 'owner' && actorMembership.role !== 'admin')
      ) {
        throw new HttpError(403, 'Solo los administradores pueden hacer esto.')
      }
      workspaceId = workspace.id
      workspaceName = workspace.name
      actorId = mode.actorId
      actorName = mode.actorName
    }

    const existingEmails = new Map<string, string>()
    for (const row of all<{ id: string; email: string }>(db, 'SELECT id, email FROM users')) {
      existingEmails.set(row.email.toLowerCase(), row.id)
    }
    const usedEmails = new Set(existingEmails.keys())
    const userMap = new Map<string, string>()
    const newUserRows: UserRowPlan[] = []
    const ownerEmail = mode.mode === 'empty' ? mode.ownerEmail : null
    const ownerPasswordHash = mode.mode === 'empty' ? hashPassword(mode.ownerPassword) : null
    let ownerMatchedSource = false
    const mappedLocalIds = new Set<string>()

    for (const sourceUser of parsed.users) {
      const email = sourceUser.email ? sourceUser.email.toLowerCase() : null
      if (email && existingEmails.has(email)) {
        const localId = existingEmails.get(email) as string
        userMap.set(sourceUser.key, localId)
        mappedLocalIds.add(localId)
        continue
      }
      let finalEmail = email
      if (!finalEmail) {
        finalEmail = uniquePlaceholderEmail(
          job.provider,
          sourceUser.name,
          sourceUser.key,
          usedEmails,
        )
      }
      if (usedEmails.has(finalEmail) && !email) {
        finalEmail = uniquePlaceholderEmail(
          job.provider,
          sourceUser.name,
          sourceUser.key,
          usedEmails,
        )
      }
      const id = randomUUID()
      const isOwnerCandidate =
        mode.mode === 'empty' && Boolean(ownerEmail) && email === ownerEmail && !ownerMatchedSource
      if (isOwnerCandidate) ownerMatchedSource = true
      if (isOwnerCandidate) ownerUserId = id
      const passwordHash = isOwnerCandidate ? (ownerPasswordHash as string) : IMPORTED_PASSWORD_HASH
      newUserRows.push({
        id,
        email: finalEmail,
        name: sourceUser.name.slice(0, 60) || 'Usuario importado',
        title: sourceUser.title.slice(0, 80),
        passwordHash,
        fromSource: true,
      })
      usedEmails.add(finalEmail)
      existingEmails.set(finalEmail, id)
      userMap.set(sourceUser.key, id)
      mappedLocalIds.add(id)
    }

    if (mode.mode === 'empty' && !ownerUserId) {
      const email = mode.ownerEmail
      if (usedEmails.has(email)) {
        throw new HttpError(400, 'Ese correo ya está en uso en la importación.', 'EMAIL_IN_USE')
      }
      const id = randomUUID()
      const passwordHash = ownerPasswordHash as string
      newUserRows.push({
        id,
        email,
        name: mode.ownerName.slice(0, 60) || 'Propietario',
        title: '',
        passwordHash,
        fromSource: false,
      })
      ownerUserId = id
      usedEmails.add(email)
      existingEmails.set(email, id)
    }
    if (mode.mode === 'empty') actorId = ownerUserId as string
    actorName =
      mode.mode === 'empty'
        ? (newUserRows.find((row) => row.id === ownerUserId)?.name ?? mode.ownerName)
        : mode.actorName

    for (const row of newUserRows) {
      run(
        db,
        `INSERT INTO users
           (id, email, name, title, bio, status_emoji, status_text, avatar_color, password_hash, is_agent, created_at)
         VALUES (?, ?, ?, ?, '', '', '', ?, ?, 0, ?)`,
        row.id,
        row.email,
        row.name,
        row.title,
        pickAvatarColor(row.email),
        row.passwordHash,
        nowIso,
      )
    }

    if (mode.mode === 'empty') {
      const ownerId = ownerUserId
      if (!ownerId) throw new HttpError(500, 'No se pudo preparar la cuenta de propietario.')
      const slug = slugifyWorkspace(workspaceName)
      let inviteCode = generateInviteCode()
      let attempts = 0
      while (
        get(db, 'SELECT id FROM workspaces WHERE invite_code = ?', inviteCode) &&
        attempts < 6
      ) {
        inviteCode = generateInviteCode()
        attempts += 1
      }
      run(
        db,
        `INSERT INTO workspaces
           (id, name, slug, description, invite_code, created_by, created_at, color,
            allow_member_channel_creation, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '#2f8f7a', 1, ?)`,
        workspaceId,
        workspaceName,
        slug,
        `Importado desde ${providerLabel}.`,
        inviteCode,
        ownerId,
        nowIso,
        nowIso,
      )
      run(
        db,
        `INSERT INTO workspace_invites
           (id, workspace_id, code, label, created_by, expires_at, max_uses, uses, revoked_at, revoked_by, created_at, last_used_at)
         VALUES (?, ?, ?, 'Enlace general', ?, NULL, NULL, 0, NULL, NULL, ?, NULL)`,
        randomUUID(),
        workspaceId,
        inviteCode,
        ownerId,
        nowIso,
      )
      run(
        db,
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         VALUES (?, ?, 'owner', ?)`,
        workspaceId,
        ownerId,
        nowIso,
      )
    }

    for (const localId of mappedLocalIds) {
      if (mode.mode === 'empty' && localId === ownerUserId) continue
      run(
        db,
        `INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, joined_at)
         VALUES (?, ?, 'member', ?)`,
        workspaceId,
        localId,
        nowIso,
      )
    }
    seedRolesForWorkspaceMembers(db, workspaceId, nowIso)

    const takenNames = new Set(
      all<{ name: string }>(
        db,
        `SELECT lower(name) AS name FROM channels WHERE workspace_id = ? AND kind != 'dm'`,
        workspaceId,
      ).map((row) => row.name),
    )
    const takenDmKeys = new Set(
      all<{ dm_key: string }>(db, 'SELECT dm_key FROM channels WHERE dm_key IS NOT NULL').map(
        (row) => row.dm_key,
      ),
    )

    let channelsImported = 0
    let messagesImported = 0
    let reactionsImported = 0
    let filesImported = 0
    let renamedChannels = 0
    const channelPlans: ChannelPlan[] = []

    for (const channel of parsed.channels) {
      const mappedMembers = uniqueStrings(
        channel.memberKeys
          .map((key) => userMap.get(key))
          .filter((value): value is string => Boolean(value)),
      )
      let creatorId = (channel.creatorKey && userMap.get(channel.creatorKey)) || actorId
      const memberIds = [...mappedMembers]
      if (channel.kind === 'dm') {
        if (memberIds.length === 0) memberIds.push(actorId)
      } else if (!memberIds.includes(actorId)) {
        memberIds.push(actorId)
      }
      const uniqueMembers = uniqueStrings(memberIds)
      const dmGroup =
        channel.kind === 'dm' && (channel.dmGroup === true || uniqueMembers.length > 2)
      if (dmGroup && !uniqueMembers.includes(creatorId)) {
        creatorId = uniqueMembers[0] ?? actorId
      }
      let name = ''
      let dmKey: string | null = null
      if (channel.kind === 'dm' && !dmGroup) {
        const baseKey = uniqueMembers.slice().sort().join(':')
        let candidate = baseKey
        if (takenDmKeys.has(candidate)) {
          candidate = `${baseKey}:${stableHash(channel.sourceKey)}`
          let counter = 2
          while (takenDmKeys.has(candidate)) {
            candidate = `${baseKey}:${stableHash(channel.sourceKey)}${counter}`
            counter += 1
          }
        }
        takenDmKeys.add(candidate)
        dmKey = candidate
      } else {
        const unique = uniqueChannelName(channel.name, takenNames)
        name = unique.name
        if (unique.renamed) renamedChannels += 1
      }
      const parsedDate = Date.parse(channel.createdAt)
      const createdAt = Number.isNaN(parsedDate) ? nowIso : new Date(parsedDate).toISOString()
      channelPlans.push({
        source: channel,
        id: randomUUID(),
        name,
        kind: channel.kind,
        dmKey,
        dmGroup,
        description: channel.description.slice(0, 160),
        creatorId,
        createdAt,
        memberIds: uniqueMembers,
      })
    }

    if (mode.mode === 'empty' && channelPlans.length === 0) {
      const generalId = randomUUID()
      const general = uniqueChannelName('general', takenNames)
      channelPlans.push({
        source: {
          sourceKey: 'fallback:general',
          name: 'general',
          kind: 'public',
          description: 'El punto de encuentro de todo el equipo.',
          createdAt: nowIso,
          creatorKey: null,
          memberKeys: [],
          messages: [],
        },
        id: generalId,
        name: general.name,
        kind: 'public',
        dmKey: null,
        dmGroup: false,
        description: 'El punto de encuentro de todo el equipo.',
        creatorId: actorId,
        createdAt: nowIso,
        memberIds: [actorId],
      })
      parsed.warnings.add(
        'fallback_general',
        1,
        () => 'La exportación no contenía canales; se creó #general para el espacio.',
      )
    }

    if (renamedChannels > 0) {
      parsed.warnings.add(
        'renamed_channels',
        renamedChannels,
        (count) =>
          `Se ${count === 1 ? 'renombró' : 'renombraron'} ${plural(count, 'canal para evitar nombres duplicados o no válidos en el espacio', 'canales para evitar nombres duplicados o no válidos en el espacio')}.`,
      )
    }

    for (const plan of channelPlans) {
      const messageCount = plan.source.messages.length
      run(
        db,
        `INSERT INTO channels
           (id, workspace_id, name, description, kind, dm_key, dm_group, created_by, last_seq, created_at,
            channel_type, post_permission, archived_at, archived_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'chat', 'everyone', NULL, NULL)`,
        plan.id,
        workspaceId,
        plan.name,
        plan.description,
        plan.kind,
        plan.dmKey,
        plan.dmGroup ? 1 : 0,
        plan.creatorId,
        messageCount,
        plan.createdAt,
      )
      channelsImported += 1
      for (const memberId of plan.memberIds) {
        const role =
          plan.kind === 'dm'
            ? plan.dmGroup && memberId === plan.creatorId
              ? 'owner'
              : 'member'
            : memberId === plan.creatorId
              ? 'owner'
              : memberId === actorId
                ? 'admin'
                : 'member'
        run(
          db,
          `INSERT OR IGNORE INTO channel_members (channel_id, user_id, role, last_read_seq, joined_at)
           VALUES (?, ?, ?, ?, ?)`,
          plan.id,
          memberId,
          role,
          messageCount,
          nowIso,
        )
      }
    }
    run(
      db,
      `INSERT OR IGNORE INTO channel_access_users (channel_id, user_id)
       SELECT cm.channel_id, cm.user_id FROM channel_members cm
       JOIN channels c ON c.id = cm.channel_id
       WHERE c.workspace_id = ? AND c.kind = 'private'`,
      workspaceId,
    )

    for (const plan of channelPlans) {
      const messages = plan.source.messages
      const localIds = new Map<string, string>()
      const seqByKey = new Map<string, number>()
      messages.forEach((message, index) => {
        localIds.set(message.sourceKey, randomUUID())
        seqByKey.set(message.sourceKey, index + 1)
      })
      const inserted = new Set<string>()
      const remaining = new Map(messages.map((message) => [message.sourceKey, message]))
      let guard = 0
      while (remaining.size > 0 && guard <= messages.length + 1) {
        guard += 1
        let progressed = false
        for (const message of messages) {
          if (!remaining.has(message.sourceKey)) continue
          if (message.parentKey && !inserted.has(message.parentKey)) continue
          const localId = localIds.get(message.sourceKey) as string
          const parentId =
            message.parentKey && localIds.has(message.parentKey)
              ? (localIds.get(message.parentKey) as string)
              : null
          const authorId = userMap.get(message.authorKey) ?? plan.creatorId ?? actorId
          const seq = seqByKey.get(message.sourceKey) ?? 1
          run(
            db,
            `INSERT INTO messages
               (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq,
                created_at, edited_at, deleted_at, embed_type, embed_id)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, NULL)`,
            localId,
            plan.id,
            workspaceId,
            authorId,
            parentId,
            message.content,
            seq,
            message.createdAt,
            message.editedAt,
          )
          inserted.add(message.sourceKey)
          remaining.delete(message.sourceKey)
          messagesImported += 1
          progressed = true

          const seenReactions = new Set<string>()
          for (const reaction of message.reactions) {
            for (const userKey of reaction.userKeys) {
              const reactionUserId = userMap.get(userKey) ?? authorId
              const dedupeKey = `${reactionUserId}:${reaction.emoji}`
              if (seenReactions.has(dedupeKey)) continue
              seenReactions.add(dedupeKey)
              run(
                db,
                `INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_at)
                 VALUES (?, ?, ?, ?)`,
                localId,
                reactionUserId,
                reaction.emoji.slice(0, 64),
                message.createdAt,
              )
              reactionsImported += 1
            }
          }

          for (const file of message.files) {
            if (!file.included || !file.storageKey) continue
            run(
              db,
              `INSERT INTO files
                 (id, workspace_id, channel_id, message_id, uploader_id, name, mime, size, storage_key, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              randomUUID(),
              workspaceId,
              plan.id,
              localId,
              authorId,
              file.name.slice(0, 180),
              file.mime.slice(0, 120),
              file.size,
              file.storageKey,
              message.createdAt,
            )
            filesImported += 1
          }
        }
        if (!progressed) {
          // Ciclo inesperado en los hilos: se importan como mensajes raíz para no perder contenido.
          for (const [key, message] of [...remaining.entries()]) {
            const localId = localIds.get(key) as string
            const authorId = userMap.get(message.authorKey) ?? plan.creatorId ?? actorId
            const seq = seqByKey.get(message.sourceKey) ?? 1
            run(
              db,
              `INSERT INTO messages
                 (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq,
                  created_at, edited_at, deleted_at, embed_type, embed_id)
               VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, NULL, NULL, NULL)`,
              localId,
              plan.id,
              workspaceId,
              authorId,
              message.content,
              seq,
              message.createdAt,
              message.editedAt,
            )
            remaining.delete(key)
            messagesImported += 1
          }
        }
      }
    }

    const filesReferenced = files.length
    const filesSkipped = filesReferenced - files.filter((file) => file.included).length
    const users = mappedLocalIds.size
    const usersCreated = newUserRows.filter((row) => row.fromSource).length

    logWorkspaceAudit(
      db,
      {
        workspaceId,
        actorId,
        actorName,
        type: 'workspace.imported',
        summary:
          mode.mode === 'empty'
            ? `Importó el espacio «${workspaceName}» desde ${providerLabel} (${channelsImported} canales, ${messagesImported} mensajes).`
            : `Importó contenido desde ${providerLabel} al espacio (${channelsImported} canales, ${messagesImported} mensajes, ${filesImported} archivos).`,
        data: {
          provider: job.provider,
          users,
          usersCreated,
          channels: channelsImported,
          messages: messagesImported,
          files: filesImported,
          filesSkipped,
          reactions: reactionsImported,
          skippedMessages: parsed.skippedMessages,
        },
      },
      nowIso,
    )

    const result: SourceImportResult = {
      provider: job.provider,
      workspaceId,
      workspaceName,
      users,
      usersCreated,
      channels: channelsImported,
      messages: messagesImported,
      threads: parsed.threads,
      reactions: reactionsImported,
      files: filesImported,
      filesSkipped,
      skippedMessages: parsed.skippedMessages,
      warnings: parsed.warnings.list(),
    }
    return { result, ownerUserId: mode.mode === 'empty' ? ownerUserId : undefined }
  }

  private scheduleExpiry(jobId: string, delayMs: number): void {
    const job = this.jobs.get(jobId)
    if (!job) return
    if (job.cleanupTimer) clearTimeout(job.cleanupTimer)
    const timer = setTimeout(() => {
      const current = this.jobs.get(jobId)
      if (!current || current.status === 'running') return
      void fs.rm(current.uploadDir, { recursive: true, force: true }).catch(() => undefined)
      if (current.status === 'ready') {
        current.status = 'cancelled'
        current.progress = cancelledProgress(current.progress)
      }
      this.jobs.delete(jobId)
    }, delayMs)
    timer.unref?.()
    job.cleanupTimer = timer
  }

  private scheduleDelete(jobId: string, delayMs: number): void {
    const job = this.jobs.get(jobId)
    if (!job) return
    if (job.cleanupTimer) clearTimeout(job.cleanupTimer)
    const timer = setTimeout(() => {
      this.jobs.delete(jobId)
    }, delayMs)
    timer.unref?.()
    job.cleanupTimer = timer
  }

  private pruneOldJobs(): void {
    if (this.jobs.size < 20) return
    const removable = [...this.jobs.values()]
      .filter(
        (job) =>
          job.status === 'ready' ||
          job.status === 'completed' ||
          job.status === 'failed' ||
          job.status === 'cancelled',
      )
      .sort((a, b) => a.id.localeCompare(b.id))
    while (this.jobs.size >= 20 && removable.length > 0) {
      const job = removable.shift()
      if (!job || job.status === 'running') continue
      if (job.cleanupTimer) clearTimeout(job.cleanupTimer)
      void fs.rm(job.uploadDir, { recursive: true, force: true }).catch(() => undefined)
      this.jobs.delete(job.id)
    }
  }

  async close(): Promise<void> {
    for (const job of this.jobs.values()) {
      if (job.cleanupTimer) clearTimeout(job.cleanupTimer)
      await fs.rm(job.uploadDir, { recursive: true, force: true }).catch(() => undefined)
    }
    this.jobs.clear()
  }
}
