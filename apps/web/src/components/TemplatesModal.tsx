import {
  CHANNEL_TEMPLATES,
  type ChannelTemplateData,
  type CreationTemplate,
  type CustomTemplateScope,
  LIST_TEMPLATES,
  TEMPLATE_CHANNELS_MAX,
  TEMPLATE_DESCRIPTION_MAX,
  TEMPLATE_GUIDE_MAX,
  TEMPLATE_LISTS_MAX,
  TEMPLATE_NAME_MAX,
  TEMPLATE_NOTE_CONTENT_MAX,
  TEMPLATE_NOTES_MAX,
  TEMPLATE_PINNED_MAX,
  TEMPLATE_PINNED_MESSAGE_MAX,
  type TemplateKind,
  WORKSPACE_TEMPLATES,
  type WorkspaceTemplateChannel,
  type WorkspaceTemplateData,
} from '@nexo/shared'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  FileText,
  Hash,
  LayoutTemplate,
  ListChecks,
  LoaderCircle,
  MessagesSquare,
  Pencil,
  Plus,
  Save,
  Shield,
  Trash2,
  Users,
} from 'lucide-react'
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import {
  allTemplatesForKind,
  arrayToPinnedLines,
  canEditTemplate,
  cloneTemplateData,
  duplicateTemplateName,
  emptyChannelTemplateData,
  emptyWorkspaceTemplateData,
  FALLBACK_CHANNEL_COLOR,
  normalizeChannelName,
  pinnedLinesToArray,
  postPermissionLabel,
  previewWorkspaceTemplate,
  scopeLabel,
  templateSummary,
  templatesForKind,
} from '../lib/templates'
import { Modal } from './Modal'
import {
  ChannelTemplatePreviewPanel,
  ColorOptions,
  WorkspaceTemplatePreviewPanel,
  WritePermissionOptions,
} from './TemplatePreview'
import '../styles/templates.css'

interface TemplatesModalProps {
  workspaceId: string
  canManageWorkspace: boolean
  initialKind: TemplateKind
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

type EditorState =
  | {
      mode: 'create' | 'edit'
      templateId: string | null
      kind: 'channel'
      scope: CustomTemplateScope
      name: string
      description: string
      data: ChannelTemplateData
    }
  | {
      mode: 'create' | 'edit'
      templateId: string | null
      kind: 'workspace'
      scope: CustomTemplateScope
      name: string
      description: string
      data: WorkspaceTemplateData
    }

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

export default function TemplatesModal({
  workspaceId,
  canManageWorkspace,
  initialKind,
  onClose,
  onToast,
}: TemplatesModalProps) {
  const [kind, setKind] = useState<TemplateKind>(initialKind)
  const [templates, setTemplates] = useState<CreationTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const loadSeqRef = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setLoadError(null)
    try {
      const result = await api.templates(workspaceId)
      if (seq !== loadSeqRef.current) return
      setTemplates(result.templates)
    } catch (caught) {
      if (seq !== loadSeqRef.current) return
      setLoadError(errorMessage(caught))
    } finally {
      if (seq === loadSeqRef.current) setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  const catalog = useMemo(() => allTemplatesForKind(templates, kind), [templates, kind])
  const canEditSelected = (template: CreationTemplate) =>
    canEditTemplate(template) && (template.scope === 'user' || canManageWorkspace)
  const groups = useMemo(() => templatesForKind(templates, kind), [templates, kind])
  const selected = catalog.find((template) => template.id === selectedId) ?? catalog[0] ?? null

  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar de tipo se limpia la selección y el borrado pendiente.
  useEffect(() => {
    setSelectedId(null)
    setDeleteConfirmId(null)
  }, [kind])

  useEffect(() => {
    if (editor || loading) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select')) return
      const tabs = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="tab"][data-template-tab]'),
      )
      if (tabs.length === 0) return
      const current = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true')
      if (current === -1) return
      event.preventDefault()
      const next =
        tabs[(current + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
      next?.focus()
      next?.click()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [editor, loading])

  const openCreate = () => {
    setEditorError(null)
    setEditor(
      kind === 'channel'
        ? {
            mode: 'create',
            templateId: null,
            kind: 'channel',
            scope: canManageWorkspace ? 'workspace' : 'user',
            name: '',
            description: '',
            data: emptyChannelTemplateData(),
          }
        : {
            mode: 'create',
            templateId: null,
            kind: 'workspace',
            scope: canManageWorkspace ? 'workspace' : 'user',
            name: '',
            description: '',
            data: emptyWorkspaceTemplateData(),
          },
    )
  }

  const openDuplicate = (template: CreationTemplate) => {
    const names = templates
      .filter((item) => item.kind === template.kind && item.scope === 'user')
      .map((item) => item.name)
    setEditorError(null)
    setEditor({
      mode: 'create',
      templateId: null,
      kind: template.kind,
      scope: 'user',
      name: duplicateTemplateName(template.name, names),
      description: template.description,
      data: cloneTemplateData(template.data),
    } as EditorState)
  }

  const openEdit = (template: CreationTemplate) => {
    if (!canEditTemplate(template)) return
    if (template.scope === 'workspace' && !canManageWorkspace) return
    setEditorError(null)
    setEditor({
      mode: 'edit',
      templateId: template.id,
      kind: template.kind,
      scope: template.scope as CustomTemplateScope,
      name: template.name,
      description: template.description,
      data: cloneTemplateData(template.data),
    } as EditorState)
  }

  const saveEditor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editor || saving) return
    setEditorError(null)
    setSaving(true)
    try {
      const name = editor.name.trim()
      const description = editor.description.trim()
      const data =
        editor.kind === 'channel'
          ? {
              ...editor.data,
              suggestedName: normalizeChannelName(
                editor.data.suggestedName || editor.data.description,
              ),
              description: editor.data.description.trim(),
              guide: editor.data.guide.trim(),
              pinnedMessages: editor.data.pinnedMessages.map((item) => item.trim()).filter(Boolean),
            }
          : {
              ...editor.data,
              channels: editor.data.channels.map((channel) => ({
                ...channel,
                name: normalizeChannelName(channel.name),
                description: channel.description.trim(),
                guide: channel.guide.trim(),
                pinnedMessages: channel.pinnedMessages.map((item) => item.trim()).filter(Boolean),
              })),
              notes: editor.data.notes.map((note) => ({
                ...note,
                channel: normalizeChannelName(note.channel),
                title: note.title.trim(),
                content: note.content.trim(),
              })),
              lists: editor.data.lists.map((list) => ({
                ...list,
                channel: normalizeChannelName(list.channel),
                title: list.title.trim(),
                description: list.description.trim(),
              })),
            }
      let saved: CreationTemplate
      if (editor.mode === 'create') {
        const result = await api.createTemplate(workspaceId, {
          kind: editor.kind,
          scope: editor.scope,
          name,
          description,
          data,
        })
        saved = result.template
        setTemplates((current) => [...current, saved])
      } else if (editor.templateId) {
        const result = await api.updateTemplate(editor.templateId, { name, description, data })
        saved = result.template
        setTemplates((current) => current.map((item) => (item.id === saved.id ? saved : item)))
      } else {
        return
      }
      setKind(saved.kind)
      setSelectedId(saved.id)
      setEditor(null)
      onToast(
        editor.mode === 'create' ? 'Plantilla guardada.' : 'Plantilla actualizada.',
        'success',
      )
    } catch (caught) {
      setEditorError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  const removeTemplate = async (template: CreationTemplate) => {
    if (deleting || !canEditTemplate(template)) return
    if (template.scope === 'workspace' && !canManageWorkspace) return
    setDeleting(true)
    try {
      await api.deleteTemplate(template.id)
      setTemplates((current) => current.filter((item) => item.id !== template.id))
      setDeleteConfirmId(null)
      setSelectedId(null)
      onToast('Plantilla borrada.', 'success')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const updateEditor = (patch: Partial<EditorState>) => {
    setEditor((current) => (current ? ({ ...current, ...patch } as EditorState) : current))
  }

  const updateChannel = (index: number, patch: Partial<WorkspaceTemplateChannel>) => {
    setEditor((current) => {
      if (!current || current.kind !== 'workspace') return current
      return {
        ...current,
        data: {
          ...current.data,
          channels: current.data.channels.map((channel, itemIndex) =>
            itemIndex === index ? { ...channel, ...patch } : channel,
          ),
        },
      }
    })
  }

  let editorPreview: ReactNode = null
  if (editor) {
    editorPreview =
      editor.kind === 'channel' ? (
        <ChannelTemplatePreviewPanel data={editor.data} />
      ) : (
        <WorkspaceTemplatePreviewPanel preview={previewWorkspaceTemplate(editor.data)} />
      )
  }

  const footer = editor ? (
    <>
      <button type="button" className="btn-ghost" onClick={() => setEditor(null)} disabled={saving}>
        Cancelar
      </button>
      <button type="submit" form="template-editor-form" className="btn-primary" disabled={saving}>
        {saving ? (
          <LoaderCircle size={16} className="spin" aria-hidden="true" />
        ) : (
          <Save size={16} aria-hidden="true" />
        )}
        {saving ? 'Guardando…' : 'Guardar plantilla'}
      </button>
    </>
  ) : (
    <button type="button" className="btn-ghost" onClick={onClose}>
      Cerrar
    </button>
  )

  return (
    <Modal
      title={
        editor ? (editor.mode === 'create' ? 'Nueva plantilla' : 'Editar plantilla') : 'Plantillas'
      }
      subtitle={
        editor
          ? 'Lo que ves a la derecha es exactamente lo que se creará al usar la plantilla.'
          : 'Plantillas incluidas, del espacio y tuyas para crear espacios y canales sin empezar de cero.'
      }
      size="xl"
      onClose={onClose}
      footer={footer}
    >
      {editor ? (
        <form id="template-editor-form" className="template-editor" onSubmit={saveEditor}>
          <div className="template-editor-form">
            <button
              type="button"
              className="template-back-link"
              onClick={() => setEditor(null)}
              disabled={saving}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              Volver a plantillas
            </button>
            <div className="template-editor-grid">
              <label className="field">
                <span>Nombre de la plantilla</span>
                <input
                  type="text"
                  value={editor.name}
                  onChange={(event) => updateEditor({ name: event.target.value })}
                  maxLength={TEMPLATE_NAME_MAX}
                  placeholder={editor.kind === 'workspace' ? 'Mi espacio ideal' : 'Mi canal ideal'}
                  required
                />
              </label>
              <label className="field">
                <span>Descripción corta</span>
                <input
                  type="text"
                  value={editor.description}
                  onChange={(event) => updateEditor({ description: event.target.value })}
                  maxLength={TEMPLATE_DESCRIPTION_MAX}
                  placeholder="¿Para qué sirve esta plantilla?"
                />
              </label>
            </div>

            {editor.mode === 'create' && (
              <fieldset className="field">
                <legend>¿Dónde se guarda?</legend>
                <div
                  className="kind-options template-scope-options"
                  role="radiogroup"
                  aria-label="Dónde se guarda la plantilla"
                >
                  <label className={cn('kind-option', editor.scope === 'user' && 'is-selected')}>
                    <input
                      type="radio"
                      name="template-scope"
                      className="visually-hidden"
                      checked={editor.scope === 'user'}
                      onChange={() => updateEditor({ scope: 'user' })}
                    />
                    <span className="kind-icon">
                      <Users size={17} aria-hidden="true" />
                    </span>
                    <span>
                      <strong>Para mí</strong>
                      <em>Solo tú la ves y puedes usarla en cualquier espacio.</em>
                    </span>
                    {editor.scope === 'user' && (
                      <Check size={16} className="kind-check" aria-hidden="true" />
                    )}
                  </label>
                  <label
                    className={cn(
                      'kind-option',
                      editor.scope === 'workspace' && 'is-selected',
                      !canManageWorkspace && 'is-disabled',
                    )}
                  >
                    <input
                      type="radio"
                      name="template-scope"
                      className="visually-hidden"
                      checked={editor.scope === 'workspace'}
                      disabled={!canManageWorkspace}
                      onChange={() => updateEditor({ scope: 'workspace' })}
                    />
                    <span className="kind-icon">
                      <Shield size={17} aria-hidden="true" />
                    </span>
                    <span>
                      <strong>Para el espacio</strong>
                      <em>
                        {canManageWorkspace
                          ? 'La ve todo el equipo y solo administradores la cambian.'
                          : 'Solo administradores pueden crear plantillas del espacio.'}
                      </em>
                    </span>
                    {editor.scope === 'workspace' && (
                      <Check size={16} className="kind-check" aria-hidden="true" />
                    )}
                  </label>
                </div>
              </fieldset>
            )}

            {editor.mode === 'edit' && (
              <p className="template-scope-fixed">
                <Shield size={14} aria-hidden="true" />
                {editor.scope === 'workspace' ? 'Plantilla del espacio' : 'Plantilla personal'}
              </p>
            )}

            {editor.kind === 'channel' ? (
              <>
                <div className="template-editor-grid">
                  <label className="field">
                    <span>Nombre sugerido del canal</span>
                    <div className="input-prefix">
                      <Hash size={15} aria-hidden="true" />
                      <input
                        type="text"
                        value={editor.data.suggestedName}
                        onChange={(event) =>
                          updateEditor({
                            data: { ...editor.data, suggestedName: event.target.value },
                          } as Partial<EditorState>)
                        }
                        maxLength={60}
                        placeholder="anuncios"
                      />
                    </div>
                    <small>Se propone al usar la plantilla; cada persona puede cambiarlo.</small>
                  </label>
                  <label className="field">
                    <span>Descripción del canal</span>
                    <input
                      type="text"
                      value={editor.data.description}
                      onChange={(event) =>
                        updateEditor({
                          data: { ...editor.data, description: event.target.value },
                        } as Partial<EditorState>)
                      }
                      maxLength={160}
                      placeholder="¿De qué se habla aquí?"
                    />
                  </label>
                </div>
                <div className="field">
                  <h3 className="field-label-text">Color del canal</h3>
                  <ColorOptions
                    value={editor.data.color}
                    onChange={(color) =>
                      updateEditor({ data: { ...editor.data, color } } as Partial<EditorState>)
                    }
                    label="canal"
                  />
                </div>
                <fieldset className="field">
                  <legend>Quién puede escribir</legend>
                  <WritePermissionOptions
                    value={editor.data.postPermission}
                    onChange={(postPermission) =>
                      updateEditor({
                        data: { ...editor.data, postPermission },
                      } as Partial<EditorState>)
                    }
                    name="channel-template-topic-permission"
                  />
                </fieldset>
                <label className="field">
                  <span>Guía corta</span>
                  <textarea
                    value={editor.data.guide}
                    onChange={(event) =>
                      updateEditor({
                        data: { ...editor.data, guide: event.target.value },
                      } as Partial<EditorState>)
                    }
                    rows={3}
                    maxLength={TEMPLATE_GUIDE_MAX}
                    placeholder="Cómo se usa este canal en dos o tres frases."
                  />
                  <small>Se publica como mensaje fijado con el título «Guía del canal».</small>
                </label>
                <label className="field">
                  <span>Fijados de bienvenida</span>
                  <textarea
                    value={arrayToPinnedLines(editor.data.pinnedMessages)}
                    onChange={(event) =>
                      updateEditor({
                        data: {
                          ...editor.data,
                          pinnedMessages: pinnedLinesToArray(event.target.value).slice(
                            0,
                            TEMPLATE_PINNED_MAX,
                          ),
                        },
                      } as Partial<EditorState>)
                    }
                    rows={3}
                    placeholder="Un mensaje por línea (máximo 4)."
                  />
                  <small>
                    Uno por línea, hasta {TEMPLATE_PINNED_MAX} mensajes de{' '}
                    {TEMPLATE_PINNED_MESSAGE_MAX} caracteres.
                  </small>
                </label>
              </>
            ) : (
              <>
                <section className="template-editor-section" aria-label="Canales de la plantilla">
                  <div className="template-editor-section-head">
                    <div>
                      <h3>Canales</h3>
                      <p>Se crean en este orden. #general se añade al inicio si falta.</p>
                    </div>
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      disabled={editor.data.channels.length >= TEMPLATE_CHANNELS_MAX}
                      onClick={() =>
                        updateEditor({
                          data: {
                            ...editor.data,
                            channels: [
                              ...editor.data.channels,
                              {
                                name: '',
                                description: '',
                                color: FALLBACK_CHANNEL_COLOR,
                                kind: 'public',
                                channelType: 'chat',
                                postPermission: 'everyone',
                                guide: '',
                                pinnedMessages: [],
                              },
                            ],
                          },
                        } as Partial<EditorState>)
                      }
                    >
                      <Plus size={14} aria-hidden="true" />
                      Añadir canal
                    </button>
                  </div>
                  {editor.data.channels.length === 0 && (
                    <p className="template-editor-empty">
                      Sin canales propios: la plantilla creará solo #general con la bienvenida por
                      defecto. Añade los que necesites.
                    </p>
                  )}
                  {editor.data.channels.map((channel, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: el editor no reordena canales; se identifican por posición.
                    <div className="template-editor-card" key={`channel-${index}`}>
                      <div className="template-editor-card-head">
                        <strong>
                          {channel.channelType === 'forum' ? (
                            <MessagesSquare size={14} aria-hidden="true" />
                          ) : (
                            <Hash size={14} aria-hidden="true" />
                          )}
                          {normalizeChannelName(channel.name) || 'Canal sin nombre'}
                        </strong>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Quitar canal ${index + 1}`}
                          title="Quitar canal"
                          onClick={() =>
                            updateEditor({
                              data: {
                                ...editor.data,
                                channels: editor.data.channels.filter(
                                  (_, itemIndex) => itemIndex !== index,
                                ),
                              },
                            } as Partial<EditorState>)
                          }
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="template-editor-grid">
                        <label className="field">
                          <span>Nombre del canal</span>
                          <input
                            type="text"
                            value={channel.name}
                            onChange={(event) => updateChannel(index, { name: event.target.value })}
                            maxLength={60}
                            placeholder="nombre-canal"
                          />
                        </label>
                        <label className="field">
                          <span>Descripción</span>
                          <input
                            type="text"
                            value={channel.description}
                            onChange={(event) =>
                              updateChannel(index, { description: event.target.value })
                            }
                            maxLength={160}
                            placeholder="¿De qué se habla aquí?"
                          />
                        </label>
                      </div>
                      <div className="template-editor-grid template-editor-grid-3">
                        <label className="field">
                          <span>Quién escribe</span>
                          <select
                            value={channel.postPermission}
                            onChange={(event) =>
                              updateChannel(index, {
                                postPermission: event.target.value as 'everyone' | 'moderators',
                              })
                            }
                          >
                            <option value="everyone">Cualquier miembro</option>
                            <option value="moderators">Solo administradores</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Tipo</span>
                          <select
                            value={channel.channelType}
                            onChange={(event) =>
                              updateChannel(index, {
                                channelType: event.target.value as 'chat' | 'forum',
                              })
                            }
                          >
                            <option value="chat">Canal de chat</option>
                            <option value="forum">Foro</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Visibilidad</span>
                          <select
                            value={channel.kind}
                            onChange={(event) =>
                              updateChannel(index, {
                                kind: event.target.value as 'public' | 'private',
                              })
                            }
                          >
                            <option value="public">Público</option>
                            <option value="private">Privado</option>
                          </select>
                        </label>
                      </div>
                      <div className="field">
                        <h4 className="field-label-text">Color</h4>
                        <ColorOptions
                          value={channel.color}
                          onChange={(color) => updateChannel(index, { color })}
                          label={`canal-${index}`}
                        />
                      </div>
                      <div className="template-editor-grid">
                        <label className="field">
                          <span>Guía corta</span>
                          <input
                            type="text"
                            value={channel.guide}
                            onChange={(event) =>
                              updateChannel(index, { guide: event.target.value })
                            }
                            maxLength={TEMPLATE_GUIDE_MAX}
                            placeholder="Cómo se usa este canal."
                          />
                        </label>
                        <label className="field">
                          <span>Fijados de bienvenida</span>
                          <input
                            type="text"
                            value={arrayToPinnedLines(channel.pinnedMessages)}
                            onChange={(event) =>
                              updateChannel(index, {
                                pinnedMessages: pinnedLinesToArray(event.target.value).slice(
                                  0,
                                  TEMPLATE_PINNED_MAX,
                                ),
                              })
                            }
                            placeholder="Un mensaje por línea."
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </section>

                <section className="template-editor-section" aria-label="Notas iniciales">
                  <div className="template-editor-section-head">
                    <div>
                      <h3>Notas iniciales</h3>
                      <p>Se crean en el canal indicado. Cada línea será un párrafo.</p>
                    </div>
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      disabled={editor.data.notes.length >= TEMPLATE_NOTES_MAX}
                      onClick={() =>
                        updateEditor({
                          data: {
                            ...editor.data,
                            notes: [
                              ...editor.data.notes,
                              { channel: 'general', title: '', content: '' },
                            ],
                          },
                        } as Partial<EditorState>)
                      }
                    >
                      <Plus size={14} aria-hidden="true" />
                      Añadir nota
                    </button>
                  </div>
                  {editor.data.notes.map((note, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: el editor no reordena notas; se identifican por posición.
                    <div className="template-editor-card" key={`note-${index}`}>
                      <div className="template-editor-card-head">
                        <strong>
                          <FileText size={14} aria-hidden="true" />
                          Nota {index + 1}
                        </strong>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Quitar nota ${index + 1}`}
                          title="Quitar nota"
                          onClick={() =>
                            updateEditor({
                              data: {
                                ...editor.data,
                                notes: editor.data.notes.filter(
                                  (_, itemIndex) => itemIndex !== index,
                                ),
                              },
                            } as Partial<EditorState>)
                          }
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="template-editor-grid">
                        <label className="field">
                          <span>Canal</span>
                          <input
                            type="text"
                            value={note.channel}
                            onChange={(event) =>
                              updateEditor({
                                data: {
                                  ...editor.data,
                                  notes: editor.data.notes.map((item, itemIndex) =>
                                    itemIndex === index
                                      ? { ...item, channel: event.target.value }
                                      : item,
                                  ),
                                },
                              } as Partial<EditorState>)
                            }
                            placeholder="notas"
                          />
                        </label>
                        <label className="field">
                          <span>Título de la nota</span>
                          <input
                            type="text"
                            value={note.title}
                            onChange={(event) =>
                              updateEditor({
                                data: {
                                  ...editor.data,
                                  notes: editor.data.notes.map((item, itemIndex) =>
                                    itemIndex === index
                                      ? { ...item, title: event.target.value }
                                      : item,
                                  ),
                                },
                              } as Partial<EditorState>)
                            }
                            maxLength={120}
                            placeholder="Notas del proyecto"
                          />
                        </label>
                      </div>
                      <label className="field">
                        <span>Contenido</span>
                        <textarea
                          value={note.content}
                          onChange={(event) =>
                            updateEditor({
                              data: {
                                ...editor.data,
                                notes: editor.data.notes.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? { ...item, content: event.target.value }
                                    : item,
                                ),
                              },
                            } as Partial<EditorState>)
                          }
                          rows={2}
                          maxLength={TEMPLATE_NOTE_CONTENT_MAX}
                          placeholder="Objetivos, decisiones y enlaces útiles."
                        />
                      </label>
                    </div>
                  ))}
                </section>

                <section className="template-editor-section" aria-label="Listas iniciales">
                  <div className="template-editor-section-head">
                    <div>
                      <h3>Listas iniciales</h3>
                      <p>
                        Se crean con columnas y una fila vacía si la plantilla de lista lo permite.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      disabled={editor.data.lists.length >= TEMPLATE_LISTS_MAX}
                      onClick={() =>
                        updateEditor({
                          data: {
                            ...editor.data,
                            lists: [
                              ...editor.data.lists,
                              {
                                channel: 'general',
                                title: '',
                                description: '',
                                template: 'tasks',
                              },
                            ],
                          },
                        } as Partial<EditorState>)
                      }
                    >
                      <Plus size={14} aria-hidden="true" />
                      Añadir lista
                    </button>
                  </div>
                  {editor.data.lists.map((list, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: el editor no reordena listas; se identifican por posición.
                    <div className="template-editor-card" key={`list-${index}`}>
                      <div className="template-editor-card-head">
                        <strong>
                          <ListChecks size={14} aria-hidden="true" />
                          Lista {index + 1}
                        </strong>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Quitar lista ${index + 1}`}
                          title="Quitar lista"
                          onClick={() =>
                            updateEditor({
                              data: {
                                ...editor.data,
                                lists: editor.data.lists.filter(
                                  (_, itemIndex) => itemIndex !== index,
                                ),
                              },
                            } as Partial<EditorState>)
                          }
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="template-editor-grid template-editor-grid-3">
                        <label className="field">
                          <span>Canal</span>
                          <input
                            type="text"
                            value={list.channel}
                            onChange={(event) =>
                              updateEditor({
                                data: {
                                  ...editor.data,
                                  lists: editor.data.lists.map((item, itemIndex) =>
                                    itemIndex === index
                                      ? { ...item, channel: event.target.value }
                                      : item,
                                  ),
                                },
                              } as Partial<EditorState>)
                            }
                            placeholder="tareas"
                          />
                        </label>
                        <label className="field">
                          <span>Título de la lista</span>
                          <input
                            type="text"
                            value={list.title}
                            onChange={(event) =>
                              updateEditor({
                                data: {
                                  ...editor.data,
                                  lists: editor.data.lists.map((item, itemIndex) =>
                                    itemIndex === index
                                      ? { ...item, title: event.target.value }
                                      : item,
                                  ),
                                },
                              } as Partial<EditorState>)
                            }
                            maxLength={120}
                            placeholder="Tareas"
                          />
                        </label>
                        <label className="field">
                          <span>Plantilla de lista</span>
                          <select
                            value={list.template}
                            onChange={(event) =>
                              updateEditor({
                                data: {
                                  ...editor.data,
                                  lists: editor.data.lists.map((item, itemIndex) =>
                                    itemIndex === index
                                      ? {
                                          ...item,
                                          template: event.target.value as typeof list.template,
                                        }
                                      : item,
                                  ),
                                },
                              } as Partial<EditorState>)
                            }
                          >
                            {LIST_TEMPLATES.map((template) => (
                              <option key={template.id} value={template.id}>
                                {template.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label className="field">
                        <span>Descripción de la lista</span>
                        <input
                          type="text"
                          value={list.description}
                          onChange={(event) =>
                            updateEditor({
                              data: {
                                ...editor.data,
                                lists: editor.data.lists.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? { ...item, description: event.target.value }
                                    : item,
                                ),
                              },
                            } as Partial<EditorState>)
                          }
                          maxLength={500}
                          placeholder="¿Qué se sigue en esta lista?"
                        />
                      </label>
                    </div>
                  ))}
                </section>
              </>
            )}

            {editorError && (
              <div className="form-error" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{editorError}</span>
              </div>
            )}
          </div>
          <aside className="template-editor-preview" aria-label="Vista previa de la plantilla">
            <h3>Vista previa</h3>
            {editorPreview}
          </aside>
        </form>
      ) : (
        <div className="templates-modal">
          <div className="templates-toolbar">
            <div className="templates-tabs" role="tablist" aria-label="Tipo de plantilla">
              <button
                type="button"
                role="tab"
                data-template-tab
                aria-selected={kind === 'workspace'}
                className={cn('templates-tab', kind === 'workspace' && 'is-active')}
                onClick={() => setKind('workspace')}
              >
                <LayoutTemplate size={15} aria-hidden="true" />
                Espacio
                <span>
                  {WORKSPACE_TEMPLATES.length + groups.workspace.length + groups.user.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                data-template-tab
                aria-selected={kind === 'channel'}
                className={cn('templates-tab', kind === 'channel' && 'is-active')}
                onClick={() => setKind('channel')}
              >
                <Hash size={15} aria-hidden="true" />
                Canal
                <span>
                  {CHANNEL_TEMPLATES.length + groups.workspace.length + groups.user.length}
                </span>
              </button>
            </div>
            <button type="button" className="btn-primary btn-sm" onClick={openCreate}>
              <Plus size={15} aria-hidden="true" />
              Nueva plantilla
            </button>
          </div>

          {loading ? (
            <div className="templates-state" role="status">
              <LoaderCircle size={20} className="spin" aria-hidden="true" />
              Cargando plantillas…
            </div>
          ) : loadError ? (
            <div className="templates-state is-error" role="alert">
              <AlertCircle size={20} aria-hidden="true" />
              <span>{loadError}</span>
              <button type="button" className="btn-sm btn-secondary" onClick={() => void load()}>
                Reintentar
              </button>
            </div>
          ) : (
            <div className="templates-layout">
              <section className="templates-catalog" aria-label="Lista de plantillas">
                <TemplateGroup
                  title="Incluidas"
                  hint="Listas para usar. Puedes verlas y duplicarlas."
                  items={groups.builtin}
                  selectedId={selected?.id ?? null}
                  onSelect={(template) => {
                    setSelectedId(template.id)
                    setDeleteConfirmId(null)
                  }}
                />
                <TemplateGroup
                  title="Del espacio"
                  hint={
                    canManageWorkspace
                      ? 'Las ve todo el equipo. Solo administradores las editan.'
                      : 'Compartidas por administradores. Puedes usarlas y duplicarlas.'
                  }
                  items={groups.workspace}
                  empty="Todavía no hay plantillas compartidas en este espacio."
                  selectedId={selected?.id ?? null}
                  onSelect={(template) => {
                    setSelectedId(template.id)
                    setDeleteConfirmId(null)
                  }}
                />
                <TemplateGroup
                  title="Mías"
                  hint="Solo tú las ves. Puedes usarlas en cualquier espacio."
                  items={groups.user}
                  empty="Aún no has guardado plantillas propias."
                  selectedId={selected?.id ?? null}
                  onSelect={(template) => {
                    setSelectedId(template.id)
                    setDeleteConfirmId(null)
                  }}
                />
              </section>

              <div className="templates-detail">
                {selected ? (
                  <>
                    <div className="templates-detail-head">
                      <div>
                        <span className="template-badge">{scopeLabel(selected)}</span>
                        <h3>{selected.name}</h3>
                        <p>{selected.description || 'Sin descripción.'}</p>
                      </div>
                    </div>
                    <div className="templates-detail-actions">
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        onClick={() => openDuplicate(selected)}
                      >
                        <Copy size={14} aria-hidden="true" />
                        Duplicar
                      </button>
                      {canEditSelected(selected) && (
                        <>
                          <button
                            type="button"
                            className="btn-sm btn-secondary"
                            onClick={() => openEdit(selected)}
                          >
                            <Pencil size={14} aria-hidden="true" />
                            Editar
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger-soft"
                            onClick={() => setDeleteConfirmId(selected.id)}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            Borrar
                          </button>
                        </>
                      )}
                    </div>
                    {deleteConfirmId === selected.id && (
                      <div
                        className="template-delete-confirm"
                        role="alertdialog"
                        aria-label="Confirmar borrado de plantilla"
                      >
                        <span>
                          ¿Borrar «{selected.name}»? Esta acción no se puede deshacer. Los espacios
                          y canales ya creados no cambian.
                        </span>
                        <div>
                          <button
                            type="button"
                            className="btn-sm btn-ghost"
                            onClick={() => setDeleteConfirmId(null)}
                            disabled={deleting}
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            onClick={() => void removeTemplate(selected)}
                            disabled={deleting}
                            data-autofocus
                          >
                            {deleting ? (
                              <LoaderCircle size={14} className="spin" aria-hidden="true" />
                            ) : (
                              <Trash2 size={14} aria-hidden="true" />
                            )}
                            Borrar plantilla
                          </button>
                        </div>
                      </div>
                    )}
                    {selected.kind === 'workspace' ? (
                      <WorkspaceTemplatePreviewPanel
                        preview={previewWorkspaceTemplate(selected.data)}
                      />
                    ) : (
                      <ChannelTemplatePreviewPanel data={selected.data} />
                    )}
                  </>
                ) : (
                  <div className="templates-state">
                    <LayoutTemplate size={22} aria-hidden="true" />
                    No hay plantillas de este tipo.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

function TemplateGroup({
  title,
  hint,
  items,
  empty,
  selectedId,
  onSelect,
}: {
  title: string
  hint: string
  items: CreationTemplate[]
  empty?: string
  selectedId: string | null
  onSelect: (template: CreationTemplate) => void
}) {
  return (
    <section className="templates-group" aria-label={title}>
      <div className="templates-group-head">
        <h3>{title}</h3>
        <span>{items.length}</span>
      </div>
      <p>{hint}</p>
      {items.length === 0 && empty ? (
        <p className="templates-group-empty">{empty}</p>
      ) : (
        <div className="templates-group-list">
          {items.map((template) => (
            <button
              key={template.id}
              type="button"
              className={cn('template-card', template.id === selectedId && 'is-selected')}
              aria-pressed={template.id === selectedId}
              onClick={() => onSelect(template)}
            >
              <span className="template-card-icon">
                {template.kind === 'workspace' ? (
                  <LayoutTemplate size={16} aria-hidden="true" />
                ) : (
                  <Hash size={16} aria-hidden="true" />
                )}
              </span>
              <span className="template-card-body">
                <strong>{template.name}</strong>
                <em>{template.description || 'Sin descripción.'}</em>
                <small>{templateSummary(template)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
