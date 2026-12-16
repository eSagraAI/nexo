import type { Message, Reminder } from '@nexo/shared'
import { Bell, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { ApiError, api } from '../api'
import {
  formatScheduleDate,
  fromDateTimeLocalValue,
  reminderQuickOptions,
  toDateTimeLocalValue,
} from '../lib/schedule'
import { Modal } from './Modal'

interface RemindModalProps {
  message: Message
  onClose: () => void
  onCreated: (reminder: Reminder) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

export default function RemindModal({ message, onClose, onCreated, onToast }: RemindModalProps) {
  const [quick] = useState(() => reminderQuickOptions())
  const [mode, setMode] = useState<'quick' | 'custom'>('quick')
  const [quickIndex, setQuickIndex] = useState(0)
  const [customAt, setCustomAt] = useState(() =>
    toDateTimeLocalValue(new Date(Date.now() + 60 * 60 * 1000)),
  )
  const [saving, setSaving] = useState(false)

  const selectedIso =
    mode === 'quick' ? (quick[quickIndex]?.iso ?? null) : fromDateTimeLocalValue(customAt)

  const submit = async () => {
    if (saving) return
    if (!selectedIso) {
      onToast('Elige una fecha y hora válidas.', 'error')
      return
    }
    if (new Date(selectedIso).getTime() <= Date.now()) {
      onToast('El recordatorio debe estar en el futuro.', 'error')
      return
    }
    setSaving(true)
    try {
      const reminder = await api.createReminder({ messageId: message.id, remindAt: selectedIso })
      onCreated(reminder)
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo crear el recordatorio.',
        'error',
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Recordarme este mensaje"
      subtitle={`${message.author.name} · ${message.content.replace(/\s+/g, ' ').slice(0, 90)}`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => void submit()}
            disabled={saving || !selectedIso}
          >
            {saving ? (
              <LoaderCircle size={15} className="spin" aria-hidden="true" />
            ) : (
              <Bell size={15} aria-hidden="true" />
            )}
            Crear recordatorio
          </button>
        </>
      }
    >
      <div className="remind-form">
        <p className="remind-intro">
          Te avisaremos solo a ti. El aviso aparecerá en Nexo y en el panel de programados.
        </p>
        <div className="remind-options" role="radiogroup" aria-label="Cuándo recordarme">
          {quick.map((option, index) => (
            <label
              key={option.label}
              className={`remind-option ${mode === 'quick' && quickIndex === index ? 'is-selected' : ''}`}
            >
              <input
                type="radio"
                name="remind-quick"
                checked={mode === 'quick' && quickIndex === index}
                onChange={() => {
                  setMode('quick')
                  setQuickIndex(index)
                }}
              />
              <span>
                <strong>{option.label}</strong>
                <em>{formatScheduleDate(option.iso)}</em>
              </span>
            </label>
          ))}
          <label className={`remind-option ${mode === 'custom' ? 'is-selected' : ''}`}>
            <input
              type="radio"
              name="remind-quick"
              checked={mode === 'custom'}
              onChange={() => setMode('custom')}
            />
            <span>
              <strong>Fecha y hora concretas</strong>
              <em>Elige cuándo quieres el recordatorio</em>
            </span>
          </label>
        </div>
        {mode === 'custom' && (
          <label className="field remind-custom">
            <span>Recordarme el</span>
            <input
              type="datetime-local"
              value={customAt}
              onChange={(event) => setCustomAt(event.target.value)}
              min={toDateTimeLocalValue(new Date())}
            />
          </label>
        )}
        {selectedIso && (
          <p className="remind-preview">
            <Bell size={14} aria-hidden="true" />
            Aviso programado para <strong>{formatScheduleDate(selectedIso)}</strong>
          </p>
        )}
      </div>
    </Modal>
  )
}
