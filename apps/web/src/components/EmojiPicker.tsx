import { EMOJI_CHOICES } from '@nexo/shared'
import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useCustomEmojis } from '../lib/emoji-context'
import { cn, normalizeText } from '../lib/format'

interface EmojiPickerProps {
  onPick: (emoji: string) => void
  onClose: () => void
  align?: 'left' | 'right'
  className?: string
}

export function EmojiPicker({ onPick, onClose, align = 'left', className }: EmojiPickerProps) {
  const customEmojis = useCustomEmojis()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (customEmojis.length > 0) searchRef.current?.focus()
  }, [customEmojis.length])

  const needle = normalizeText(query)
  const filteredCustom = useMemo(() => {
    if (!needle) return customEmojis
    return customEmojis.filter((emoji) => normalizeText(emoji.name).includes(needle))
  }, [customEmojis, needle])

  const pick = (emoji: string) => {
    onPick(emoji)
    onClose()
  }

  return (
    <>
      <button
        type="button"
        className="popover-backdrop"
        aria-label="Cerrar selector de emoji"
        onClick={onClose}
      />
      <div
        className={cn('emoji-popover', align === 'right' && 'align-right', className)}
        role="dialog"
        aria-label="Elegir emoji"
      >
        {customEmojis.length > 0 && (
          <div className="emoji-picker-search">
            <Search size={13} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar emojis del espacio"
              aria-label="Buscar emojis personalizados"
            />
          </div>
        )}
        {query.trim() === '' && (
          <div className="emoji-grid">
            {EMOJI_CHOICES.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="emoji-choice"
                onClick={() => pick(emoji)}
                aria-label={`Reaccionar con ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        {(customEmojis.length > 0 || needle.length > 0) && (
          <div className="emoji-custom-section">
            <span className="emoji-section-title">
              {needle ? `Resultados para «${query.trim()}»` : 'Personalizados'}
            </span>
            {filteredCustom.length === 0 ? (
              <p className="emoji-picker-empty">No hay emojis personalizados con ese nombre.</p>
            ) : (
              <div className="emoji-grid emoji-custom-grid">
                {filteredCustom.map((emoji) => (
                  <button
                    key={emoji.id}
                    type="button"
                    className="emoji-choice is-custom"
                    onClick={() => pick(`:${emoji.name}:`)}
                    aria-label={`Reaccionar con :${emoji.name}:`}
                    title={`:${emoji.name}:`}
                  >
                    <img src={emoji.url} alt="" loading="lazy" draggable={false} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )
}
