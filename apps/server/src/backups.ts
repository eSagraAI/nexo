import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { backup as sqliteBackup } from 'node:sqlite'
import type { BackupRunInfo, BackupRunKind, BackupStatusResponse } from '@nexo/shared'
import type { AppConfig } from './config.js'
import { all, type Db, run } from './db.js'
import { HttpError } from './errors.js'

export const BACKUP_FORMAT = 'nexo-backup'
export const BACKUP_VERSION = 1

export interface BackupManifest {
  format: typeof BACKUP_FORMAT
  version: number
  kind: BackupRunKind | 'pre-restore'
  createdAt: string
  dbFile: string
  uploadsDir: string
  sizeBytes: number
  fileCount: number
}

interface BackupRunRow {
  id: string
  kind: BackupRunKind
  status: 'success' | 'error'
  backup_name: string | null
  created_at: string
  duration_ms: number
  size_bytes: number
  error: string | null
  triggered_by_name: string
}

function isInsideOrEqual(child: string, parent: string): boolean {
  const resolvedChild = path.resolve(child)
  const resolvedParent = path.resolve(parent)
  return (
    resolvedChild === resolvedParent || resolvedChild.startsWith(`${resolvedParent}${path.sep}`)
  )
}

function timestampSlug(iso: string): string {
  return iso.replace(/\D/g, '').slice(0, 17) || String(Date.now())
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

async function allocateBackupDir(
  root: string,
  base: string,
): Promise<{ name: string; dir: string }> {
  let name = base
  let counter = 2
  while (await pathExists(path.join(root, name))) {
    name = `${base}-${counter}`
    counter += 1
  }
  return { name, dir: path.join(root, name) }
}

async function directoryStats(dir: string): Promise<{ sizeBytes: number; fileCount: number }> {
  let sizeBytes = 0
  let fileCount = 0
  try {
    const entries = await fs.readdir(dir)
    for (const entry of entries) {
      const target = path.join(dir, entry)
      const stat = await fs.lstat(target)
      if (stat.isDirectory()) {
        const nested = await directoryStats(target)
        sizeBytes += nested.sizeBytes
        fileCount += nested.fileCount
      } else if (stat.isFile()) {
        sizeBytes += stat.size
        fileCount += 1
      }
    }
  } catch {
    return { sizeBytes, fileCount }
  }
  return { sizeBytes, fileCount }
}

async function copyUploadsForBackup(uploadsDir: string, destination: string): Promise<void> {
  await fs.mkdir(destination, { recursive: true })
  if (!(await pathExists(uploadsDir))) return
  await fs.cp(uploadsDir, destination, { recursive: true, force: true })
}

function mapRun(row: BackupRunRow): BackupRunInfo {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    backupName: row.backup_name,
    createdAt: row.created_at,
    durationMs: row.duration_ms,
    sizeBytes: row.size_bytes,
    error: row.error,
    triggeredByName: row.triggered_by_name,
  }
}

export class BackupManager {
  readonly config: AppConfig
  readonly now: () => Date
  private readonly db: Db
  private running = false

  constructor(db: Db, config: AppConfig, now: () => Date) {
    this.db = db
    this.config = config
    this.now = now
  }

  get isRunning(): boolean {
    return this.running
  }

  status(): BackupStatusResponse {
    const rows = all<BackupRunRow>(
      this.db,
      `SELECT id, kind, status, backup_name, created_at, duration_ms, size_bytes, error, triggered_by_name
       FROM backup_runs
       ORDER BY created_at DESC, rowid DESC
       LIMIT 20`,
    )
    const runs = rows.map(mapRun)
    return {
      last: runs[0] ?? null,
      runs,
      config: {
        directory: this.config.backupDir,
        intervalHours: this.config.backupIntervalHours,
        keep: this.config.backupKeep,
        automatic: this.config.backupIntervalHours > 0,
      },
    }
  }

  lastAutomaticAttemptAt(): Date | null {
    const row = this.db
      .prepare(
        `SELECT created_at FROM backup_runs
         WHERE kind = 'automatic'
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get() as { created_at: string } | undefined
    if (!row) return null
    const parsed = new Date(row.created_at)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }

  private record(input: {
    kind: BackupRunKind
    status: 'success' | 'error'
    backupName: string | null
    createdAt: string
    durationMs: number
    sizeBytes: number
    error: string | null
    actor?: { id: string; name: string } | null
  }): BackupRunInfo {
    const info: BackupRunInfo = {
      id: randomUUID(),
      kind: input.kind,
      status: input.status,
      backupName: input.backupName,
      createdAt: input.createdAt,
      durationMs: input.durationMs,
      sizeBytes: input.sizeBytes,
      error: input.error,
      triggeredByName: input.actor?.name ?? 'Sistema',
    }
    try {
      run(
        this.db,
        `INSERT INTO backup_runs
           (id, kind, status, backup_name, created_at, duration_ms, size_bytes, error, triggered_by, triggered_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        info.id,
        info.kind,
        info.status,
        info.backupName,
        info.createdAt,
        info.durationMs,
        info.sizeBytes,
        info.error,
        input.actor?.id ?? null,
        info.triggeredByName,
      )
    } catch {
      // Si la base no admite el registro, la copia ya existe y se devuelve su resultado.
    }
    return info
  }

  async run(
    kind: BackupRunKind,
    actor?: { id: string; name: string } | null,
  ): Promise<BackupRunInfo> {
    if (this.running) {
      throw new HttpError(409, 'Ya hay una copia en curso. Espera a que termine.')
    }
    this.running = true
    const startedAt = this.now()
    const startedMs = Date.now()
    try {
      const result = await this.createBackupDirectory(kind, startedAt)
      await this.pruneOldBackups()
      return this.record({
        kind,
        status: 'success',
        backupName: result.name,
        createdAt: startedAt.toISOString(),
        durationMs: Math.max(0, Date.now() - startedMs),
        sizeBytes: result.sizeBytes,
        error: null,
        actor,
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error desconocido al crear la copia.'
      const safeMessage = message.slice(0, 1000)
      this.record({
        kind,
        status: 'error',
        backupName: null,
        createdAt: startedAt.toISOString(),
        durationMs: Math.max(0, Date.now() - startedMs),
        sizeBytes: 0,
        error: safeMessage,
        actor,
      })
      if (error instanceof HttpError) throw error
      throw new HttpError(500, `No se pudo crear la copia: ${safeMessage}`)
    } finally {
      this.running = false
    }
  }

  private async createBackupDirectory(
    kind: BackupRunKind,
    createdAt: Date,
  ): Promise<{ name: string; sizeBytes: number; fileCount: number }> {
    if (isInsideOrEqual(this.config.backupDir, this.config.uploadsDir)) {
      throw new Error('NEXO_BACKUP_DIR no puede estar dentro de la carpeta de archivos subidos.')
    }
    await fs.mkdir(this.config.backupDir, { recursive: true })
    const iso = createdAt.toISOString()
    const { name, dir } = await allocateBackupDir(
      this.config.backupDir,
      `backup-${timestampSlug(iso)}-${kind}`,
    )
    const tempDir = path.join(this.config.backupDir, `.tmp-backup-${randomUUID()}`)
    await fs.mkdir(tempDir, { recursive: true })
    try {
      const dbDestination = path.join(tempDir, 'nexo.db')
      await sqliteBackup(this.db, dbDestination)
      await copyUploadsForBackup(this.config.uploadsDir, path.join(tempDir, 'uploads'))
      const stats = await directoryStats(tempDir)
      const manifest: BackupManifest = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        kind,
        createdAt: iso,
        dbFile: 'nexo.db',
        uploadsDir: 'uploads',
        sizeBytes: stats.sizeBytes,
        fileCount: stats.fileCount,
      }
      await fs.writeFile(
        path.join(tempDir, 'manifest.json'),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8',
      )
      if (await pathExists(dir)) {
        throw new Error('Ya existe una carpeta de copia con ese nombre.')
      }
      await fs.rename(tempDir, dir)
      return { name, sizeBytes: stats.sizeBytes, fileCount: stats.fileCount }
    } catch (error) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  private async pruneOldBackups(): Promise<void> {
    const entries = await fs
      .readdir(this.config.backupDir, { withFileTypes: true })
      .catch(() => [] as Array<{ name: string; isDirectory: () => boolean }>)
    const candidates: Array<{ dir: string; name: string; createdAt: string }> = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith('backup-')) continue
      const dir = path.join(this.config.backupDir, entry.name)
      try {
        const raw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')
        const manifest = JSON.parse(raw) as Partial<BackupManifest>
        if (manifest.format !== BACKUP_FORMAT || manifest.kind === 'pre-restore') continue
        const parsed = new Date(String(manifest.createdAt ?? ''))
        if (Number.isNaN(parsed.getTime())) continue
        candidates.push({ dir, name: entry.name, createdAt: parsed.toISOString() })
      } catch {}
    }
    candidates.sort(
      (left, right) =>
        right.createdAt.localeCompare(left.createdAt) || right.name.localeCompare(left.name),
    )
    const remove = candidates.slice(Math.max(1, this.config.backupKeep))
    for (const item of remove) {
      await fs.rm(item.dir, { recursive: true, force: true })
    }
  }
}

export function startBackupScheduler(
  manager: BackupManager,
  options: { checkIntervalMs?: number; intervalMs?: number } = {},
): () => void {
  const intervalMs =
    options.intervalMs ??
    (manager.config.backupIntervalHours > 0
      ? manager.config.backupIntervalHours * 60 * 60 * 1000
      : 0)
  if (!(intervalMs > 0)) return () => undefined
  const checkIntervalMs = Math.max(options.checkIntervalMs ?? 60_000, 5)
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const schedule = () => {
    if (stopped) return
    timer = setTimeout(() => {
      void tick()
    }, checkIntervalMs)
    timer.unref?.()
  }

  const tick = async () => {
    if (stopped) return
    try {
      if (!manager.isRunning) {
        const last = manager.lastAutomaticAttemptAt()
        const nowMs = manager.now().getTime()
        if (!last || nowMs - last.getTime() >= intervalMs) {
          await manager.run('automatic').catch(() => undefined)
        }
      }
    } finally {
      schedule()
    }
  }

  schedule()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
