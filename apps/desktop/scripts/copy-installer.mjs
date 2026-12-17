// Copia el instalador NSIS generado por Tauri a la carpeta releases/ del repositorio.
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
const installer = readdirSync(nsisDir).find(
  (name) => name.startsWith(`Nexo_${version}_`) && name.endsWith('-setup.exe'),
)
if (!installer) {
  console.error(`No se encontró el instalador Nexo_${version}_*-setup.exe en ${nsisDir}.`)
  process.exit(1)
}
const source = path.join(nsisDir, installer)
const releasesDir = path.join(repoRoot, 'releases')
mkdirSync(releasesDir, { recursive: true })
const destination = path.join(releasesDir, installer)
copyFileSync(source, destination)
const sizeMb = (statSync(destination).size / 1024 / 1024).toFixed(1)
console.log(`Instalador copiado a ${destination} (${sizeMb} MB).`)
