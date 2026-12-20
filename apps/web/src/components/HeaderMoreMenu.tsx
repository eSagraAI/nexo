import { MoreHorizontal } from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'

export interface HeaderMoreItem {
  label: string
  icon?: ReactNode
  onSelect?: () => void
  disabled?: boolean
  /** Si se define, el elemento es una opción de radio con marca de selección. */
  checked?: boolean
  heading?: boolean
  separatorBefore?: boolean
}

interface HeaderMoreMenuProps {
  label: string
  items: HeaderMoreItem[]
}

/** Menú de acciones secundarias de la cabecera; en escritorio las acciones van sueltas. */
export function HeaderMoreMenu({ label, items }: HeaderMoreMenuProps) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const closeAndFocus = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeAndFocus()
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      closeAndFocus()
    }
  }

  return (
    <div className="chat-more-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="icon-btn chat-more-btn"
        onClick={() => setOpen((current) => !current)}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="chat-more-menu"
          role="menu"
          aria-label={label}
          ref={menuRef}
          onKeyDown={onKeyDown}
        >
          {items.map((item) => {
            if (item.heading) {
              return (
                <div
                  key={`heading-${item.label}`}
                  className="chat-more-heading"
                  role="presentation"
                >
                  {item.separatorBefore && <span className="chat-more-sep" aria-hidden="true" />}
                  {item.label}
                </div>
              )
            }
            const radio = item.checked !== undefined
            if (radio) {
              return (
                <button
                  key={item.label}
                  type="button"
                  role="menuitemradio"
                  aria-checked={item.checked === true}
                  disabled={item.disabled}
                  className={item.checked ? 'is-checked' : undefined}
                  onClick={() => {
                    setOpen(false)
                    item.onSelect?.()
                  }}
                >
                  <span className="menu-check" aria-hidden="true">
                    {item.checked ? '✓' : ''}
                  </span>
                  {item.label}
                </button>
              )
            }
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false)
                  item.onSelect?.()
                }}
              >
                {item.icon}
                {item.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
