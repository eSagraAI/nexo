// Compila y publica una release de escritorio con updater de Tauri 2 en GitHub Releases.
// Uso: pnpm release [--dry-run] [--skip-build]
// Requiere: gh autenticado, árbol de git limpio y TAURI_SIGNING_PRIVATE_KEY (o la clave
// por defecto en ~/.tauri/nexo-updater.key). La clave privada nunca se guarda en el repo.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const flags = new Set(process.argv.slice(2))
const dryRun = flags.has('--dry-run')
const skipBuild = flags.has('--skip-build')
const knownFlags = new Set(['--dry-run', '--skip-build'])
for (const flag of flags) {
  if (!knownFlags.has(flag)) fail(`Opción no reconocida: ${flag}`)
}

function fail(message) {
  console.error(`Error: ${message}`)
  process.exit(1)
}

function read(relative) {
  return readFileSync(path.join(repoRoot, relative), 'utf8')
}

function readJson(relative) {
  return JSON.parse(read(relative))
}

function runPnpm(args, env = process.env) {
  const cli = process.env.npm_execpath
  if (cli && (cli.endsWith('.cjs') || cli.endsWith('.js'))) {
    execFileSync(process.execPath, [cli, ...args], { cwd: repoRoot, stdio: 'inherit', env })
    return
  }
  if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `pnpm ${args.join(' ')}`], {
      cwd: repoRoot,
      stdio: 'inherit',
      env,
    })
    return
  }
  execFileSync('pnpm', args, { cwd: repoRoot, stdio: 'inherit', env })
}

function gh(args, options = {}) {
  return spawnSync('gh', args, { cwd: repoRoot, stdio: options.stdio ?? 'inherit' })
}

// 1. Versión coherente en todos los paquetes y contratos.
const root = readJson('package.json')
const version = root.version
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  fail(`Versión no válida en package.json: ${version}`)
}
const versionedPackages = [
  'package.json',
  'apps/server/package.json',
  'apps/web/package.json',
  'apps/desktop/package.json',
  'apps/demo-agent/package.json',
  'packages/shared/package.json',
  'packages/acp/package.json',
]
for (const file of versionedPackages) {
  const current = readJson(file).version
  if (current !== version) fail(`${file} tiene versión ${current}; se esperaba ${version}`)
}
const tauriConfig = readJson('apps/desktop/src-tauri/tauri.conf.json')
if (tauriConfig.version !== version) {
  fail(
    `apps/desktop/src-tauri/tauri.conf.json tiene versión ${tauriConfig.version}; se esperaba ${version}`,
  )
}
const cargoVersion = read('apps/desktop/src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1]
if (cargoVersion !== version) {
  fail(
    `apps/desktop/src-tauri/Cargo.toml tiene versión ${cargoVersion ?? 'desconocida'}; se esperaba ${version}`,
  )
}
const sharedVersion = read('packages/shared/src/index.ts').match(/NEXO_VERSION = '([^']+)'/)?.[1]
if (sharedVersion !== version) {
  fail(
    `NEXO_VERSION en packages/shared es ${sharedVersion ?? 'desconocido'}; se esperaba ${version}`,
  )
}
const agentVersion = read('apps/demo-agent/src/index.ts').match(/AGENT_VERSION = '([^']+)'/)?.[1]
if (agentVersion !== version) {
  fail(
    `AGENT_VERSION en apps/demo-agent es ${agentVersion ?? 'desconocido'}; se esperaba ${version}`,
  )
}
const pubkey = tauriConfig.plugins?.updater?.pubkey
if (!pubkey || String(pubkey).trim().length < 40) {
  fail('Falta plugins.updater.pubkey en apps/desktop/src-tauri/tauri.conf.json.')
}
const endpoint = tauriConfig.plugins?.updater?.endpoints?.[0]
const expectedEndpoint = 'https://github.com/eSagraAI/nexo/releases/latest/download/latest.json'
if (endpoint !== expectedEndpoint) {
  fail(`El endpoint del updater debe ser ${expectedEndpoint}; es ${endpoint ?? 'ninguno'}.`)
}

// 2. Notas de la release y clave de firma del updater.
const notesRelative = `docs/releases/${version}.md`
const notesPath = path.join(repoRoot, notesRelative)
if (!existsSync(notesPath)) {
  fail(`Falta ${notesRelative}. Escribe las notas de la release antes de publicar.`)
}
const notes = read(notesRelative).trim()
if (notes.length < 20) fail(`${notesRelative} está vacío o es demasiado corto.`)

let signingKey = process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()
if (!signingKey) {
  const fallback = path.join(os.homedir(), '.tauri', 'nexo-updater.key')
  if (existsSync(fallback)) {
    signingKey = fallback
    console.log(`Usando clave de firma del updater: ${fallback}`)
  }
}
if (!signingKey) {
  fail(
    'Falta TAURI_SIGNING_PRIVATE_KEY. Define la ruta o el contenido de la clave privada del updater (por ejemplo C:/Users/tu-usuario/.tauri/nexo-updater.key). Nunca la guardes en el repositorio.',
  )
}

// 3. Comprobaciones de publicación.
if (!dryRun) {
  if (spawnSync('gh', ['auth', 'status'], { cwd: repoRoot, stdio: 'ignore' }).status !== 0) {
    fail('gh no está autenticado. Ejecuta «gh auth login» antes de publicar.')
  }
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot }).toString().trim()
  if (dirty)
    fail('El árbol de git tiene cambios sin confirmar. Publica solo desde un commit limpio.')
  const existing = gh(['release', 'view', `v${version}`], { stdio: 'ignore' })
  if (existing.status === 0) {
    fail(
      `La release v${version} ya existe en GitHub. Revisa o elimina la release antes de reintentar.`,
    )
  }
  const branch = execFileSync('git', ['branch', '--show-current'], { cwd: repoRoot })
    .toString()
    .trim()
  if (branch !== 'main') {
    console.warn(
      `Aviso: estás en la rama «${branch}». Lo normal es publicar desde main ya fusionada y actualizada.`,
    )
  }
}

const releasesDir = path.join(repoRoot, 'releases')
const installerName = `Nexo_${version}_x64-setup.exe`
const zipName = `Nexo_${version}_x64-setup.nsis.zip`

if (dryRun) {
  console.log(`Release de Nexo ${version} (simulación, no compila ni publica):`)
  console.log(`  Notas: ${notesRelative} (${notes.length} caracteres)`)
  console.log(
    `  Clave de firma: ${process.env.TAURI_SIGNING_PRIVATE_KEY ? 'variable de entorno' : 'archivo local del updater'}`,
  )
  console.log(`  Endpoint: ${expectedEndpoint}`)
  console.log(`  Instalador: ${installerName}`)
  console.log(`  Firma del updater: ${installerName}.sig o ${zipName}.sig`)
  console.log('  Manifiesto: releases/latest.json')
  console.log(
    `  Publicación: gh release create v${version} --draft ... y después --draft=false --latest`,
  )
  process.exit(0)
}

// 4. Compilación con firma del updater.
if (!skipBuild) {
  console.log(`Compilando Nexo ${version} con firma del updater…`)
  runPnpm(['desktop:build'], { ...process.env, TAURI_SIGNING_PRIVATE_KEY: signingKey })
}

// 5. Artefactos y manifiesto latest.json.
if (!existsSync(releasesDir)) fail('No existe releases/. Ejecuta «pnpm desktop:build» primero.')
let payloadName
if (existsSync(path.join(releasesDir, `${installerName}.sig`))) {
  payloadName = installerName
} else if (existsSync(path.join(releasesDir, `${zipName}.sig`))) {
  payloadName = zipName
} else {
  fail(
    `No se encontró la firma del updater en releases/ (${installerName}.sig o ${zipName}.sig). ¿Se compiló con TAURI_SIGNING_PRIVATE_KEY?`,
  )
}
if (!existsSync(path.join(releasesDir, installerName))) {
  fail(`No se encontró el instalador releases/${installerName}.`)
}
const signaturePath = path.join(releasesDir, `${payloadName}.sig`)
const signature = readFileSync(signaturePath, 'utf8').trim()
if (!signature) fail(`La firma ${signaturePath} está vacía.`)
const payloadPath = path.join(releasesDir, payloadName)
const size = statSync(payloadPath).size
const assetUrl = `https://github.com/eSagraAI/nexo/releases/download/v${version}/${encodeURIComponent(payloadName)}`
const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature,
      url: assetUrl,
      size,
    },
  },
}
const manifestPath = path.join(releasesDir, 'latest.json')
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

const assets = new Set([installerName, payloadName, `${payloadName}.sig`, 'latest.json'])
const assetPaths = [...assets].map((name) => path.join(releasesDir, name))
for (const asset of assetPaths) {
  if (!existsSync(asset)) fail(`Falta el archivo ${asset}.`)
}

// 6. Publicación: primero borrador con todos los archivos, luego publicada como latest.
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).toString().trim()
const tag = `v${version}`
console.log(`Publicando ${tag} (${commit.slice(0, 7)}) con ${assets.size} archivos…`)
const created = gh([
  'release',
  'create',
  tag,
  '--draft',
  '--title',
  `Nexo ${version}`,
  '--notes-file',
  notesPath,
  '--target',
  commit,
  ...assetPaths,
])
if (created.status !== 0) {
  fail(
    `No se pudo crear la release ${tag}. Si quedó un borrador, bórralo en GitHub y reintenta con --skip-build.`,
  )
}
const published = gh(['release', 'edit', tag, '--draft=false', '--latest'])
if (published.status !== 0) {
  fail(
    `La release ${tag} quedó como borrador. Publícala a mano en GitHub o reintenta con «gh release edit ${tag} --draft=false --latest».`,
  )
}
console.log(`Release ${tag} publicada.`)
console.log(`  latest.json: ${assetUrl.replace(payloadName, 'latest.json')}`)
for (const asset of assetPaths) console.log(`  - ${path.basename(asset)}`)
