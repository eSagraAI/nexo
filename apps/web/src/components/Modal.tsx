import { X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import { trapTabKey } from '../lib/focus'
import { cn } from '../lib/format'

interface ModalProps {
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
}

export function Modal({ title, subtitle, onClose, children, footer, size = 'md' }: ModalProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const isTopLayer = () => {
      const layers = document.querySelectorAll('.modal-layer')
      return layers[layers.length - 1] === layerRef.current
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopLayer()) return
      if (event.key === 'Escape') {
        closeRef.current()
        return
      }
      trapTabKey(cardRef.current, event)
    }
    document.addEventListener('keydown', onKeyDown)
    const focusTarget = cardRef.current?.querySelector<HTMLElement>(
      'input:not([type="hidden"]), textarea, select, [data-autofocus]',
    )
    focusTarget?.focus()
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus?.()
    }
  }, [])

  return (
    <div className="modal-layer" ref={layerRef}>
      <button type="button" className="modal-scrim" aria-label="Cerrar" onClick={onClose} />
      <div
        className={cn('modal-card', `modal-${size}`)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={cardRef}
      >
        <header className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>
  )
}
