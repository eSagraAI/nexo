import type { AgentApprovalPolicy, AgentLimitAlert, AgentSummary } from '@nexo/shared'

const LIMIT_UNITS: Record<AgentLimitAlert['kind'], string> = {
  turns_hour: 'turnos/hora',
  turns_day: 'turnos/día',
  tokens_day: 'tokens/día',
  cost_day: 'USD/día',
}

export const POLICY_LABELS: Record<AgentApprovalPolicy, string> = {
  always: 'Preguntar siempre',
  never: 'Permitir siempre',
  outside_test: 'Solo fuera de prueba',
}

export const TOOL_KIND_LABELS: Record<string, string> = {
  '*': 'Cualquier herramienta',
  read: 'Leer',
  search: 'Buscar',
  think: 'Razonar',
  edit: 'Editar',
  delete: 'Borrar',
  move: 'Mover',
  execute: 'Ejecutar',
  fetch: 'Descargar',
  switch_mode: 'Cambiar modo',
  other: 'Otra',
}

export function toolKindLabel(kind: string): string {
  return TOOL_KIND_LABELS[kind] ?? kind
}

export function formatLimitAlert(alert: AgentLimitAlert): string {
  const unit = LIMIT_UNITS[alert.kind]
  const used = alert.kind === 'cost_day' ? alert.used.toFixed(2) : alert.used
  const limit = alert.limit
  const prefix = alert.level === 'reached' ? 'Límite alcanzado' : 'Cerca del límite'
  return `${prefix}: ${used} de ${limit} ${unit}`
}

export function formatUsage(agent: AgentSummary): string {
  return `Turnos ${agent.usage.turnsLastHour}/${agent.limits.maxTurnsPerHour} hora · ${agent.usage.turnsLastDay}/${agent.limits.maxTurnsPerDay} día`
}
