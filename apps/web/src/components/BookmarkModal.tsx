import { type Message, SAVED_NOTE_MAX_LENGTH, SAVED_TAG_MAX_LENGTH } from '@nexo/shared'
import { Bookmark, LoaderCircle, Trash2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { ApiError, api } from '../api'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import '../styles/discovery.css'

export interface BookmarkResult {
  saved: boolean
  tag: string
  note: string
}

interface BookmarkModalProps {
  message: Message
  onClose: () => void
  onSaved: (result: BookmarkResult) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

export function BookmarkModal({ message, onClose, onSaved, onToast }: BookmarkModalProps) {
  const [tag, setTag] = useState(message.savedTag ?? '')
  const [note, setNote] = useState(message.savedNote ?? '')
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const excerpt = message.content.replace(/\s+/g, ' ').trim().slice(0, 180) || 'Archivo adjunto'

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setBusy('save')
    try {
      const result = await api.saveMessage(message.id, {
        saved: true,
        tag: tag.trim(),
        note: note.trim(),
      })
      onSaved({ saved: result.saved, tag: result.tag, note: result.note })
      onToast(message.saved ? 'Guardado actualizado.' : 'Mensaje guardado en tu lista.', 'success')
      onClose()
    } catch (error) {
      onToast(error instanceof ApiError ? error.message : 'No se pudo guardar el mensaje.', 'error')
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    if (busy) return
    setBusy('remove')
    try {
      const result = await api.saveMessage(message.id, false)
      onSaved({ saved: result.saved, tag: result.tag, note: result.note })
      onToast('Mensaje quitado de guardados.', 'info')
      onClose()
    } catch (error) {
      onToast(error instanceof ApiError ? error.message : 'No se pudo quitar el guardado.', 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal
      title={message.saved ? 'Editar guardado' : 'Guardar mensaje'}
      subtitle="Solo tú puedes ver tus guardados, etiquetas y notas."
      onClose={onClose}
      footer={
        <div className="bookmark-footer">
          {message.saved && (
            <button
              type="button"
              className="btn-ghost bookmark-remove"
              onClick={() => void remove()}
              disabled={busy !== null}
            >
              {busy === 'remove' ? (
                <LoaderCircle size={15} className="spin" aria-hidden="true" />
              ) : (
                <Trash2 size={15} aria-hidden="true" />
              )}
              Quitar de guardados
            </button>
          )}
          <span className="bookmark-footer-spacer" />
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            disabled={busy !== null}
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="bookmark-form"
            className="btn-primary"
            disabled={busy !== null}
          >
            {busy === 'save' ? (
              <LoaderCircle size={15} className="spin" aria-hidden="true" />
            ) : (
              <Bookmark size={15} aria-hidden="true" />
            )}
            {message.saved ? 'Guardar cambios' : 'Guardar'}
          </button>
        </div>
      }
    >
      <form id="bookmark-form" className="bookmark-form" onSubmit={(event) => void submit(event)}>
        <div className="bookmark-preview">
          <Avatar
            name={message.author.name}
            color={message.author.avatarColor}
            agent={message.author.isAgent}
            size={28}
          />
          <div>
            <strong>{message.author.name}</strong>
            <p>{excerpt}</p>
          </div>
        </div>
        <label className="bookmark-field">
          <span>Etiqueta</span>
          <input
            type="text"
            value={tag}
            onChange={(event) => setTag(event.target.value)}
            maxLength={SAVED_TAG_MAX_LENGTH}
            placeholder="Ej.: Decisiones, Ideas, Para revisar"
            autoComplete="off"
          />
          <em>
            {tag.length}/{SAVED_TAG_MAX_LENGTH}
          </em>
        </label>
        <label className="bookmark-field">
          <span>Nota corta</span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={SAVED_NOTE_MAX_LENGTH}
            rows={3}
            placeholder="¿Por qué lo guardas o qué quieres recordar?"
          />
          <em>
            {note.length}/{SAVED_NOTE_MAX_LENGTH}
          </em>
        </label>
      </form>
    </Modal>
  )
}

export default BookmarkModal
