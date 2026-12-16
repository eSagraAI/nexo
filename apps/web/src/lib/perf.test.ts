import { beforeEach, describe, expect, it } from 'vitest'
import { perfSummary, recordPerf, resetPerf } from './perf'

describe('registro de rendimiento', () => {
  beforeEach(() => {
    resetPerf()
  })

  it('resume las muestras por nombre con p50, p95 y máximo', () => {
    for (let value = 1; value <= 100; value += 1) recordPerf('channel-switch', value)
    recordPerf('send-ack', 12)
    recordPerf('send-ack', 30)
    const summary = perfSummary()
    expect(summary['channel-switch']).toEqual({ count: 100, p50: 50, p95: 95, max: 100 })
    expect(summary['send-ack']).toEqual({ count: 2, p50: 12, p95: 30, max: 30 })
  })

  it('ignora muestras no válidas y vacía el resumen al reiniciar', () => {
    recordPerf('echo', -5)
    recordPerf('echo', Number.NaN)
    expect(perfSummary()).toEqual({})
    recordPerf('echo', 4.567)
    expect(perfSummary().echo).toEqual({ count: 1, p50: 4.57, p95: 4.57, max: 4.57 })
    resetPerf()
    expect(perfSummary()).toEqual({})
  })
})
