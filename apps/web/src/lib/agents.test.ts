import { AGENT_DEFAULT_LIMITS, type AgentSummary } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import { formatLimitAlert, formatUsage, toolKindLabel } from './agents'

function sampleAgent(overrides: Partial<AgentSummary> = {}): AgentSummary {
  return {
    id: 'agent-1',
    workspaceId: 'ws-1',
    name: 'Demo',
    title: 'Apoyo',
    description: '',
    avatarColor: '#123456',
    adapterName: 'fake-acp',
    adapterVersion: '1.0.0',
    createdBy: 'user-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    online: true,
    channelIds: ['c1'],
    activeTurnId: null,
    testMode: false,
    limits: { ...AGENT_DEFAULT_LIMITS },
    usage: {
      turnsLastHour: 0,
      turnsLastDay: 0,
      tokensLastDay: 0,
      costLastDayUsd: 0,
      hourResetAt: null,
      dayResetAt: null,
    },
    limitStatus: { level: 'ok', alerts: [] },
    approvalRules: [],
    ...overrides,
  }
}

describe('avisos de límites de agentes en el panel', () => {
  it('formatea avisos de cerca del límite y de límite alcanzado', () => {
    expect(
      formatLimitAlert({
        kind: 'turns_hour',
        level: 'near',
        used: 4,
        limit: 5,
        resetsAt: null,
      }),
    ).toBe('Cerca del límite: 4 de 5 turnos/hora')
    expect(
      formatLimitAlert({
        kind: 'tokens_day',
        level: 'reached',
        used: 120,
        limit: 100,
        resetsAt: null,
      }),
    ).toBe('Límite alcanzado: 120 de 100 tokens/día')
    expect(
      formatLimitAlert({
        kind: 'cost_day',
        level: 'near',
        used: 0.006,
        limit: 0.005,
        resetsAt: null,
      }),
    ).toBe('Cerca del límite: 0.01 de 0.005 USD/día')
  })

  it('resume el uso de turnos y etiquetas de herramientas', () => {
    const agent = sampleAgent({
      usage: {
        turnsLastHour: 3,
        turnsLastDay: 12,
        tokensLastDay: 500,
        costLastDayUsd: 0.25,
        hourResetAt: null,
        dayResetAt: null,
      },
    })
    expect(formatUsage(agent)).toBe('Turnos 3/60 hora · 12/300 día')
    expect(toolKindLabel('execute')).toBe('Ejecutar')
    expect(toolKindLabel('custom')).toBe('custom')
  })
})
