#!/usr/bin/env node
// Comprueba que el bundle de producción respete el presupuesto de peso.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const assetsDir = path.resolve(process.cwd(), 'apps', 'web', 'dist', 'assets')

// Presupuesto revisado en el hito «Roles y permisos por canal»: sube 5 KB JS,
// 1 KB CSS y 6 KB el total para roles propios, asignación múltiple, editor de
// roles, permisos por canal con herencia y sobrescritura, acceso privado por
// personas y roles, panel «quién puede hacer qué» y avisos de solo lectura.
// Medición y justificación en docs/PLAN.md.
const BUDGETS = {
  js: 263 * 1024,
  css: 58 * 1024,
  total: 320 * 1024,
}

function formatSize(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`
}

if (!fs.existsSync(assetsDir)) {
  console.error(`No se encontró ${assetsDir}. Ejecuta «pnpm build» antes de medir el bundle.`)
  process.exit(1)
}

const totals = { js: 0, jsGzip: 0, css: 0, cssGzip: 0, fontsGzip: 0 }

for (const name of fs.readdirSync(assetsDir)) {
  const file = path.join(assetsDir, name)
  if (!fs.statSync(file).isFile()) continue
  const buffer = fs.readFileSync(file)
  const gzip = zlib.gzipSync(buffer, { level: 9 }).length
  if (name.endsWith('.js')) {
    totals.js += buffer.length
    totals.jsGzip += gzip
  } else if (name.endsWith('.css')) {
    totals.css += buffer.length
    totals.cssGzip += gzip
  } else if (name.endsWith('.woff2') || name.endsWith('.woff')) {
    totals.fontsGzip += gzip
  }
}

const totalGzip = totals.jsGzip + totals.cssGzip
const rows = [
  { label: 'JavaScript (gzip)', value: totals.jsGzip, budget: BUDGETS.js },
  { label: 'CSS (gzip)', value: totals.cssGzip, budget: BUDGETS.css },
  { label: 'JS + CSS (gzip)', value: totalGzip, budget: BUDGETS.total },
]

let failed = false
console.log('\nPresupuesto del bundle web')
console.log('──────────────────────────')
for (const row of rows) {
  const ok = row.value <= row.budget
  if (!ok) failed = true
  console.log(
    `${ok ? '✔' : '✘'} ${row.label.padEnd(20)} ${formatSize(row.value).padStart(10)} / ${formatSize(row.budget).padStart(10)}`,
  )
}
console.log(
  `  Sin comprimir: JS ${formatSize(totals.js)}, CSS ${formatSize(totals.css)} · fuentes (gzip) ${formatSize(totals.fontsGzip)}`,
)

if (failed) {
  console.error(
    '\nEl bundle supera el presupuesto. Reduce el peso o justifica el cambio en docs/PLAN.md.',
  )
  process.exit(1)
}
console.log('\nPresupuesto del bundle: OK\n')
