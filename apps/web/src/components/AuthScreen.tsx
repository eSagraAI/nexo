import type { InviteInfo, MeResponse } from '@nexo/shared'
import {
  AlertCircle,
  ArrowRight,
  Bolt,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react'
import { type FormEvent, lazy, Suspense, useEffect, useState } from 'react'
import { ApiError, api } from '../api'
import type { DesktopInfo } from '../lib/desktop'
import { Brand } from './Logo'

const SourceImportPanel = lazy(() => import('./SourceImportPanel'))

interface AuthScreenProps {
  inviteCode: string | null
  inviteInfo: InviteInfo | null
  inviteError: string | null
  desktop?: DesktopInfo | null
  onAuthed: (me: MeResponse) => void
}

export function AuthScreen({
  inviteCode,
  inviteInfo,
  inviteError,
  desktop = null,
  onAuthed,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'import'>('register')
  const [importSource, setImportSource] = useState<'nexo' | 'slack' | 'discord'>('nexo')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [inviteInput, setInviteInput] = useState(inviteCode ?? '')
  const [showInviteField, setShowInviteField] = useState(false)
  const [importAvailable, setImportAvailable] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (inviteCode) return
    let cancelled = false
    api
      .importAvailable()
      .then((result) => {
        if (!cancelled) setImportAvailable(result.available)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [inviteCode])

  const switchMode = (next: 'login' | 'register' | 'import') => {
    setMode(next)
    if (next === 'import') setImportSource('nexo')
    setError(null)
  }

  const isSourceImport = mode === 'import' && importSource !== 'nexo'

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    setError(null)
    if (mode === 'import' && !importFile) {
      setError('Elige el archivo ZIP que quieres importar.')
      return
    }
    setSubmitting(true)
    try {
      if (mode === 'import' && importFile) {
        const result = await api.importWorkspace({ name, email, password, file: importFile })
        onAuthed(result.me)
      } else if (mode === 'register') {
        const code = (inviteCode && !inviteError ? inviteCode : inviteInput).trim()
        const result = await api.register({ name, email, password, inviteCode: code || undefined })
        if (code) window.history.replaceState(null, '', '/')
        onAuthed(result.me)
      } else {
        const result = await api.login({ email, password })
        onAuthed(result.me)
      }
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : 'No se pudo completar la acción. Inténtalo de nuevo.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  const isNewAccount = mode === 'register' || mode === 'import'

  return (
    <main className="auth-page">
      <section className="auth-story" aria-label="Presentación de Nexo">
        <div className="auth-story-glow auth-story-glow-one" aria-hidden="true" />
        <div className="auth-story-glow auth-story-glow-two" aria-hidden="true" />
        <div className="auth-story-grid" aria-hidden="true" />

        <header className="auth-brand">
          <Brand size={38} />
          <span className="auth-edition">open source · local</span>
        </header>

        <div className="auth-story-copy">
          <p className="eyebrow">Tu espacio de trabajo, sin ruido</p>
          <h1>
            Las <em>buenas ideas</em> empiezan con una conversación.
          </h1>
          <p className="auth-lede">
            Nexo reúne a tu equipo —y a tus agentes— en un lugar claro, rápido y tuyo. Sin nube
            obligatoria. Sin fricción.
          </p>
        </div>

        <div className="auth-collage" aria-hidden="true">
          <article className="demo-bubble demo-bubble-one">
            <span className="demo-avatar demo-avatar-coral">M</span>
            <div>
              <strong>Marta</strong>
              <p>¿Publicamos la primera versión hoy?</p>
            </div>
            <span className="demo-time">09:41</span>
          </article>
          <article className="demo-bubble demo-bubble-two">
            <span className="demo-avatar demo-avatar-teal">L</span>
            <div>
              <strong>Leo</strong>
              <p>El resumen ya está listo. Solo falta darle al botón ✨</p>
            </div>
            <span className="demo-reaction">🚀 2</span>
          </article>
          <article className="demo-bubble demo-bubble-three">
            <span className="demo-avatar demo-avatar-gold">N</span>
            <div>
              <strong>Nexo</strong>
              <p className="demo-typing">
                <i />
                <i />
                <i />
              </p>
            </div>
            <span className="demo-tag">en directo</span>
          </article>
        </div>

        <ul className="auth-features">
          <li>
            <Bolt size={16} aria-hidden="true" />
            <span>Respuesta instantánea en tu red local</span>
          </li>
          <li>
            <ShieldCheck size={16} aria-hidden="true" />
            <span>Tus datos viven en tu ordenador</span>
          </li>
          <li>
            <Sparkles size={16} aria-hidden="true" />
            <span>Preparado para personas y agentes</span>
          </li>
        </ul>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <div className="auth-card-head">
            <p className="eyebrow">
              {mode === 'import'
                ? 'Recupera tu espacio'
                : mode === 'register'
                  ? 'Empieza en un minuto'
                  : 'Qué bueno verte'}
            </p>
            <h2>
              {mode === 'import'
                ? 'Importa tu espacio'
                : mode === 'register'
                  ? 'Crea tu espacio'
                  : 'Entra en tu espacio'}
            </h2>
            <p className="auth-card-sub">
              {mode === 'import'
                ? importSource === 'nexo'
                  ? 'Sube un ZIP exportado por Nexo en una instalación vacía. Recuperarás canales, mensajes, foros, notas, listas, archivos y miembros.'
                  : 'Sube una exportación de Slack o Discord en una instalación vacía. Verás un resumen antes de importar y podrás cancelar sin dejar el espacio a medias.'
                : mode === 'register'
                  ? 'Tu cuenta y tu primer canal se crean al momento. Todo se queda en este equipo.'
                  : 'Usa tu correo y contraseña. Tu sesión se guarda solo en este navegador.'}
            </p>
          </div>

          {inviteCode && (
            <div className={`invite-banner ${inviteError ? 'is-error' : ''}`}>
              {inviteInfo ? (
                <>
                  <span className="invite-icon">
                    <Users size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <strong>Te invitaron a {inviteInfo.workspaceName}</strong>
                    <p>
                      {inviteInfo.memberCount}{' '}
                      {inviteInfo.memberCount === 1
                        ? 'persona ya está dentro'
                        : 'personas ya están dentro'}
                      . Crea tu cuenta y entras directo.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <AlertCircle size={18} aria-hidden="true" />
                  <div>
                    <strong>Esta invitación no es válida</strong>
                    <p>Puedes crear tu propio espacio igualmente.</p>
                  </div>
                </>
              )}
            </div>
          )}

          {mode === 'import' ? (
            <>
              <div className="auth-import-back">
                <button type="button" className="link-btn" onClick={() => switchMode('register')}>
                  ← Volver a crear una cuenta
                </button>
              </div>
              <div
                className="auth-tabs auth-source-tabs"
                role="tablist"
                aria-label="Origen de la importación"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={importSource === 'nexo'}
                  className={importSource === 'nexo' ? 'is-active' : ''}
                  onClick={() => setImportSource('nexo')}
                >
                  Nexo (.zip)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={importSource === 'slack'}
                  className={importSource === 'slack' ? 'is-active' : ''}
                  onClick={() => setImportSource('slack')}
                >
                  Slack
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={importSource === 'discord'}
                  className={importSource === 'discord' ? 'is-active' : ''}
                  onClick={() => setImportSource('discord')}
                >
                  Discord
                </button>
              </div>
            </>
          ) : (
            <div className="auth-tabs" role="tablist" aria-label="Acceso">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={mode === 'register' ? 'is-active' : ''}
                onClick={() => switchMode('register')}
              >
                Crear cuenta
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'is-active' : ''}
                onClick={() => switchMode('login')}
              >
                Iniciar sesión
              </button>
            </div>
          )}

          {isSourceImport ? (
            <Suspense
              fallback={
                <div className="auth-import-note auth-import-loader" role="status">
                  <LoaderCircle size={16} className="spin" aria-hidden="true" />
                  Cargando importador…
                </div>
              }
            >
              <SourceImportPanel
                key={importSource}
                scope="empty"
                fixedProvider={importSource}
                onEmptyAuthed={onAuthed}
              />
            </Suspense>
          ) : (
            <form className="auth-form" onSubmit={handleSubmit}>
              {isNewAccount && (
                <label className="field">
                  <span>Tu nombre</span>
                  <input
                    type="text"
                    name="name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Ada Lovelace"
                    autoComplete="name"
                    required
                    maxLength={60}
                  />
                </label>
              )}
              <label className="field">
                <span>Correo</span>
                <input
                  type="email"
                  name="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="hola@tucasa.local"
                  autoComplete="email"
                  required
                  maxLength={254}
                />
              </label>
              <label className="field">
                <span>Contraseña</span>
                <div className="password-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={isNewAccount ? 'Mínimo 8 caracteres' : 'Tu contraseña'}
                    autoComplete={isNewAccount ? 'new-password' : 'current-password'}
                    required
                    minLength={isNewAccount ? 8 : 1}
                    maxLength={200}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </label>

              {mode === 'import' && (
                <>
                  <label className="field">
                    <span>Archivo de copia (.zip)</span>
                    <input
                      type="file"
                      accept=".zip,application/zip"
                      onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
                      required
                    />
                  </label>
                  <p className="auth-import-note">
                    Si usas el mismo correo que el propietario original, recuperarás su perfil con
                    la contraseña que escribas. El resto de miembros conserva su perfil, pero no sus
                    contraseñas ni tokens.
                  </p>
                </>
              )}

              {mode === 'register' && !inviteCode && (
                <div className="invite-field">
                  {showInviteField ? (
                    <label className="field">
                      <span>Código de invitación (opcional)</span>
                      <input
                        type="text"
                        name="inviteCode"
                        value={inviteInput}
                        onChange={(event) => setInviteInput(event.target.value.toUpperCase())}
                        placeholder="EJEMPLO: 8F3A9C2B1D"
                        autoComplete="off"
                        maxLength={32}
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setShowInviteField(true)}
                    >
                      Tengo un código de invitación
                    </button>
                  )}
                </div>
              )}

              {error && (
                <div className="form-error" role="alert">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <button type="submit" className="btn-primary auth-submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                    {mode === 'import' ? 'Importando…' : 'Un momento…'}
                  </>
                ) : (
                  <>
                    {mode === 'import'
                      ? 'Importar espacio'
                      : mode === 'register'
                        ? 'Crear mi espacio'
                        : 'Entrar'}
                    <ArrowRight size={18} aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          )}

          {importAvailable && mode !== 'import' && !inviteCode && (
            <div className="auth-import-link">
              <button type="button" className="link-btn" onClick={() => switchMode('import')}>
                ¿Tienes una copia? Importa un espacio desde Nexo, Slack o Discord
              </button>
            </div>
          )}

          <p className="auth-footnote">
            <LockKeyhole size={14} aria-hidden="true" />
            Sin servicios de pago ni nube obligatoria. Tus conversaciones se guardan en una base
            SQLite local.
          </p>
        </div>
        <footer className="auth-legal">
          <span>
            {desktop
              ? `Nexo ${desktop.version} · escritorio conectado`
              : 'Nexo 0.2 · proyecto personal open source'}
          </span>
          <span>Licencia AGPL-3.0</span>
        </footer>
      </section>
    </main>
  )
}
