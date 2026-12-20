// Copia el instalador NSIS y los artefactos firmados del updater a releases/.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktopDir = path.resolve(here, '..')
const repoRoot = path.resolve(desktopDir, '..', '..')
const config = JSON.parse(
  readFileSync(path.join(desktopDir, 'src-tauri', 'tauri.conf.json'), 'utf8'),
)
const version = config.version
const nsisDir = path.join(desktopDir, 'src-tauri', 'target', 'release', 'bundle', 'nsis')
if (!existsSync(nsisDir)) {
  console.error(`No existe ${nsisDir}. Ejecuta «pnpm desktop:build» primero.`)
  process.exit(1)
}
const files = readdirSync(nsisDir)
const installer = files.find(
  (name) => name.startsWith(`Nexo_${version}_`) && name.endsWith('-setup.exe'),
)
if (!installer) {
  console.error(`No se encontró el instalador Nexo_${version}_*-setup.exe en ${nsisDir}.`)
  process.exit(1)
}

const signatureCandidates = [
  {
    payload: installer,
    signature: `${installer}.sig`,
  },
  {
    payload: installer.replace(/-setup\.exe$/, '-setup.nsis.zip'),
    signature: `${installer.replace(/-setup\.exe$/, '-setup.nsis.zip')}.sig`,
  },
]
const updater = signatureCandidates.find(
  (candidate) => files.includes(candidate.signature) && files.includes(candidate.payload),
)
if (!updater) {
  console.error(
    `No se encontró la firma del updater (${signatureCandidates.map((candidate) => candidate.signature).join(' o ')}) en ${nsisDir}. Define TAURI_SIGNING_PRIVATE_KEY antes de compilar.`,
  )
  process.exit(1)
}

const releasesDir = path.join(repoRoot, 'releases')
mkdirSync(releasesDir, { recursive: true })
const toCopy = new Set([installer, updater.payload, updater.signature])
for (const name of toCopy) {
  copyFileSync(path.join(nsisDir, name), path.join(releasesDir, name))
}
const sizeMb = (statSync(path.join(releasesDir, installer)).size / 1024 / 1024).toFixed(1)
console.log(
  `Instalador copiado a ${path.join(releasesDir, installer)} (${sizeMb} MB) con ${updater.signature}.`,
)
