#!/usr/bin/env node
// Restaura una copia local de Nexo (base SQLite + archivos subidos) de forma segura.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const envFile = path.join(repoRoot, '.env')
if (fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile)
  } catch {
    // Un .env ilegible se ignora; las variables del entorno tienen prioridad.
  }
}

const BACKUP_FORMAT = 'nexo-backup'
const BACKUP_VERSION = 1
const SUPPORTED_SCHEMA_VERSION = 14
const CORE_TABLES = ['users', 'workspaces', 'workspace_members', 'channels', 'messages', 'files']
const REQUIRED_TABLES = [...CORE_TABLES, 'sessions']

function resolveDataConfig() {
  const dataDir = process.env.NEXO_DATA_DIR
    ? path.resolve(process.env.NEXO_DATA_DIR)
    : path.join(repoRoot, 'data')
  return {
    dataDir,
    dbPath: path.join(dataDir, 'nexo.db'),
    uploadsDir: path.join(dataDir, 'uploads'),
    backupDir: process.env.NEXO_BACKUP_DIR
      ? path.resolve(process.env.NEXO_BACKUP_DIR)
      : path.join(dataDir, 'backups'),
  }
}

function fail(message) {
  console.error(`✖ ${message}`)
  process.exit(1)
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function isInsideOrEqual(child, parent) {
  const resolvedChild = path.resolve(child)
  const resolvedParent = path.resolve(parent)
  return (
    resolvedChild === resolvedParent || resolvedChild.startsWith(`${resolvedParent}${path.sep}`)
  )
}

function dirStats(dir) {
  let sizeBytes = 0
  let fileCount = 0
  if (!fs.existsSync(dir)) return { sizeBytes, fileCount }
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const target = path.join(dir, entry.name)
    if (entry.isSymbolicLink()) {
      throw new Error(`La carpeta contiene un enlace simbólico no permitido: ${entry.name}`)
    }
    if (entry.isDirectory()) {
      const nested = dirStats(target)
      sizeBytes += nested.sizeBytes
      fileCount += nested.fileCount
    } else if (entry.isFile()) {
      sizeBytes += fs.statSync(target).size
      fileCount += 1
    }
  }
  return { sizeBytes, fileCount }
}

function copyTreeSafe(source, destination) {
  fs.mkdirSync(destination, { recursive: true })
  if (!fs.existsSync(source)) return
  const entries = fs.readdirSync(source, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.includes('\0') || entry.name === '.' || entry.name === '..') {
      throw new Error('La copia contiene un nombre de archivo no válido.')
    }
    const from = path.join(source, entry.name)
    const to = path.join(destination, entry.name)
    const stat = fs.lstatSync(from)
    if (stat.isSymbolicLink()) {
      throw new Error(`La copia contiene un enlace simbólico no permitido: ${entry.name}`)
    }
    if (stat.isDirectory()) {
      copyTreeSafe(from, to)
    } else if (stat.isFile()) {
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
      fs.chmodSync(to, stat.mode)
    } else {
      throw new Error(`La copia contiene un archivo especial no permitido: ${entry.name}`)
    }
  }
}

function validateDatabase(dbPath) {
  if (!fs.existsSync(dbPath)) throw new Error('La copia no contiene la base de datos nexo.db.')
  const stat = fs.lstatSync(dbPath)
  if (!stat.isFile()) throw new Error('La base de datos de la copia no es un archivo válido.')
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
  } catch {
    throw new Error('La base de datos de la copia no se puede abrir como SQLite.')
  }
  try {
    const integrityRow = db.prepare('PRAGMA integrity_check').get()
    const integrity = integrityRow ? String(Object.values(integrityRow)[0] ?? '') : ''
    if (integrity.toLowerCase() !== 'ok') {
      throw new Error('La base de datos de la copia está corrupta (integrity_check falló).')
    }
    const versionRow = db.prepare('PRAGMA user_version').get()
    const version = Number(versionRow?.user_version ?? 0)
    if (!Number.isInteger(version) || version < 1 || version > SUPPORTED_SCHEMA_VERSION) {
      throw new Error(
        `La versión de la base de datos (${version}) no es compatible con esta instalación de Nexo (máximo ${SUPPORTED_SCHEMA_VERSION}).`,
      )
    }
    const tableRows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    const tables = new Set(tableRows.map((row) => String(row.name)))
    for (const table of REQUIRED_TABLES) {
      if (!tables.has(table)) {
        throw new Error(`La base de datos de la copia no tiene la tabla obligatoria «${table}».`)
      }
    }
    const count = (table) =>
      Number(db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()?.total ?? 0)
    return {
      schemaVersion: version,
      users: count('users'),
      workspaces: count('workspaces'),
      channels: count('channels'),
      messages: count('messages'),
      files: count('files'),
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('La ')) throw error
    throw new Error('La base de datos de la copia está corrupta o no es válida.')
  } finally {
    db.close()
  }
}

function validateBackup(rawPath) {
  let candidate = path.resolve(rawPath)
  if (!fs.existsSync(candidate)) {
    throw new Error(`No existe la copia «${rawPath}».`)
  }
  if (fs.lstatSync(candidate).isFile()) candidate = path.dirname(candidate)
  if (!fs.lstatSync(candidate).isDirectory()) {
    throw new Error('La copia debe ser una carpeta generada por Nexo.')
  }
  const manifestPath = path.join(candidate, 'manifest.json')
  if (!fs.existsSync(manifestPath)) {
    throw new Error('La copia no es válida: falta manifest.json.')
  }
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch {
    throw new Error('La copia no es válida: manifest.json está dañado.')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('La copia no es válida: manifest.json no tiene el formato esperado.')
  }
  if (manifest.format !== BACKUP_FORMAT) {
    throw new Error('La copia no es válida: el formato del manifiesto no es de Nexo.')
  }
  if (manifest.version !== BACKUP_VERSION) {
    throw new Error(
      `La copia no es válida: versión de formato ${String(manifest.version)} no compatible (se esperaba ${BACKUP_VERSION}).`,
    )
  }
  if (!['manual', 'automatic', 'pre-restore'].includes(manifest.kind)) {
    throw new Error('La copia no es válida: tipo de copia desconocido.')
  }
  const createdAt = new Date(String(manifest.createdAt ?? ''))
  if (Number.isNaN(createdAt.getTime())) {
    throw new Error('La copia no es válida: fecha de creación no válida.')
  }
  if (manifest.dbFile !== 'nexo.db') {
    throw new Error('La copia no es válida: el manifiesto apunta a una base de datos no permitida.')
  }
  if (manifest.uploadsDir !== 'uploads') {
    throw new Error(
      'La copia no es válida: el manifiesto apunta a una carpeta de archivos no permitida.',
    )
  }
  const dbPath = path.join(candidate, 'nexo.db')
  const uploadsPath = path.join(candidate, 'uploads')
  if (!fs.existsSync(uploadsPath)) {
    throw new Error('La copia no es válida: falta la carpeta uploads.')
  }
  const uploadsStat = fs.lstatSync(uploadsPath)
  if (!uploadsStat.isDirectory() || uploadsStat.isSymbolicLink()) {
    throw new Error('La copia no es válida: uploads no es una carpeta normal.')
  }
  const uploadStats = dirStats(uploadsPath)
  const counts = validateDatabase(dbPath)
  const dbSize = fs.statSync(dbPath).size
  return {
    dirPath: candidate,
    dbPath,
    uploadsPath,
    manifest,
    createdAt: createdAt.toISOString(),
    counts,
    sizeBytes: dbSize + uploadStats.sizeBytes,
    fileCount: uploadStats.fileCount + 1,
  }
}

function timestampSlug(iso) {
  return iso.replace(/\D/g, '').slice(0, 17) || String(Date.now())
}

function allocateDir(root, base) {
  let name = base
  let counter = 2
  while (fs.existsSync(path.join(root, name))) {
    name = `${base}-${counter}`
    counter += 1
  }
  return { name, dir: path.join(root, name) }
}

async function createPreRestoreBackup({ backupDir, dbPath, uploadsDir }) {
  if (!fs.existsSync(dbPath) && !fs.existsSync(uploadsDir)) return null
  fs.mkdirSync(backupDir, { recursive: true })
  const iso = new Date().toISOString()
  const { name, dir } = allocateDir(backupDir, `pre-restore-${timestampSlug(iso)}`)
  const tempDir = path.join(backupDir, `.tmp-pre-restore-${randomUUID()}`)
  fs.mkdirSync(tempDir, { recursive: true })
  try {
    if (fs.existsSync(dbPath)) {
      const source = new DatabaseSync(dbPath)
      try {
        await sqliteBackup(source, path.join(tempDir, 'nexo.db'))
      } finally {
        source.close()
      }
    } else {
      throw new Error('No se encontró la base actual para guardar la copia previa.')
    }
    copyTreeSafe(uploadsDir, path.join(tempDir, 'uploads'))
    const dbStats = dirStats(tempDir)
    const manifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      kind: 'pre-restore',
      createdAt: iso,
      dbFile: 'nexo.db',
      uploadsDir: 'uploads',
      sizeBytes: dbStats.sizeBytes,
      fileCount: dbStats.fileCount,
    }
    fs.writeFileSync(path.join(tempDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    if (fs.existsSync(dir))
      throw new Error('Ya existe una carpeta con el nombre de la copia previa.')
    fs.renameSync(tempDir, dir)
    return { name, dir }
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
}

function applyRestore(backup, { dataDir, dbPath, uploadsDir }) {
  fs.mkdirSync(dataDir, { recursive: true })
  const stageDir = path.join(dataDir, `.restore-${randomUUID()}`)
  fs.mkdirSync(stageDir, { recursive: true })
  try {
    fs.copyFileSync(backup.dbPath, path.join(stageDir, 'nexo.db'))
    copyTreeSafe(backup.uploadsPath, path.join(stageDir, 'uploads'))
    // Validamos también la base ya copiada antes de tocar la instalación.
    validateDatabase(path.join(stageDir, 'nexo.db'))
    const suffix = `.restore-old-${Date.now()}`
    const oldDbPath = `${dbPath}${suffix}`
    const oldUploadsPath = `${uploadsDir}${suffix}`
    let movedDb = false
    let movedUploads = false
    let placedDb = false
    let placedUploads = false
    try {
      if (fs.existsSync(dbPath)) {
        fs.renameSync(dbPath, oldDbPath)
        movedDb = true
      }
      fs.rmSync(`${dbPath}-wal`, { force: true })
      fs.rmSync(`${dbPath}-shm`, { force: true })
      fs.renameSync(path.join(stageDir, 'nexo.db'), dbPath)
      placedDb = true
      if (fs.existsSync(uploadsDir)) {
        fs.renameSync(uploadsDir, oldUploadsPath)
        movedUploads = true
      }
      fs.renameSync(path.join(stageDir, 'uploads'), uploadsDir)
      placedUploads = true
      fs.rmSync(oldDbPath, { force: true })
      fs.rmSync(oldUploadsPath, { recursive: true, force: true })
      fs.rmSync(stageDir, { recursive: true, force: true })
    } catch (error) {
      if (placedUploads) fs.rmSync(uploadsDir, { recursive: true, force: true })
      if (movedUploads && fs.existsSync(oldUploadsPath)) fs.renameSync(oldUploadsPath, uploadsDir)
      if (placedDb) fs.rmSync(dbPath, { force: true })
      if (movedDb && fs.existsSync(oldDbPath)) fs.renameSync(oldDbPath, dbPath)
      fs.rmSync(stageDir, { recursive: true, force: true })
      throw error
    }
  } catch (error) {
    fs.rmSync(stageDir, { recursive: true, force: true })
    throw error
  }
}

async function askConfirmation() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      rl.close()
      resolve(value)
    }
    rl.on('close', () => finish(''))
    rl.question('Escribe RESTAURAR para continuar (cualquier otra cosa cancela): ', (answer) => {
      finish(answer)
    })
  })
}

function printAvailableBackups(backupDir) {
  if (!fs.existsSync(backupDir)) return
  const entries = fs
    .readdirSync(backupDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        (entry.name.startsWith('backup-') || entry.name.startsWith('pre-restore-')),
    )
    .map((entry) => entry.name)
    .sort()
    .reverse()
  if (entries.length === 0) {
    console.log(`No hay copias en ${backupDir}.`)
    return
  }
  console.log(`Copias disponibles en ${backupDir}:`)
  for (const name of entries.slice(0, 20)) console.log(`  - ${name}`)
}

async function main() {
  const args = process.argv.slice(2)
  const yes = args.includes('--yes') || args.includes('-y')
  const help = args.includes('--help') || args.includes('-h')
  const positional = args.filter((arg) => !arg.startsWith('-'))
  const config = resolveDataConfig()
  if (help || positional.length === 0) {
    console.log('Uso: pnpm backup:restore <carpeta-de-copia> [--yes]')
    console.log('  --yes    salta la confirmación interactiva (para scripts)')
    console.log('')
    printAvailableBackups(config.backupDir)
    process.exit(help ? 0 : 1)
  }
  let backup
  try {
    backup = validateBackup(positional[0])
  } catch (error) {
    fail(error instanceof Error ? error.message : 'La copia no es válida.')
  }

  console.log('Copia validada correctamente:')
  console.log(`  Carpeta: ${backup.dirPath}`)
  console.log(`  Creada: ${backup.createdAt} · tipo: ${backup.manifest.kind}`)
  console.log(
    `  Contenido: ${backup.counts.users} usuarios, ${backup.counts.workspaces} espacios, ${backup.counts.channels} canales, ${backup.counts.messages} mensajes, ${backup.counts.files} archivos (${formatBytes(backup.sizeBytes)})`,
  )
  console.log('')
  console.log('⚠  Esto reemplazará por completo la base de datos y los archivos subidos actuales:')
  console.log(`   ${config.dataDir}`)
  console.log(
    '   Detén el servidor de Nexo antes de continuar. Antes de tocar nada se guardará una copia previa.',
  )

  if (isInsideOrEqual(config.backupDir, config.uploadsDir)) {
    fail('NEXO_BACKUP_DIR no puede estar dentro de la carpeta de archivos subidos.')
  }

  if (!yes) {
    const answer = await askConfirmation()
    if (answer.trim() !== 'RESTAURAR') {
      console.error('Restauración cancelada. No se cambió nada.')
      process.exit(1)
    }
  }

  let previous
  try {
    previous = await createPreRestoreBackup(config)
  } catch (error) {
    fail(
      `No se pudo guardar la copia previa: ${error instanceof Error ? error.message : 'error desconocido'}`,
    )
  }
  try {
    applyRestore(backup, config)
  } catch (error) {
    fail(
      `No se pudo aplicar la restauración: ${error instanceof Error ? error.message : 'error desconocido'}`,
    )
  }
  console.log('')
  console.log('✔ Copia restaurada. Nexo está listo para arrancar con «pnpm start».')
  if (previous) {
    console.log(`  Copia previa guardada en: ${previous.dir}`)
  }
  console.log(`  Base restaurada: ${config.dbPath}`)
  console.log(`  Archivos restaurados: ${config.uploadsDir}`)
}

await main()
