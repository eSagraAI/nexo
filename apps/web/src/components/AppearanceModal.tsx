import { type AppearancePreferences, NEXO_VERSION, type ResolvedTheme } from '@nexo/shared'
import { Check, LoaderCircle, Palette, RefreshCw, RotateCcw } from 'lucide-react'
import {
  ACCENT_OPTIONS,
  CHAT_FONT_OPTIONS,
  DENSITY_OPTIONS,
  RESOLVED_THEME_LABELS,
  THEME_OPTIONS,
} from '../lib/appearance'
import { cn } from '../lib/format'
import { Modal } from './Modal'
import '../styles/appearance.css'

interface AppearanceModalProps {
  appearance: AppearancePreferences
  resolvedTheme: ResolvedTheme
  saving?: boolean
  error?: string | null
  version?: string
  desktop?: boolean
  onCheckUpdates?: () => void
  onChange: (next: AppearancePreferences) => void
  onClose: () => void
}

export default function AppearanceModal({
  appearance,
  resolvedTheme,
  saving = false,
  error = null,
  version = NEXO_VERSION,
  desktop = false,
  onCheckUpdates,
  onChange,
  onClose,
}: AppearanceModalProps) {
  const resolvedLabel = RESOLVED_THEME_LABELS[resolvedTheme]
  const update = (patch: Partial<AppearancePreferences>) => {
    onChange({ ...appearance, ...patch })
  }

  return (
    <Modal
      title="Ajustes"
      subtitle="Apariencia y actualizaciones. Los cambios de tema se aplican al instante y se guardan en tu cuenta."
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="appearance-save-state" role="status" aria-live="polite">
            {saving ? (
              <>
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
                Guardando…
              </>
            ) : (
              <>
                <Check size={14} aria-hidden="true" />
                Se guarda en tu cuenta
              </>
            )}
          </span>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => onChange({ ...appearance, theme: 'system' })}
          >
            <RotateCcw size={15} aria-hidden="true" />
            Seguir al sistema
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            Listo
          </button>
        </>
      }
    >
      <div className="appearance-modal">
        <section className="appearance-preview" aria-label="Vista previa en vivo">
          <div className="appearance-preview-head">
            <span className="appearance-preview-mark">
              <Palette size={15} aria-hidden="true" />
            </span>
            <strong>Vista previa en vivo</strong>
            <span>
              {resolvedLabel}
              {appearance.theme === 'system' ? ' · según el sistema' : ''}
            </span>
          </div>
          <div className="appearance-preview-chat">
            <div className="message appearance-preview-message">
              <span className="appearance-preview-avatar" aria-hidden="true">
                N
              </span>
              <div className="msg-main">
                <div className="msg-head">
                  <span className="msg-author">Nexo</span>
                  <span className="msg-role">Equipo</span>
                  <span className="msg-time">09:41</span>
                </div>
                <p className="msg-content appearance-preview-text">
                  Así se verán tus mensajes, <span className="mention">@equipo</span> y los acentos
                  en este tema.
                </p>
                <div className="reactions">
                  <span className="reaction-chip is-reacted">
                    <span aria-hidden="true">👋</span> 2
                  </span>
                  <span className="reaction-chip">
                    <span aria-hidden="true">✨</span> 1
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <fieldset className="field appearance-field">
          <legend>Tema</legend>
          <div className="appearance-theme-grid" role="radiogroup" aria-label="Tema">
            {THEME_OPTIONS.map((option) => {
              const selected = appearance.theme === option.value
              return (
                <label
                  key={option.value}
                  className={cn('appearance-option', selected && 'is-selected')}
                >
                  <input
                    type="radio"
                    name="appearance-theme"
                    value={option.value}
                    checked={selected}
                    onChange={() => update({ theme: option.value })}
                    className="visually-hidden"
                  />
                  <span className="appearance-option-check" aria-hidden="true">
                    {selected ? <Check size={13} /> : null}
                  </span>
                  <span className="appearance-option-copy">
                    <strong>{option.label}</strong>
                    <small>{option.description}</small>
                  </span>
                </label>
              )
            })}
          </div>
          {appearance.theme === 'system' && (
            <small>
              Ahora mismo se usa <strong>{resolvedLabel}</strong> según el ajuste de tu sistema.
            </small>
          )}
        </fieldset>

        <div className="appearance-row">
          <fieldset className="field appearance-field">
            <legend>Acento</legend>
            <div className="appearance-accent-list" role="radiogroup" aria-label="Acento">
              {ACCENT_OPTIONS.map((option) => {
                const selected = appearance.accent === option.value
                return (
                  <label
                    key={option.value}
                    className={cn('appearance-accent', selected && 'is-selected')}
                  >
                    <input
                      type="radio"
                      name="appearance-accent"
                      value={option.value}
                      checked={selected}
                      onChange={() => update({ accent: option.value })}
                      className="visually-hidden"
                    />
                    <span
                      className="appearance-accent-dot"
                      style={{ background: option.color }}
                      aria-hidden="true"
                    />
                    <span>{option.label}</span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <fieldset className="field appearance-field">
            <legend>Densidad</legend>
            <div className="appearance-segmented" role="radiogroup" aria-label="Densidad">
              {DENSITY_OPTIONS.map((option) => {
                const selected = appearance.density === option.value
                return (
                  <label
                    key={option.value}
                    className={cn('appearance-segment', selected && 'is-selected')}
                  >
                    <input
                      type="radio"
                      name="appearance-density"
                      value={option.value}
                      checked={selected}
                      onChange={() => update({ density: option.value })}
                      className="visually-hidden"
                    />
                    <strong>{option.label}</strong>
                    <small>{option.description}</small>
                  </label>
                )
              })}
            </div>
          </fieldset>
        </div>

        <fieldset className="field appearance-field">
          <legend>Tamaño de letra del chat</legend>
          <div
            className="appearance-font-list"
            role="radiogroup"
            aria-label="Tamaño de letra del chat"
          >
            {CHAT_FONT_OPTIONS.map((option) => {
              const selected = appearance.chatFontSize === option.value
              return (
                <label
                  key={option.value}
                  className={cn('appearance-font', selected && 'is-selected')}
                  data-size={option.value}
                >
                  <input
                    type="radio"
                    name="appearance-font"
                    value={option.value}
                    checked={selected}
                    onChange={() => update({ chatFontSize: option.value })}
                    className="visually-hidden"
                  />
                  <span className="appearance-font-sample" aria-hidden="true">
                    {option.sample}
                  </span>
                  <span>{option.label}</span>
                </label>
              )
            })}
          </div>
        </fieldset>

        <section className="appearance-updates" aria-label="Actualizaciones">
          <div className="appearance-updates-copy">
            <strong>Nexo {version}</strong>
            <small>
              {desktop
                ? 'Actualizaciones automáticas desde GitHub Releases, firmadas y verificadas.'
                : 'Las actualizaciones automáticas están disponibles en la app de escritorio para Windows.'}
            </small>
          </div>
          {desktop && onCheckUpdates && (
            <button type="button" className="btn-ghost" onClick={onCheckUpdates}>
              <RefreshCw size={15} aria-hidden="true" />
              Buscar actualizaciones
            </button>
          )}
        </section>
      </div>
    </Modal>
  )
}
