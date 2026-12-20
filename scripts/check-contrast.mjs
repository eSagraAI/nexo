#!/usr/bin/env node
// Comprueba el contraste WCAG AA de los tokens de temas, acentos y foco.
import fs from 'node:fs'
import path from 'node:path'

const tokensPath = path.resolve(process.cwd(), 'apps', 'web', 'src', 'styles', 'tokens.css')
const css = fs.readFileSync(tokensPath, 'utf8')

function parseBlocks(source) {
  const blocks = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (;;) {
    const match = re.exec(source)
    if (!match) break
    const selector = match[1].replace(/\/\*[\s\S]*?\*\//g, '').trim()
    const body = match[2]
    const vars = {}
    for (const line of body.split(';')) {
      const decl = line.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/)
      if (decl) vars[decl[1]] = decl[2].replace(/\s+/g, ' ').trim()
    }
    blocks.push({ selector, vars })
  }
  return blocks
}

const blocks = parseBlocks(css)
const themes = {}
const accents = {}
for (const block of blocks) {
  const theme = block.selector.match(/\[data-theme="([^"]+)"\](?!\[data-accent)/)
  if (theme) {
    themes[theme[1]] ||= {}
    Object.assign(themes[theme[1]], block.vars)
  }
  const accent = block.selector.match(/\[data-theme="([^"]+)"\]\[data-accent="([^"]+)"\]/)
  if (accent) {
    accents[`${accent[1]}:${accent[2]}`] = block.vars
  }
}

function parseHex(hex) {
  let value = hex.slice(1)
  if (value.length === 3)
    value = value
      .split('')
      .map((c) => c + c)
      .join('')
  if (value.length === 8) {
    return [
      parseInt(value.slice(0, 2), 16),
      parseInt(value.slice(2, 4), 16),
      parseInt(value.slice(4, 6), 16),
      parseInt(value.slice(6, 8), 16) / 255,
    ]
  }
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
    1,
  ]
}

function parseRgb(value) {
  const parts = value.match(/[\d.]+/g)?.map(Number) ?? []
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1]
}

function resolve(value, vars, stack = new Set()) {
  const text = value.trim()
  if (/^--[\w-]+$/.test(text)) return resolve(`var(${text})`, vars, stack)
  if (text === 'transparent') return [0, 0, 0, 0]
  if (text.startsWith('#')) return parseHex(text)
  if (text.startsWith('rgb')) return parseRgb(text)
  const varMatch = text.match(/^var\((--[\w-]+)\)$/)
  if (varMatch) {
    const name = varMatch[1]
    if (stack.has(name)) throw new Error(`Ciclo de variables en ${name}`)
    const next = vars[name]
    if (!next && name !== '--focus') throw new Error(`Token no definido: ${name}`)
    stack.add(name)
    const color = resolve(next ?? vars['--accent-strong'], vars, stack)
    stack.delete(name)
    return color
  }
  const mixMatch = text.match(/^color-mix\(in srgb,\s*(.+?)\s+(\d+(?:\.\d+)?)%,\s*(.+)\)$/)
  if (mixMatch) {
    const first = resolve(mixMatch[1], vars, stack)
    const weight = Number(mixMatch[2]) / 100
    const second = resolve(mixMatch[3], vars, stack)
    return mix(first, second, weight)
  }
  throw new Error(`Color no reconocido: ${text}`)
}

function mix(first, second, weight) {
  const alpha = first[3] * weight + second[3] * (1 - weight)
  if (alpha === 0) return [0, 0, 0, 0]
  const channel = (index) =>
    Math.round(
      (first[index] * first[3] * weight + second[index] * second[3] * (1 - weight)) / alpha,
    )
  return [channel(0), channel(1), channel(2), alpha]
}

function over(foreground, background) {
  const alpha = foreground[3]
  if (alpha >= 1) return foreground
  return [
    foreground[0] * alpha + background[0] * (1 - alpha),
    foreground[1] * alpha + background[1] * (1 - alpha),
    foreground[2] * alpha + background[2] * (1 - alpha),
    1,
  ]
}

function luminance(color) {
  const channels = color.slice(0, 3).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function ratio(foreground, background) {
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const surfaceTokens = ['--bg', '--bg-elevated', '--surface', '--surface-2', '--surface-3']
const textTokens = [
  '--ink',
  '--ink-2',
  '--ink-3',
  '--brand-ink',
  '--accent-strong',
  '--gold',
  '--danger',
  '--success',
  '--warning',
  '--info-strong',
  '--link',
]
const softPairs = [
  ['--brand-ink', '--brand-soft'],
  ['--accent-strong', '--accent-soft'],
  ['--success', '--success-soft'],
  ['--danger', '--danger-soft'],
  ['--warning', '--warning-soft'],
  ['--info-strong', '--info-soft'],
  ['--mention-ink', '--mention-bg'],
  ['--code-ink', '--code-bg'],
  ['--ink', '--marked'],
]
const solidPairs = [
  ['--accent-ink', '--accent'],
  ['--on-brand', '--brand'],
  ['--btn-ink', '--btn-bg'],
  ['--btn-ink', '--btn-bg-hover'],
  ['--danger-ink', '--danger-bg'],
  ['--danger-ink', '--danger-bg-hover'],
  ['--rail-badge-ink', '--rail-badge-bg'],
  ['--sidebar-badge-ink', '--sidebar-badge-bg'],
  ['--sidebar-chip-ink', '--sidebar-accent'],
  ['--call-speaking-ink', '--call-speaking-bg'],
]
const sidebarTokens = [
  '--sidebar-ink',
  '--sidebar-muted',
  '--sidebar-faint',
  '--sidebar-accent',
  '--sidebar-mention-ink',
  '--sidebar-connection-ink',
  '--sidebar-star-hover-ink',
  '--sidebar-status-warn',
  '--sidebar-status-online',
  '--sidebar-status-offline',
]
const failures = []
let checks = 0

function check(label, fgName, bgName, minimum = 4.5, vars = {}) {
  checks += 1
  const fg = resolve(fgName, vars)
  const bgColor = resolve(bgName, vars)
  const baseName = bgColor[3] < 1 ? '--surface' : null
  const bg = baseName ? over(bgColor, resolve(baseName, vars)) : bgColor
  const fgOver = over(fg, bg)
  const value = ratio(fgOver, bg)
  if (value < minimum) {
    failures.push(`${label}: ${fgName} sobre ${bgName} = ${value.toFixed(2)} (< ${minimum})`)
  }
}

for (const [theme, themeVars] of Object.entries(themes)) {
  const runs = [[theme, themeVars]]
  for (const [key, accentVars] of Object.entries(accents)) {
    if (key.startsWith(`${theme}:`)) runs.push([key, { ...themeVars, ...accentVars }])
  }
  for (const [label, vars] of runs) {
    for (const surface of surfaceTokens) {
      for (const text of textTokens) check(label, text, surface, 4.5, vars)
    }
    for (const [fg, bg] of softPairs) {
      for (const base of ['--surface', '--bg-elevated']) {
        checks += 1
        const bgColor = over(resolve(bg, vars), resolve(base, vars))
        const fgColor = over(resolve(fg, vars), bgColor)
        const value = ratio(fgColor, bgColor)
        if (value < 4.5) {
          failures.push(`${label}: ${fg} sobre ${bg} (base ${base}) = ${value.toFixed(2)} (< 4.5)`)
        }
      }
    }
    for (const [fg, bg] of solidPairs) check(label, fg, bg, 4.5, vars)
    for (const base of ['--sidebar-bg', '--sidebar-bg-2', '--sidebar-popover-bg']) {
      for (const text of sidebarTokens) check(label, text, base, 4.5, vars)
    }
    for (const text of ['--rail-ink', '--rail-muted', '--rail-logo-ink']) {
      check(label, text, '--rail-bg', 4.5, vars)
    }
    for (const text of ['--media-ink', '--media-muted', '--media-flag', '--media-flag-on']) {
      check(label, text, '--media-bg', 4.5, vars)
    }
    checks += 1
    const chipBg = over(resolve('--media-chip-bg', vars), resolve('--media-bg', vars))
    const chipFg = over(resolve('--media-chip-ink', vars), chipBg)
    if (ratio(chipFg, chipBg) < 4.5) {
      failures.push(
        `${label}: --media-chip-ink sobre --media-chip-bg = ${ratio(chipFg, chipBg).toFixed(2)} (< 4.5)`,
      )
    }
    for (const surface of surfaceTokens) check(label, '--focus', surface, 3, vars)
    for (const base of ['--sidebar-bg', '--sidebar-bg-2', '--sidebar-popover-bg']) {
      check(label, '--sidebar-accent', base, 3, vars)
    }
  }
}

console.log(`\nContraste WCAG AA de apariencia (${checks} comprobaciones)`)
console.log('──────────────────────────────────────────────')
if (failures.length > 0) {
  for (const failure of failures) console.error(`✘ ${failure}`)
  console.error(`\n${failures.length} pares no cumplen el mínimo AA.`)
  process.exit(1)
}
console.log('✔ Textos, acentos, sidebar, medios y foco cumplen AA en todos los temas.\n')
