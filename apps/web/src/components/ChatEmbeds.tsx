import type { Message, WorkspaceMember } from '@nexo/shared'
import { ArrowUpRight, FileText, ListChecks, MessageCircle, MessagesSquare } from 'lucide-react'
import type { AppLinkType } from '../lib/app-links'
import { formatListDate } from '../lib/lists'
import { formatRelativeShort } from '../lib/time'

interface ChatEmbedsProps {
  message: Message
  members?: WorkspaceMember[]
  onOpenAppLink?: (type: AppLinkType, id: string) => void
}

function iconFor(type: AppLinkType) {
  if (type === 'note') return <FileText size={16} aria-hidden="true" />
  if (type === 'list') return <ListChecks size={16} aria-hidden="true" />
  if (type === 'message') return <MessageCircle size={16} aria-hidden="true" />
  return <MessagesSquare size={16} aria-hidden="true" />
}

export function ChatEmbeds({ message, members = [], onOpenAppLink }: ChatEmbedsProps) {
  const embed = message.embed
  const previews = message.linkPreviews.filter(
    (preview) => !(embed && embed.type === preview.type && embed.id === preview.id),
  )
  if (!embed && previews.length === 0) return null
  const memberNames = new Map(members.map((member) => [member.id, member.name]))

  return (
    <div className="msg-embeds">
      {embed?.type === 'note' && (
        <button
          type="button"
          className="embed-card is-note"
          onClick={() => onOpenAppLink?.('note', embed.id)}
        >
          <span className="embed-icon">{iconFor('note')}</span>
          <span className="embed-body">
            <span className="embed-kicker">{embed.subtitle}</span>
            <strong>{embed.title}</strong>
            {embed.excerpt && <span className="embed-excerpt">{embed.excerpt}</span>}
            <span className="embed-meta">
              {embed.blockCount} {embed.blockCount === 1 ? 'bloque' : 'bloques'} ·{' '}
              {embed.updatedByName} · {formatRelativeShort(embed.updatedAt)}
            </span>
          </span>
          <ArrowUpRight size={15} className="embed-open" aria-hidden="true" />
        </button>
      )}
      {embed?.type === 'list' && (
        <button
          type="button"
          className="embed-card is-list"
          onClick={() => onOpenAppLink?.('list', embed.id)}
        >
          <span className="embed-icon">{iconFor('list')}</span>
          <span className="embed-body">
            <span className="embed-kicker">{embed.subtitle}</span>
            <strong>{embed.title}</strong>
            {embed.columns.length > 0 && (
              <span className="embed-table-wrap">
                <table className="embed-table">
                  <thead>
                    <tr>
                      {embed.columns.slice(0, 4).map((column) => (
                        <th key={column.id}>{column.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {embed.rows.slice(0, 4).map((row, rowIndex) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: las filas del embed no tienen id propio
                      <tr key={rowIndex}>
                        {embed.columns.slice(0, 4).map((column, columnIndex) => {
                          const raw = row[columnIndex] ?? ''
                          const value =
                            column.kind === 'person'
                              ? (memberNames.get(raw) ?? raw)
                              : column.kind === 'date'
                                ? formatListDate(raw)
                                : raw
                          return <td key={column.id}>{value || '—'}</td>
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </span>
            )}
            <span className="embed-meta">
              {embed.rowCount} {embed.rowCount === 1 ? 'fila' : 'filas'} · {embed.columns.length}{' '}
              {embed.columns.length === 1 ? 'columna' : 'columnas'}
            </span>
          </span>
          <ArrowUpRight size={15} className="embed-open" aria-hidden="true" />
        </button>
      )}
      {previews.map((preview) => (
        <button
          key={`${preview.type}:${preview.id}`}
          type="button"
          className={`embed-card is-preview is-${preview.type}`}
          onClick={() => onOpenAppLink?.(preview.type, preview.id)}
        >
          <span className="embed-icon">{iconFor(preview.type)}</span>
          <span className="embed-body">
            <span className="embed-kicker">{preview.subtitle}</span>
            <strong>{preview.title}</strong>
            {preview.excerpt && <span className="embed-excerpt">{preview.excerpt}</span>}
          </span>
          <ArrowUpRight size={15} className="embed-open" aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}
