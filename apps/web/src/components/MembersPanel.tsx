import type {
  BootstrapResponse,
  ChannelSummary,
  User,
  WorkspaceMember,
  WorkspaceRole,
} from '@nexo/shared'
import { Bot, MessageCircle, Moon, PhoneCall, UserPlus, X } from 'lucide-react'
import { isDndActive } from '../lib/notifications'
import { Avatar } from './Avatar'
import { StatusChip } from './StatusChip'

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  member: 'Miembro',
}

interface MembersPanelProps {
  boot: BootstrapResponse
  me: User
  onlineIds: Set<string>
  channel: ChannelSummary | null
  onClose: () => void
  onAddMembers: () => void
  onOpenDm: (userId: string) => void
  inCallIds?: Set<string>
}

interface MemberRowProps {
  member: WorkspaceMember
  me: User
  online: boolean
  channelRole?: 'in-channel'
  inCall?: boolean
  onOpenDm: (userId: string) => void
}

function MemberRow({ member, me, online, channelRole, inCall = false, onOpenDm }: MemberRowProps) {
  const isSelf = member.id === me.id
  const adapter = member.agent?.adapterName
    ? `${member.agent.adapterName}${member.agent.adapterVersion ? ` ${member.agent.adapterVersion}` : ''}`
    : ''
  const secondary = member.isAgent
    ? [member.agent?.description, adapter].filter(Boolean).join(' · ') || 'Agente de Nexo'
    : member.title || ROLE_LABELS[member.role]
  return (
    <div className="member-row">
      <Avatar
        name={member.name}
        color={member.avatarColor}
        src={member.avatarUrl}
        size={34}
        presence={online ? 'online' : 'offline'}
        agent={member.isAgent}
      />
      <div className="member-body">
        <div className="member-name-line">
          <strong>{member.name}</strong>
          {!member.isAgent && <StatusChip user={member} variant="inline" />}
          {isSelf && <em>tú</em>}
          {member.isAgent && (
            <span className="member-chip is-agent">
              <Bot size={11} aria-hidden="true" />
              Agente
            </span>
          )}
          {inCall && (
            <span className="member-chip is-call">
              <PhoneCall size={10} aria-hidden="true" />
              En llamada
            </span>
          )}
          {!member.isAgent && isDndActive(member.dndUntil) && (
            <span className="member-chip is-dnd" title="No molestar">
              <Moon size={10} aria-hidden="true" />
              No molestar
            </span>
          )}
          {channelRole && <span className="member-chip">En el canal</span>}
          {!member.isAgent && (member.role === 'owner' || member.role === 'admin') && (
            <span className="member-role">{ROLE_LABELS[member.role]}</span>
          )}
        </div>
        <span className="member-sub">{secondary}</span>
      </div>
      {!isSelf && (
        <button
          type="button"
          className="member-dm"
          onClick={() => onOpenDm(member.id)}
          aria-label={`Enviar mensaje directo a ${member.name}`}
          title="Enviar mensaje directo"
        >
          <MessageCircle size={15} />
        </button>
      )}
    </div>
  )
}

export function MembersPanel({
  boot,
  me,
  onlineIds,
  channel,
  onClose,
  onAddMembers,
  onOpenDm,
  inCallIds,
}: MembersPanelProps) {
  const channelMemberIds = new Set(channel?.memberIds ?? [])
  const isChannelList = Boolean(channel && channel.kind !== 'dm')
  const inChannel = isChannelList
    ? boot.members.filter((member) => channelMemberIds.has(member.id))
    : []
  const others = boot.members.filter((member) => !channelMemberIds.has(member.id))
  const listed = isChannelList ? inChannel : boot.members

  return (
    <aside className="panel" aria-label="Personas">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Personas</h2>
          <p>
            {isChannelList && channel
              ? `En #${channel.name} · ${inChannel.length}`
              : `En ${boot.workspace.name} · ${boot.members.length}`}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar personas">
          <X size={18} />
        </button>
      </header>

      <div className="panel-scroll">
        {isChannelList && channel && (
          <div className="members-section-head">
            <span>En este canal</span>
            <button type="button" className="btn-ghost btn-sm" onClick={onAddMembers}>
              <UserPlus size={14} aria-hidden="true" />
              Añadir
            </button>
          </div>
        )}
        <div className="member-list">
          {listed.map((member) => (
            <MemberRow
              key={member.id}
              member={member}
              me={me}
              online={onlineIds.has(member.id)}
              inCall={inCallIds?.has(member.id)}
              onOpenDm={onOpenDm}
            />
          ))}
        </div>

        {isChannelList && others.length > 0 && (
          <>
            <div className="members-section-head">
              <span>También en el espacio</span>
            </div>
            <div className="member-list">
              {others.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  me={me}
                  online={onlineIds.has(member.id)}
                  inCall={inCallIds?.has(member.id)}
                  onOpenDm={onOpenDm}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  )
}
