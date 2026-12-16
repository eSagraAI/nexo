import type {
  AutomationAction,
  AutomationActionType,
  AutomationRule,
  AutomationRunStatus,
  AutomationStepStatus,
  AutomationTriggerConfig,
  AutomationTriggerType,
  BootstrapResponse,
} from '@nexo/shared'
import { formatFullDate, formatRelativeShort } from './time'

export interface AutomationOption<T extends string> {
  value: T
  label: string
  description: string
}

export const TRIGGER_OPTIONS: AutomationOption<AutomationTriggerType>[] = [
  {
    value: 'message',
    label: 'Mensaje publicado',
    description: 'Cuando alguien escribe en un canal y cumple una condición.',
  },
  {
    value: 'forum_topic',
    label: 'Tema de foro abierto',
    description: 'Cuando se abre un tema nuevo en un foro.',
  },
  {
    value: 'forum_reply',
    label: 'Respuesta en un tema',
    description: 'Cuando alguien responde en un tema de foro.',
  },
  {
    value: 'list_row_added',
    label: 'Fila añadida a una lista',
    description: 'Cuando se crea una fila en una lista.',
  },
  {
    value: 'list_row_updated',
    label: 'Fila actualizada en una lista',
    description: 'Cuando cambia una fila de una lista.',
  },
  {
    value: 'schedule_once',
    label: 'Hora fija (una vez)',
    description: 'Se ejecuta una sola vez en una fecha y hora concretas.',
  },
  {
    value: 'schedule_daily',
    label: 'Cada día a una hora',
    description: 'Se ejecuta todos los días a la hora que elijas.',
  },
]

export const ACTION_OPTIONS: AutomationOption<AutomationActionType>[] = [
  {
    value: 'send_message',
    label: 'Enviar mensaje a un canal',
    description: 'Publica un mensaje con datos del disparo.',
  },
  {
    value: 'create_list_row',
    label: 'Crear una fila en una lista',
    description: 'Añade una fila con los valores que definas.',
  },
  {
    value: 'create_forum_topic',
    label: 'Abrir un tema de foro',
    description: 'Crea un tema nuevo con título y contenido.',
  },
  {
    value: 'notify_person',
    label: 'Avisar a una persona',
    description: 'Le envía un mensaje directo y un aviso en directo.',
  },
  {
    value: 'mention_agent',
    label: 'Mencionar a un agente',
    description: 'Publica una mención para que el agente responda con el contexto.',
  },
]

export const TEMPLATE_VARIABLES: Array<{ token: string; label: string }> = [
  { token: '{{autor}}', label: 'Autor' },
  { token: '{{canal}}', label: 'Canal' },
  { token: '{{texto}}', label: 'Texto' },
  { token: '{{enlace}}', label: 'Enlace' },
  { token: '{{titulo}}', label: 'Título' },
  { token: '{{tema}}', label: 'Tema' },
  { token: '{{lista}}', label: 'Lista' },
  { token: '{{fila}}', label: 'Fila' },
  { token: '{{fecha}}', label: 'Fecha' },
  { token: '{{disparador}}', label: 'Disparador' },
]

export function triggerLabel(type: AutomationTriggerType): string {
  return TRIGGER_OPTIONS.find((option) => option.value === type)?.label ?? type
}

export function actionLabel(type: AutomationActionType): string {
  return ACTION_OPTIONS.find((option) => option.value === type)?.label ?? type
}

export function runStatusLabel(status: AutomationRunStatus): string {
  if (status === 'success') return 'Correcta'
  if (status === 'partial') return 'Parcial'
  if (status === 'failed') return 'Fallida'
  return 'Omitida'
}

export function stepStatusLabel(status: AutomationStepStatus): string {
  if (status === 'success') return 'Hecha'
  if (status === 'failed') return 'Error'
  return 'Omitida'
}

export function formatAutomationDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return formatFullDate(iso)
}

export function formatAutomationRelative(iso: string): string {
  return formatRelativeShort(iso)
}

function channelLabel(boot: BootstrapResponse, channelId: string | null | undefined): string {
  if (!channelId) return ''
  const channel = [...boot.channels, ...boot.dms].find((item) => item.id === channelId)
  if (!channel) return 'un canal'
  return channel.kind === 'dm' ? `DM con ${channel.name}` : `#${channel.name}`
}

function memberLabel(boot: BootstrapResponse, userId: string | null | undefined): string {
  if (!userId) return ''
  return boot.members.find((member) => member.id === userId)?.name ?? 'una persona'
}

export function describeTrigger(
  type: AutomationTriggerType,
  config: AutomationTriggerConfig,
  boot: BootstrapResponse,
): string {
  if (type === 'message') {
    const parts: string[] = []
    if (config.channelId) parts.push(channelLabel(boot, config.channelId))
    if (config.contains) parts.push(`contiene «${config.contains}»`)
    if (config.authorId) parts.push(`lo escribe ${memberLabel(boot, config.authorId)}`)
    if (config.tag) parts.push(`etiqueta #${config.tag}`)
    return parts.length > 0 ? parts.join(' · ') : 'Cualquier mensaje'
  }
  if (type === 'forum_topic' || type === 'forum_reply') {
    return config.channelId ? channelLabel(boot, config.channelId) : 'Cualquier foro'
  }
  if (type === 'list_row_added' || type === 'list_row_updated') {
    return config.listId ? 'Una lista concreta' : 'Cualquier lista'
  }
  if (type === 'schedule_once') {
    return config.at ? formatAutomationDate(config.at) : 'Sin hora'
  }
  return `Cada día a las ${config.time ?? '09:00'}${config.timezone ? ` (${config.timezone})` : ''}`
}

export function describeAction(action: AutomationAction, boot: BootstrapResponse): string {
  const config = action.config
  if (action.type === 'send_message') {
    return `Enviar a ${channelLabel(boot, config.channelId) || 'un canal'}`
  }
  if (action.type === 'create_list_row') {
    return 'Crear una fila en una lista'
  }
  if (action.type === 'create_forum_topic') {
    return `Abrir tema en ${channelLabel(boot, config.forumChannelId) || 'un foro'}`
  }
  if (action.type === 'notify_person') {
    return `Avisar a ${memberLabel(boot, config.userId) || 'una persona'}`
  }
  return `Mencionar a ${memberLabel(boot, config.agentId) || 'un agente'} en ${channelLabel(boot, config.channelId) || 'un canal'}`
}

export function ruleSummary(rule: AutomationRule, boot: BootstrapResponse): string {
  const trigger = describeTrigger(rule.triggerType, rule.triggerConfig, boot)
  const actions = rule.actions.map((action) => describeAction(action, boot)).join(' → ')
  return `${trigger} → ${actions}`
}
