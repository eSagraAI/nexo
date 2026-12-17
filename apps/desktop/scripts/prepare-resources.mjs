// Prepara los recursos que se incrustan en el instalador de Nexo para Windows:
// runtime de Node.js, servidor con sus dependencias y cliente web compilado.
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktopDir = path.resolve(here, '..')
const repoRoot = path.resolve(desktopDir, '..', '..')
const resourcesDir = path.join(desktopDir, 'src-tauri', 'resources')
const serverDir = path.join(resourcesDir, 'server')
const webDir = path.join(resourcesDir, 'web')
const webDist = path.join(repoRoot, 'apps', 'web', 'dist')

if (!existsSync(path.join(webDist, 'index.html'))) {
  console.error('Falta apps/web/dist. Ejecuta «pnpm build» antes de preparar el instalador.')
  process.exit(1)
}

rmSync(resourcesDir, { recursive: true, force: true })
mkdirSync(resourcesDir, { recursive: true })

function runPnpm(args) {
  const cli = process.env.npm_execpath
  if (cli && (cli.endsWith('.cjs') || cli.endsWith('.js'))) {
    execFileSync(process.execPath, [cli, ...args], { cwd: repoRoot, stdio: 'inherit' })
    return
  }
  if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `pnpm ${args.join(' ')}`], {
      cwd: repoRoot,
      stdio: 'inherit',
    })
    return
  }
  execFileSync('pnpm', args, { cwd: repoRoot, stdio: 'inherit' })
}

runPnpm(['--filter', '@nexo/server', 'deploy', '--prod', '--legacy', serverDir])

for (const entry of [
  'src',
  'test',
  'coverage',
  'tsconfig.json',
  'tsconfig.build.json',
  'vitest.config.ts',
]) {
  rmSync(path.join(serverDir, entry), { recursive: true, force: true })
}

function prune(dir) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      prune(full)
    } else if (
      entry.name.endsWith('.map') ||
      entry.name.endsWith('.d.ts') ||
      entry.name.endsWith('.tsbuildinfo')
    ) {
      rmSync(full, { force: true })
    }
  }
}
prune(path.join(serverDir, 'dist'))
prune(path.join(serverDir, 'node_modules'))

const nodeExe = process.execPath
copyFileSync(nodeExe, path.join(serverDir, 'node.exe'))
const nodeLicense = path.join(path.dirname(nodeExe), 'LICENSE')
if (existsSync(nodeLicense)) copyFileSync(nodeLicense, path.join(serverDir, 'LICENSE-node.txt'))

cpSync(webDist, webDir, { recursive: true })
prune(webDir)

function dirSize(dir) {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    total += entry.isDirectory() ? dirSize(full) : statSync(full).size
  }
  return total
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
console.log(
  `Recursos listos para Tauri: servidor ${mb(dirSize(serverDir))}, web ${mb(dirSize(webDir))}.`,
)
