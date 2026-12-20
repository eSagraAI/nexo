import {
  CHANNEL_COLOR_OPTIONS,
  CHANNEL_TEMPLATES,
  type ChannelCreationTemplate,
  type ChannelTemplateData,
  CREATION_TEMPLATES,
  type CreationTemplate,
  DEFAULT_WORKSPACE_CHANNEL,
  type ForumPostPermission,
  type TemplateKind,
  WORKSPACE_TEMPLATES,
  type WorkspaceCreationTemplate,
  type WorkspaceTemplateChannel,
  type WorkspaceTemplateData,
  type WorkspaceTemplateList,
  type WorkspaceTemplateNote,
} from '@nexo/shared'

export const FALLBACK_CHANNEL_COLOR = CHANNEL_COLOR_OPTIONS[0]

export function normalizeChannelName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

export type WorkspaceChannelPreviewStatus = 'create' | 'skip'
export type WorkspaceChannelSkipReason = 'duplicate' | 'exists' | 'invalid'

export interface WorkspaceChannelPreview {
  key: string
  name: string
  description: string
  color: string
  kind: 'public' | 'private'
  channelType: 'chat' | 'forum'
  postPermission: ForumPostPermission
  guide: string
  pinnedCount: number
  status: WorkspaceChannelPreviewStatus
  skipReason?: WorkspaceChannelSkipReason
  fallback?: boolean
}

export interface WorkspaceTemplatePreview {
  channels: WorkspaceChannelPreview[]
  notes: Array<WorkspaceTemplateNote & { available: boolean; key: string }>
  lists: Array<WorkspaceTemplateList & { available: boolean; key: string }>
  skipped: string[]
  skippedReasons: string[]
}

function previewChannel(
  key: string,
  channel: WorkspaceTemplateChannel,
  status: WorkspaceChannelPreviewStatus,
  skipReason?: WorkspaceChannelSkipReason,
  fallback?: boolean,
): WorkspaceChannelPreview {
  return {
    key,
    name: normalizeChannelName(channel.name),
    description: channel.description,
    color: channel.color,
    kind: channel.kind,
    channelType: channel.channelType,
    postPermission: channel.postPermission,
    guide: channel.guide,
    pinnedCount: channel.pinnedMessages.length + (channel.guide.trim() ? 1 : 0),
    status,
    skipReason,
    fallback,
  }
}

function skipReasonLabel(name: string, reason: WorkspaceChannelSkipReason): string {
  if (reason === 'exists') return `#${name} ya existe en este espacio: se omite.`
  if (reason === 'duplicate') return `#${name} está repetido en la plantilla: se omite.`
  return `«${name}» no es un nombre de canal válido: se omite.`
}

/** Calcula el resultado de aplicar una plantilla de espacio, incluyendo choques de nombre. */
export function previewWorkspaceTemplate(
  data: WorkspaceTemplateData,
  existingNames: string[] = [],
): WorkspaceTemplatePreview {
  const existing = new Set(existingNames.map(normalizeChannelName).filter(Boolean))
  const seen = new Set<string>()
  const source: Array<{ channel: WorkspaceTemplateChannel; fallback?: boolean }> =
    data.channels.map((channel) => ({ channel }))
  if (!source.some(({ channel }) => normalizeChannelName(channel.name) === 'general')) {
    source.unshift({ channel: DEFAULT_WORKSPACE_CHANNEL, fallback: true })
  }
  const channels: WorkspaceChannelPreview[] = []
  const skipped: string[] = []
  const skippedReasons: string[] = []
  for (const { channel, fallback } of source) {
    const name = normalizeChannelName(channel.name)
    const key = `channel-${channels.length}-${name || 'sin-nombre'}`
    if (name.length < 2) {
      const label = channel.name.trim() || 'sin nombre'
      channels.push(previewChannel(key, channel, 'skip', 'invalid', fallback))
      skipped.push(label)
      skippedReasons.push(skipReasonLabel(label, 'invalid'))
      continue
    }
    if (existing.has(name)) {
      channels.push(previewChannel(key, channel, 'skip', 'exists', fallback))
      skipped.push(name)
      skippedReasons.push(skipReasonLabel(name, 'exists'))
      continue
    }
    if (seen.has(name)) {
      channels.push(previewChannel(key, channel, 'skip', 'duplicate', fallback))
      skipped.push(name)
      skippedReasons.push(skipReasonLabel(name, 'duplicate'))
      continue
    }
    seen.add(name)
    channels.push(previewChannel(key, channel, 'create', undefined, fallback))
  }
  const availableNames = new Set(
    channels.filter((channel) => channel.status === 'create').map((channel) => channel.name),
  )
  const notes = data.notes.map((note, index) => ({
    ...note,
    key: `note-${index}-${normalizeChannelName(note.channel)}`,
    available: availableNames.has(normalizeChannelName(note.channel)),
  }))
  const lists = data.lists.map((list, index) => ({
    ...list,
    key: `list-${index}-${normalizeChannelName(list.channel)}`,
    available: availableNames.has(normalizeChannelName(list.channel)),
  }))
  return { channels, notes, lists, skipped, skippedReasons }
}

/** Vista previa de un espacio nuevo sin plantilla: solo #general. */
export function previewBlankWorkspace(): WorkspaceTemplatePreview {
  const preview = previewWorkspaceTemplate({
    channels: [],
    notes: [],
    lists: [],
  })
  return preview
}

export function channelNameConflict(name: string, existingNames: string[]): boolean {
  const normalized = normalizeChannelName(name)
  if (!normalized) return false
  return existingNames.some((existing) => normalizeChannelName(existing) === normalized)
}

export function channelNameConflictMessage(name: string, existingNames: string[]): string | null {
  if (!channelNameConflict(name, existingNames)) return null
  return `Ya existe #${normalizeChannelName(name)} en este espacio. Elige otro nombre; no se creará un canal duplicado.`
}

export interface ChannelDraft {
  name: string
  description: string
  color: string
  kind: 'public' | 'private'
  channelType: 'chat' | 'forum'
  postPermission: ForumPostPermission
  templateId: string | null
  guide: string
  pinnedMessages: string[]
}

export function emptyChannelDraft(): ChannelDraft {
  return {
    name: '',
    description: '',
    color: FALLBACK_CHANNEL_COLOR,
    kind: 'public',
    channelType: 'chat',
    postPermission: 'everyone',
    templateId: null,
    guide: '',
    pinnedMessages: [],
  }
}

/** Rellena un borrador de canal con una plantilla; conserva el nombre si la persona ya lo cambió. */
export function applyChannelTemplateToDraft(
  draft: ChannelDraft,
  template: ChannelCreationTemplate,
  previousTemplate?: ChannelCreationTemplate | null,
): ChannelDraft {
  const currentName = draft.name.trim()
  const previousSuggested = previousTemplate?.data.suggestedName
  const keepName =
    currentName.length > 0 && currentName !== previousSuggested && draft.templateId !== null
  return {
    ...draft,
    name: keepName ? draft.name : template.data.suggestedName,
    description: template.data.description,
    color: template.data.color,
    postPermission: template.data.postPermission,
    templateId: template.id,
    guide: template.data.guide,
    pinnedMessages: [...template.data.pinnedMessages],
  }
}

/** Quita la plantilla activa sin borrar lo que la persona ya haya escrito. */
export function clearChannelTemplateFromDraft(draft: ChannelDraft): ChannelDraft {
  return { ...draft, templateId: null, guide: '', pinnedMessages: [] }
}

export function channelDraftFromTemplate(template: ChannelCreationTemplate): ChannelDraft {
  return applyChannelTemplateToDraft(emptyChannelDraft(), template, null)
}

export function buildChannelCreateInput(draft: ChannelDraft) {
  return {
    name: draft.name,
    description: draft.description || undefined,
    color: draft.color || undefined,
    kind: draft.kind,
    channelType: draft.channelType,
    postPermission: draft.postPermission,
    templateId: draft.templateId ?? undefined,
  }
}

export function pinnedLinesToArray(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

export function arrayToPinnedLines(lines: string[]): string {
  return lines.join('\n')
}

export function emptyChannelTemplateData(): ChannelTemplateData {
  return {
    suggestedName: '',
    description: '',
    color: FALLBACK_CHANNEL_COLOR,
    postPermission: 'everyone',
    pinnedMessages: [],
    guide: '',
  }
}

export function emptyWorkspaceTemplateData(): WorkspaceTemplateData {
  return { channels: [], notes: [], lists: [] }
}

export function cloneTemplateData<T extends ChannelTemplateData | WorkspaceTemplateData>(
  data: T,
): T {
  return JSON.parse(JSON.stringify(data)) as T
}

export function duplicateTemplateName(name: string, existingNames: string[]): string {
  const base = `Copia de ${name}`.slice(0, 57)
  const taken = new Set(existingNames.map((item) => item.trim().toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base} ${index}`.slice(0, 60)
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${base} 99`.slice(0, 60)
}

export function templatesForKind(
  customTemplates: CreationTemplate[],
  kind: TemplateKind,
): { builtin: CreationTemplate[]; workspace: CreationTemplate[]; user: CreationTemplate[] } {
  const builtin = (
    kind === 'workspace' ? WORKSPACE_TEMPLATES : CHANNEL_TEMPLATES
  ) as CreationTemplate[]
  const filtered = customTemplates.filter((template) => template.kind === kind)
  return {
    builtin,
    workspace: filtered.filter((template) => template.scope === 'workspace'),
    user: filtered.filter((template) => template.scope === 'user'),
  }
}

export function allTemplatesForKind(
  customTemplates: CreationTemplate[],
  kind: TemplateKind,
): CreationTemplate[] {
  const catalog = templatesForKind(customTemplates, kind)
  return [...catalog.builtin, ...catalog.workspace, ...catalog.user]
}

export function findTemplateById(
  templates: CreationTemplate[],
  id: string | null,
): CreationTemplate | null {
  if (!id) return null
  return (
    templates.find((template) => template.id === id) ??
    CREATION_TEMPLATES.find((template) => template.id === id) ??
    null
  )
}

export function canEditTemplate(template: CreationTemplate): boolean {
  return template.scope !== 'builtin'
}

export function scopeLabel(template: CreationTemplate): string {
  if (template.scope === 'builtin') return 'Incluida'
  return template.scope === 'workspace' ? 'Del espacio' : 'Mía'
}

export function postPermissionLabel(permission: ForumPostPermission): string {
  return permission === 'moderators' ? 'Solo administradores' : 'Cualquier miembro'
}

export function workspaceTemplateSummary(data: WorkspaceTemplateData): string {
  const parts: string[] = [
    `${data.channels.length} ${data.channels.length === 1 ? 'canal' : 'canales'}`,
  ]
  if (data.notes.length > 0) {
    parts.push(`${data.notes.length} ${data.notes.length === 1 ? 'nota' : 'notas'}`)
  }
  if (data.lists.length > 0) {
    parts.push(`${data.lists.length} ${data.lists.length === 1 ? 'lista' : 'listas'}`)
  }
  return parts.join(' · ')
}

export function channelTemplateSummary(data: ChannelTemplateData): string {
  const pins = data.pinnedMessages.length + (data.guide.trim() ? 1 : 0)
  return `${postPermissionLabel(data.postPermission)} · ${pins} ${pins === 1 ? 'fijado' : 'fijados'}`
}

export function templateSummary(template: CreationTemplate): string {
  return template.kind === 'workspace'
    ? workspaceTemplateSummary(template.data)
    : channelTemplateSummary(template.data)
}
