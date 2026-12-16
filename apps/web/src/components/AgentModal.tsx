import type { AgentCredentialsResponse, AgentSummary, BootstrapResponse, User } from '@nexo/shared'
import { Bot, Check, Copy, LoaderCircle, MessageCircle } from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import { Modal } from './Modal'

interface AgentModalProps {
  boot: BootstrapResponse
  me: User
  initialChannelId: string | null
  onClose: () => void
  onCreated: (agent: AgentSummary) => void | Promise<void>
  onOpenDm: (userId: string) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

export function AgentModal({
  boot,
  me,
  initialChannelId,
  onClose,
  onCreated,
  onOpenDm,
  onToast,
}: AgentModalProps) {
  const eligibleChannels = useMemo(
    () => boot.channels.filter((channel) => channel.memberIds.includes(me.id)),
    [boot.channels, me.id],
  )
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => {
    const initial = new Set<string>()
    if (initialChannelId && eligibleChannels.some((channel) => channel.id === initialChannelId)) {
      initial.add(initialChannelId)
    }
    return initial
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<AgentCredentialsResponse | null>(null)
  const [copied, setCopied] = useState(false)

  const toggleChannel = (channelId: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(channelId)) next.delete(channelId)
      else next.add(channelId)
      return next
    })
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    setError(null)
    setSubmitting(true)
    try {
      const result = await api.createAgent(boot.workspace.id, {
        name,
        title: title.trim() || undefined,
        description: description.trim() || undefined,
        channelIds: [...selected],
      })
      setCreated(result)
      await onCreated(result.agent)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSubmitting(false)
    }
  }

  const copyToken = async () => {
    if (!created) return
    try {
      await navigator.clipboard.writeText(created.token)
      setCopied(true)
      onToast('Token copiado al portapapeles.', 'info')
    } catch {
      onToast('No se pudo copiar el token. Selecciónalo y cópialo a mano.', 'error')
    }
  }

  if (created) {
    const commands = [
      `pnpm agent:demo -- --token ${created.token}`,
      `pnpm agent:claude -- --token ${created.token}`,
      `pnpm agent:codex -- --token ${created.token}`,
    ]
    return (
      <Modal
        title={`${created.agent.name} ya está en Nexo`}
        subtitle="Conecta su agente ACP con el token. El token se muestra solo esta vez."
        onClose={onClose}
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onOpenDm(created.agent.id)}
            >
              <MessageCircle size={15} aria-hidden="true" />
              Abrir mensaje directo
            </button>
            <button type="button" className="btn-primary" onClick={onClose}>
              Listo
            </button>
          </>
        }
      >
        <div className="agent-success">
          <div className="agent-token-box">
            <span>Token del agente (cópialo ahora)</span>
            <div className="agent-token-row">
              <code>{created.token}</code>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void copyToken()}
              >
                {copied ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>

          <div className="agent-commands">
            <p>
              <strong>1. Arranca el agente en tu equipo</strong> desde la carpeta del proyecto y
              pega uno de estos comandos:
            </p>
            {commands.map((command, index) => (
              <div className="agent-command-row" key={command}>
                <code className="agent-command">{command}</code>
                <em>
                  {index === 0
                    ? 'Demostración local, gratis y sin cuentas.'
                    : index === 1
                      ? 'Claude Code (requiere tu sesión o clave de Anthropic).'
                      : 'Codex (requiere tu inicio de sesión o clave de OpenAI).'}
                </em>
              </div>
            ))}
          </div>

          <p className="agent-note">
            <Bot size={14} aria-hidden="true" />
            El agente solo verá los canales marcados. Si pierdes el token, rótalo desde el panel de
            agentes.
          </p>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      title="Crear un agente"
      subtitle="Un agente es un miembro más: tiene perfil, canales y responde cuando lo mencionan o en mensaje directo."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="create-agent-form"
            className="btn-primary"
            disabled={submitting}
          >
            {submitting ? (
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
            ) : (
              <Bot size={16} aria-hidden="true" />
            )}
            Crear agente
          </button>
        </>
      }
    >
      <form id="create-agent-form" className="form-stack" onSubmit={submit}>
        <label className="field">
          <span>Nombre</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Demo"
            maxLength={60}
            required
          />
          <small>Las menciones usan el primer nombre: @Demo.</small>
        </label>

        <div className="field-row">
          <label className="field">
            <span>Cargo (opcional)</span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Agente de apoyo"
              maxLength={80}
            />
          </label>
          <label className="field">
            <span>Descripción (opcional)</span>
            <input
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Resume canales y pide permiso antes de escribir"
              maxLength={200}
            />
          </label>
        </div>

        <fieldset className="field">
          <legend>Canales donde puede participar</legend>
          {eligibleChannels.length === 0 ? (
            <p className="agent-note">Únete primero a un canal para poder añadir el agente.</p>
          ) : (
            <div className="agent-channel-grid">
              {eligibleChannels.map((channel) => {
                const checked = selected.has(channel.id)
                return (
                  <label
                    key={channel.id}
                    className={cn('agent-channel-option', checked && 'is-selected')}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleChannel(channel.id)}
                    />
                    <span>
                      <strong>#{channel.name}</strong>
                      <em>{channel.kind === 'private' ? 'Privado' : 'Público'}</em>
                    </span>
                  </label>
                )
              })}
            </div>
          )}
          <small>
            Solo verá el historial y los mensajes nuevos de los canales marcados. Los mensajes
            directos se abren aparte.
          </small>
        </fieldset>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
