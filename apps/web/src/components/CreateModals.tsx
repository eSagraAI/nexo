import type {
  ChannelCreationTemplate,
  ChannelSummary,
  CreateWorkspaceResponse,
  CreationTemplate,
  WorkspaceCreationTemplate,
} from '@nexo/shared'
import {
  AlertCircle,
  Check,
  Globe,
  Hash,
  LayoutTemplate,
  LoaderCircle,
  Lock,
  MessageSquare,
  MessagesSquare,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import {
  allTemplatesForKind,
  applyChannelTemplateToDraft,
  buildChannelCreateInput,
  type ChannelDraft,
  channelNameConflictMessage,
  clearChannelTemplateFromDraft,
  emptyChannelDraft,
  normalizeChannelName,
  previewBlankWorkspace,
  previewWorkspaceTemplate,
  templateSummary,
} from '../lib/templates'
import { Modal } from './Modal'
import {
  ChannelTemplatePreviewPanel,
  ColorOptions,
  WorkspaceTemplatePreviewPanel,
  WritePermissionOptions,
} from './TemplatePreview'

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function useTemplateCatalog(workspaceId: string | null) {
  const [templates, setTemplates] = useState<CreationTemplate[]>([])
  const [loading, setLoading] = useState(Boolean(workspaceId))
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    if (!workspaceId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const result = await api.templates(workspaceId)
      setTemplates(result.templates)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setLoading(false)
    }
  }, [workspaceId])
  useEffect(() => {
    void load()
  }, [load])
  return { templates, loading, error, retry: load }
}

function TemplateOptionCard({
  selected,
  onSelect,
  title,
  description,
  meta,
  icon,
  blank = false,
}: {
  selected: boolean
  onSelect: () => void
  title: string
  description: string
  meta: string
  icon?: ReactNode
  blank?: boolean
}) {
  return (
    <button
      type="button"
      className={cn('template-option', selected && 'is-selected', blank && 'is-blank')}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="template-option-top">
        <strong>{title}</strong>
        {selected && (
          <span className="template-option-check" aria-hidden="true">
            <Check size={12} />
          </span>
        )}
      </span>
      <em>{meta}</em>
      <small>{description}</small>
      {icon && <span className="visually-hidden">{icon}</span>}
    </button>
  )
}

export function CreateChannelModal({
  workspaceId,
  existingChannels,
  onClose,
  onCreated,
  onManageTemplates,
}: {
  workspaceId: string
  existingChannels: ChannelSummary[]
  onClose: () => void
  onCreated: (channel: ChannelSummary) => void | Promise<void>
  onManageTemplates: () => void
}) {
  const [draft, setDraft] = useState<ChannelDraft>(() => emptyChannelDraft())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const catalogQuery = useTemplateCatalog(workspaceId)
  const catalog = useMemo(
    () =>
      allTemplatesForKind(catalogQuery.templates, 'channel').filter(
        (template): template is ChannelCreationTemplate => template.kind === 'channel',
      ),
    [catalogQuery.templates],
  )
  const existingNames = useMemo(
    () =>
      existingChannels.filter((channel) => channel.kind !== 'dm').map((channel) => channel.name),
    [existingChannels],
  )
  const selectedTemplate = catalog.find((template) => template.id === draft.templateId) ?? null
  const conflict = channelNameConflictMessage(draft.name, existingNames)

  const selectTemplate = (template: ChannelCreationTemplate | null) => {
    setError(null)
    if (!template) {
      setDraft((current) => clearChannelTemplateFromDraft(current))
      return
    }
    setDraft((current) => applyChannelTemplateToDraft(current, template, selectedTemplate))
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    if (conflict) {
      setError(conflict)
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const channel = await api.createChannel(workspaceId, buildChannelCreateInput(draft))
      await onCreated(channel)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={draft.channelType === 'forum' ? 'Crear un foro' : 'Crear un canal'}
      subtitle={
        draft.channelType === 'forum'
          ? 'Un espacio para preguntas, respuestas y conocimiento compartido.'
          : 'Un lugar con nombre propio. Empieza en blanco o usa una plantilla lista.'
      }
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="create-channel-form"
            className="btn-primary"
            disabled={submitting || Boolean(conflict)}
          >
            {submitting ? (
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={16} aria-hidden="true" />
            )}
            {draft.channelType === 'forum' ? 'Crear foro' : 'Crear canal'}
          </button>
        </>
      }
    >
      <form id="create-channel-form" className="form-stack" onSubmit={submit}>
        <section className="field" aria-label="Plantillas de canal">
          <div className="template-picker-head">
            <h3>Empieza con una plantilla</h3>
            <button type="button" className="template-picker-link" onClick={onManageTemplates}>
              <LayoutTemplate size={14} aria-hidden="true" />
              Gestionar plantillas
            </button>
          </div>
          <div className="template-option-grid">
            <TemplateOptionCard
              selected={selectedTemplate === null}
              onSelect={() => selectTemplate(null)}
              title="Empezar en blanco"
              meta="Sin plantilla"
              description="Solo el nombre, la descripción y los ajustes que elijas."
              blank
            />
            {catalog.map((template) => (
              <TemplateOptionCard
                key={template.id}
                selected={draft.templateId === template.id}
                onSelect={() => selectTemplate(template)}
                title={template.name}
                meta={templateSummary(template)}
                description={template.description}
                icon={<Sparkles size={14} aria-hidden="true" />}
              />
            ))}
          </div>
          {catalogQuery.loading && (
            <small className="template-loading-line" role="status">
              <LoaderCircle size={13} className="spin" aria-hidden="true" />
              Cargando tus plantillas…
            </small>
          )}
          {catalogQuery.error && (
            <div className="template-load-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>No se pudieron cargar las plantillas guardadas: {catalogQuery.error}</span>
              <button
                type="button"
                className="btn-sm btn-ghost"
                onClick={() => void catalogQuery.retry()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Reintentar
              </button>
            </div>
          )}
        </section>

        {selectedTemplate && (
          <div className="template-selected-preview">
            <ChannelTemplatePreviewPanel
              data={selectedTemplate.data}
              name={draft.name || selectedTemplate.data.suggestedName}
              forumNote={draft.channelType === 'forum'}
            />
          </div>
        )}

        <div className="template-editor-grid">
          <label className="field">
            <span>Nombre</span>
            <div className="input-prefix">
              <Hash size={16} aria-hidden="true" />
              <input
                type="text"
                value={draft.name}
                onChange={(event) => {
                  const name = event.target.value
                  setDraft((current) => ({ ...current, name }))
                  if (error) setError(null)
                }}
                placeholder="nuevas-ideas"
                maxLength={60}
                required
                aria-invalid={Boolean(conflict)}
                aria-describedby={conflict ? 'channel-name-conflict' : undefined}
              />
            </div>
            <small>Sin espacios: los huecos se convertirán en guiones.</small>
          </label>

          <label className="field">
            <span>Descripción (opcional)</span>
            <input
              type="text"
              value={draft.description}
              onChange={(event) =>
                setDraft((current) => ({ ...current, description: event.target.value }))
              }
              placeholder={
                draft.channelType === 'forum'
                  ? '¿Sobre qué se pregunta aquí?'
                  : '¿De qué se habla aquí?'
              }
              maxLength={160}
            />
          </label>
        </div>

        {conflict && (
          <div className="form-warning" id="channel-name-conflict" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{conflict}</span>
          </div>
        )}

        <div className="field">
          <h3 className="field-label-text">Color del canal</h3>
          <ColorOptions
            value={draft.color}
            onChange={(color) => setDraft((current) => ({ ...current, color }))}
            label="nuevo-canal"
          />
        </div>

        <fieldset className="field">
          <legend>Tipo de canal</legend>
          <div className="kind-options" role="radiogroup" aria-label="Tipo de canal">
            <label className={cn('kind-option', draft.channelType === 'chat' && 'is-selected')}>
              <input
                type="radio"
                name="channel-type"
                value="chat"
                checked={draft.channelType === 'chat'}
                onChange={() => setDraft((current) => ({ ...current, channelType: 'chat' }))}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <MessageSquare size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Canal de chat</strong>
                <em>Mensajes en tiempo real, con fijados de bienvenida si usas plantilla.</em>
              </span>
              {draft.channelType === 'chat' && (
                <Check size={16} className="kind-check" aria-hidden="true" />
              )}
            </label>
            <label className={cn('kind-option', draft.channelType === 'forum' && 'is-selected')}>
              <input
                type="radio"
                name="channel-type"
                value="forum"
                checked={draft.channelType === 'forum'}
                onChange={() => setDraft((current) => ({ ...current, channelType: 'forum' }))}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <MessagesSquare size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Foro</strong>
                <em>Temas con título, etiquetas, respuestas y solución.</em>
              </span>
              {draft.channelType === 'forum' && (
                <Check size={16} className="kind-check" aria-hidden="true" />
              )}
            </label>
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>Quién puede escribir</legend>
          <WritePermissionOptions
            value={draft.postPermission}
            onChange={(postPermission) => setDraft((current) => ({ ...current, postPermission }))}
            name="channel-post-permission"
          />
        </fieldset>

        <fieldset className="field">
          <legend>Quién puede entrar</legend>
          <div className="kind-options" role="radiogroup" aria-label="Visibilidad del canal">
            <label className={cn('kind-option', draft.kind === 'public' && 'is-selected')}>
              <input
                type="radio"
                name="channel-kind"
                value="public"
                checked={draft.kind === 'public'}
                onChange={() => setDraft((current) => ({ ...current, kind: 'public' }))}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <Globe size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Público</strong>
                <em>Cualquier persona del espacio puede verlo y unirse.</em>
              </span>
              {draft.kind === 'public' && (
                <Check size={16} className="kind-check" aria-hidden="true" />
              )}
            </label>
            <label className={cn('kind-option', draft.kind === 'private' && 'is-selected')}>
              <input
                type="radio"
                name="channel-kind"
                value="private"
                checked={draft.kind === 'private'}
                onChange={() => setDraft((current) => ({ ...current, kind: 'private' }))}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <Lock size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Privado</strong>
                <em>Solo entra quien tú añadas. Ideal para borradores y temas delicados.</em>
              </span>
              {draft.kind === 'private' && (
                <Check size={16} className="kind-check" aria-hidden="true" />
              )}
            </label>
          </div>
        </fieldset>

        {selectedTemplate && draft.name.trim() && !conflict && (
          <p className="template-preview-note">
            Se creará #{normalizeChannelName(draft.name)} con la plantilla «{selectedTemplate.name}
            ». Si ya existiera, Nexo no lo duplicaría.
          </p>
        )}

        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </Modal>
  )
}

export function CreateWorkspaceModal({
  workspaceId,
  onClose,
  onCreated,
  onManageTemplates,
}: {
  workspaceId: string | null
  onClose: () => void
  onCreated: (result: CreateWorkspaceResponse, templateName: string | null) => void | Promise<void>
  onManageTemplates: () => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const catalogQuery = useTemplateCatalog(workspaceId)
  const catalog = useMemo(
    () =>
      allTemplatesForKind(catalogQuery.templates, 'workspace').filter(
        (template): template is WorkspaceCreationTemplate => template.kind === 'workspace',
      ),
    [catalogQuery.templates],
  )
  const selectedTemplate = catalog.find((template) => template.id === selectedTemplateId) ?? null
  const preview = useMemo(
    () =>
      selectedTemplate ? previewWorkspaceTemplate(selectedTemplate.data) : previewBlankWorkspace(),
    [selectedTemplate],
  )

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await api.createWorkspace({
        name,
        description: description || undefined,
        templateId: selectedTemplate?.id,
      })
      await onCreated(result, selectedTemplate?.name ?? null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="Crear otro espacio"
      subtitle="Elige una plantilla lista o empieza en blanco. Podrás cambiar canales y contenidos después."
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="create-workspace-form"
            className="btn-primary"
            disabled={submitting}
          >
            {submitting ? (
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={16} aria-hidden="true" />
            )}
            Crear espacio
          </button>
        </>
      }
    >
      <form id="create-workspace-form" className="form-stack" onSubmit={submit}>
        <div className="template-editor-grid">
          <label className="field">
            <span>Nombre del espacio</span>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Laboratorio de ideas"
              maxLength={60}
              required
            />
          </label>
          <label className="field">
            <span>Descripción (opcional)</span>
            <input
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="¿Para qué es este espacio?"
              maxLength={160}
            />
          </label>
        </div>

        <section className="field" aria-label="Plantilla del espacio">
          <div className="template-picker-head">
            <h3>Plantilla del espacio</h3>
            <button type="button" className="template-picker-link" onClick={onManageTemplates}>
              <LayoutTemplate size={14} aria-hidden="true" />
              Gestionar plantillas
            </button>
          </div>
          <div className="template-option-grid">
            <TemplateOptionCard
              selected={selectedTemplate === null}
              onSelect={() => setSelectedTemplateId(null)}
              title="Empezar en blanco"
              meta="Solo #general"
              description="Un espacio vacío con el canal general para empezar a tu manera."
              blank
            />
            {catalog.map((template) => (
              <TemplateOptionCard
                key={template.id}
                selected={selectedTemplateId === template.id}
                onSelect={() => setSelectedTemplateId(template.id)}
                title={template.name}
                meta={templateSummary(template)}
                description={template.description}
                icon={<Sparkles size={14} aria-hidden="true" />}
              />
            ))}
          </div>
          {catalogQuery.loading && (
            <small className="template-loading-line" role="status">
              <LoaderCircle size={13} className="spin" aria-hidden="true" />
              Cargando tus plantillas…
            </small>
          )}
          {catalogQuery.error && (
            <div className="template-load-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>No se pudieron cargar las plantillas guardadas: {catalogQuery.error}</span>
              <button
                type="button"
                className="btn-sm btn-ghost"
                onClick={() => void catalogQuery.retry()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Reintentar
              </button>
            </div>
          )}
        </section>

        <section aria-label="Vista previa del espacio">
          <h3 className="template-preview-heading">
            Vista previa: {selectedTemplate ? selectedTemplate.name : 'empezar en blanco'}
          </h3>
          <WorkspaceTemplatePreviewPanel preview={preview} />
        </section>

        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </Modal>
  )
}
