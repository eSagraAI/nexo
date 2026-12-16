// Genera el PNG base (1024 px) del icono de Nexo a partir del SVG de marca.
// Después, `tauri icon` crea el resto de tamaños para Windows.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const here = path.dirname(fileURLToPath(import.meta.url))
const svgPath = path.join(here, '..', 'src-tauri', 'icons', 'icon.svg')
const pngPath = path.join(here, '..', 'src-tauri', 'icons', 'source.png')

const svg = await readFile(svgPath, 'utf8')
const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 1024 } })
const png = resvg.render().asPng()
await writeFile(pngPath, png)
console.log(`Icono base generado: ${path.relative(process.cwd(), pngPath)}`)
