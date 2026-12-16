export interface PerfEntry {
  name: string
  ms: number
  at: number
}

export interface PerfSummary {
  count: number
  p50: number
  p95: number
  max: number
}

export interface NexoPerf {
  entries: PerfEntry[]
  record: (name: string, ms: number) => void
  summary: () => Record<string, PerfSummary>
  reset: () => void
}

declare global {
  interface Window {
    __nexoPerf?: NexoPerf
  }
}

const MAX_ENTRIES = 400
const entries: PerfEntry[] = []

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function percentile(sorted: number[], ratio: number): number {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))
  return round(sorted[index] ?? 0)
}

export function recordPerf(name: string, ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return
  entries.push({ name, ms: round(ms), at: Date.now() })
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
}

export function resetPerf(): void {
  entries.length = 0
}

export function perfSummary(): Record<string, PerfSummary> {
  const grouped = new Map<string, number[]>()
  for (const entry of entries) {
    const list = grouped.get(entry.name)
    if (list) list.push(entry.ms)
    else grouped.set(entry.name, [entry.ms])
  }
  const summary: Record<string, PerfSummary> = {}
  for (const [name, values] of grouped) {
    const sorted = [...values].sort((left, right) => left - right)
    summary[name] = {
      count: sorted.length,
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      max: round(sorted[sorted.length - 1] ?? 0),
    }
  }
  return summary
}

export function installPerf(): void {
  if (typeof window === 'undefined') return
  window.__nexoPerf = {
    entries,
    record: recordPerf,
    summary: perfSummary,
    reset: resetPerf,
  }
}
