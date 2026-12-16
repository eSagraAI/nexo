import { EMOJI_CHOICES } from '@nexo/shared'
import { useEffect } from 'react'
import { cn } from '../lib/format'

interface EmojiPickerProps {
  onPick: (emoji: string) => void
  onClose: () => void
  align?: 'left' | 'right'
  className?: string
}

export function EmojiPicker({ onPick, onClose, align = 'left', className }: EmojiPickerProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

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
        <div className="emoji-grid">
          {EMOJI_CHOICES.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="emoji-choice"
              onClick={() => {
                onPick(emoji)
                onClose()
              }}
              aria-label={`Reaccionar con ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
