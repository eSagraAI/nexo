import type { ChannelType, ForumPostPermission, ListTemplateId } from './index.js'

export type TemplateKind = 'workspace' | 'channel'
export type TemplateScope = 'builtin' | 'workspace' | 'user'
export type CustomTemplateScope = Exclude<TemplateScope, 'builtin'>

export const TEMPLATE_NAME_MAX = 60
export const TEMPLATE_DESCRIPTION_MAX = 160
export const TEMPLATE_CHANNEL_DESCRIPTION_MAX = 160
export const TEMPLATE_GUIDE_MAX = 600
export const TEMPLATE_PINNED_MAX = 4
export const TEMPLATE_PINNED_MESSAGE_MAX = 1200
export const TEMPLATE_CHANNELS_MAX = 12
export const TEMPLATE_NOTES_MAX = 8
export const TEMPLATE_NOTE_CONTENT_MAX = 4000
export const TEMPLATE_LISTS_MAX = 8
export const TEMPLATE_LIST_DESCRIPTION_MAX = 500

/** Colores propios de canal que se ofrecen en el editor y en la creación. */
export const CHANNEL_COLOR_OPTIONS = [
  '#2f8f7a',
  '#2563eb',
  '#7c3aed',
  '#d97706',
  '#dc2626',
  '#0d9488',
  '#db2777',
  '#64748b',
] as const

export interface ChannelTemplateData {
  /** Nombre de canal que se propone al usarla en la creación. */
  suggestedName: string
  description: string
  color: string
  postPermission: ForumPostPermission
  pinnedMessages: string[]
  guide: string
}

export interface WorkspaceTemplateChannel extends Omit<ChannelTemplateData, 'suggestedName'> {
  name: string
  kind: 'public' | 'private'
  channelType: ChannelType
}

export interface WorkspaceTemplateNote {
  channel: string
  title: string
  /** Texto plano: cada línea no vacía se convierte en un párrafo de la nota. */
  content: string
}

export interface WorkspaceTemplateList {
  channel: string
  title: string
  description: string
  template: ListTemplateId
}

export interface WorkspaceTemplateData {
  channels: WorkspaceTemplateChannel[]
  notes: WorkspaceTemplateNote[]
  lists: WorkspaceTemplateList[]
}

export interface BaseCreationTemplate {
  id: string
  scope: TemplateScope
  name: string
  description: string
  createdAt: string | null
  updatedAt: string | null
}

export interface WorkspaceCreationTemplate extends BaseCreationTemplate {
  kind: 'workspace'
  data: WorkspaceTemplateData
}

export interface ChannelCreationTemplate extends BaseCreationTemplate {
  kind: 'channel'
  data: ChannelTemplateData
}

export type CreationTemplate = WorkspaceCreationTemplate | ChannelCreationTemplate

export interface TemplatesResponse {
  templates: CreationTemplate[]
  canManageWorkspace: boolean
}

export interface TemplateInput {
  kind: TemplateKind
  scope: CustomTemplateScope
  name: string
  description?: string
  data: ChannelTemplateData | WorkspaceTemplateData
}

export interface TemplateApplyResult {
  createdChannels: string[]
  skippedChannels: string[]
  notesCreated: number
  listsCreated: number
}

export interface CreateWorkspaceResponse {
  workspaceId: string
  applied?: TemplateApplyResult
}

export const WORKSPACE_TEMPLATE_IDS = {
  softwareProject: 'builtin-workspace-software-project',
  smallTeam: 'builtin-workspace-small-team',
  openSource: 'builtin-workspace-open-source',
  withAgents: 'builtin-workspace-with-agents',
} as const

export const CHANNEL_TEMPLATE_IDS = {
  announcements: 'builtin-channel-announcements',
  project: 'builtin-channel-project',
  support: 'builtin-channel-support',
  voice: 'builtin-channel-voice',
  agents: 'builtin-channel-agents',
} as const

/** Canal #general por defecto cuando una plantilla de espacio no incluye ninguno. */
export const DEFAULT_WORKSPACE_CHANNEL: WorkspaceTemplateChannel = {
  name: 'general',
  description: 'El punto de encuentro de todo el equipo.',
  color: '#2f8f7a',
  kind: 'public',
  channelType: 'chat',
  postPermission: 'everyone',
  guide: 'Preséntate y comparte por dónde empezar.',
  pinnedMessages: ['Bienvenida a #general: este es el canal para charlar y coordinar al equipo.'],
}

function channel(
  name: string,
  description: string,
  color: string,
  options: Partial<WorkspaceTemplateChannel> = {},
): WorkspaceTemplateChannel {
  return {
    name,
    description,
    color,
    kind: 'public',
    channelType: 'chat',
    postPermission: 'everyone',
    guide: '',
    pinnedMessages: [],
    ...options,
  }
}

export const WORKSPACE_TEMPLATES: WorkspaceCreationTemplate[] = [
  {
    id: WORKSPACE_TEMPLATE_IDS.softwareProject,
    kind: 'workspace',
    scope: 'builtin',
    name: 'Proyecto de software',
    description: 'Canales para construir, documentar y resolver incidencias de un producto.',
    createdAt: null,
    updatedAt: null,
    data: {
      channels: [
        channel('anuncios', 'Anuncios y decisiones importantes del proyecto.', '#d97706', {
          postPermission: 'moderators',
          guide:
            'Canal de solo lectura para el equipo. Publica avisos breves, con fecha y con el enlace a los detalles.',
          pinnedMessages: [
            'Bienvenida a #anuncios: aquí llegan las decisiones y novedades que todo el equipo debe conocer.',
          ],
        }),
        channel('general', 'El punto de encuentro del equipo.', '#2f8f7a', {
          guide: 'Preséntate, comparte el contexto del proyecto y coordina el día a día.',
          pinnedMessages: [
            'Bienvenida a #general: este es el canal para charlar y coordinar al equipo.',
          ],
        }),
        channel('dev', 'Desarrollo, código y decisiones técnicas.', '#2563eb', {
          guide:
            'Comparte ramas, cambios y bloqueos. Usa la lista Plan de trabajo para tareas y entregables.',
          pinnedMessages: [
            'Bienvenida a #dev: comparte aquí lo que estás construyendo y pide revisión cuando lo necesites.',
          ],
        }),
        channel('bugs', 'Errores, incidencias y su seguimiento.', '#dc2626', {
          guide:
            'Describe pasos para reproducir, resultado esperado y lo que viste realmente. Registra cada error en la lista Bugs.',
          pinnedMessages: [
            'Bienvenida a #bugs: incluye pasos para reproducir, resultado esperado y lo que viste realmente.',
          ],
        }),
        channel('preguntas', 'Dudas y respuestas del equipo.', '#7c3aed', {
          guide: 'Pregunta con contexto y comparte la solución cuando la encuentres.',
        }),
        channel('notas', 'Documentación viva y acuerdos del proyecto.', '#0d9488', {
          guide:
            'La nota del canal recoge objetivos, decisiones y enlaces útiles. Amplíala cuando cambie el proyecto.',
          pinnedMessages: [
            'La nota del canal recoge los objetivos y los enlaces útiles. Los errores se siguen en #bugs.',
          ],
        }),
      ],
      notes: [
        {
          channel: 'notas',
          title: 'Notas del proyecto',
          content:
            'Objetivos\nDescribe aquí el problema que resuelve el proyecto y para quién es.\n\nDecisiones\nApunta las decisiones importantes y su motivo.\n\nEnlaces útiles\nRepositorio, diseño y entorno de pruebas.',
        },
      ],
      lists: [
        {
          channel: 'bugs',
          title: 'Bugs',
          description: 'Errores e incidencias en seguimiento.',
          template: 'tasks',
        },
        {
          channel: 'dev',
          title: 'Plan de trabajo',
          description: 'Tareas y entregables del equipo.',
          template: 'project',
        },
      ],
    },
  },
  {
    id: WORKSPACE_TEMPLATE_IDS.smallTeam,
    kind: 'workspace',
    scope: 'builtin',
    name: 'Equipo pequeño',
    description: 'Lo esencial para un equipo que empieza: conversar, avisar y ayudarse.',
    createdAt: null,
    updatedAt: null,
    data: {
      channels: [
        channel('general', 'El día a día del equipo.', '#2f8f7a', {
          guide: 'Preséntate y cuenta en qué estás trabajando.',
          pinnedMessages: [
            'Bienvenida a #general: aquí está la conversación del día a día del equipo.',
          ],
        }),
        channel('anuncios', 'Avisos y decisiones del equipo.', '#d97706', {
          postPermission: 'moderators',
          guide: 'Solo los administradores publican. Para comentar un aviso, usa #general.',
          pinnedMessages: [
            'Bienvenida a #anuncios: avisos breves y decisiones que conviene que todos vean.',
          ],
        }),
        channel('random', 'Conversación distendida y enlaces curiosos.', '#db2777', {
          guide: 'Un rincón informal para compartir enlaces, planes y pausas.',
        }),
        channel('ayuda', 'Dudas, bloqueos y apoyo entre el equipo.', '#7c3aed', {
          guide:
            'Explica qué necesitas y qué has probado. La lista Acuerdos y tareas recoge lo pendiente.',
        }),
      ],
      notes: [],
      lists: [
        {
          channel: 'general',
          title: 'Acuerdos y tareas',
          description: 'Lo que el equipo decide y quién se encarga.',
          template: 'tasks',
        },
      ],
    },
  },
  {
    id: WORKSPACE_TEMPLATE_IDS.openSource,
    kind: 'workspace',
    scope: 'builtin',
    name: 'Comunidad open source',
    description: 'Canales para recibir a la comunidad, compartir ideas y resolver dudas.',
    createdAt: null,
    updatedAt: null,
    data: {
      channels: [
        channel('general', 'Conversación general de la comunidad.', '#2f8f7a', {
          guide: 'Preséntate y cuéntanos cómo usas el proyecto.',
          pinnedMessages: ['Bienvenida a #general: este es el punto de encuentro de la comunidad.'],
        }),
        channel('anuncios', 'Novedades y versiones del proyecto.', '#d97706', {
          postPermission: 'moderators',
          guide:
            'Solo los administradores publican. Aquí llegan versiones, cambios importantes y avisos.',
          pinnedMessages: [
            'Bienvenida a #anuncios: novedades, versiones y avisos importantes para la comunidad.',
          ],
        }),
        channel('ideas', 'Propuestas de mejoras y nuevas funciones.', '#2563eb', {
          guide:
            'Cuenta el problema antes que la solución. La lista Ideas y propuestas ayuda a seguir cada una.',
        }),
        channel('ayuda', 'Preguntas de uso, instalación y contribución.', '#7c3aed', {
          guide:
            'Indica tu sistema, la versión y los pasos que has seguido para que podamos ayudarte antes.',
          pinnedMessages: [
            'Bienvenida a #ayuda: antes de preguntar, revisa la guía de contribución y los pasos que ya probaste.',
          ],
        }),
        channel('off-topic', 'Charlas que no encajan en otros canales.', '#64748b', {
          guide: 'Todo lo que no encaja en el resto de canales, con respeto y sin ruido.',
        }),
      ],
      notes: [
        {
          channel: 'general',
          title: 'Guía de la comunidad',
          content:
            'Cómo participar\nPreséntate, elige un canal y pregunta sin miedo.\n\nNormas\nSé respetuoso, comparte contexto y no publiques datos privados.\n\nContribuir\nRevisa la guía de contribución antes de abrir una propuesta o un cambio.',
        },
      ],
      lists: [
        {
          channel: 'ideas',
          title: 'Ideas y propuestas',
          description: 'Propuestas abiertas para que la comunidad las comente.',
          template: 'tasks',
        },
      ],
    },
  },
  {
    id: WORKSPACE_TEMPLATE_IDS.withAgents,
    kind: 'workspace',
    scope: 'builtin',
    name: 'Con agentes',
    description: 'Un espacio listo para coordinar personas y agentes con tareas y resultados.',
    createdAt: null,
    updatedAt: null,
    data: {
      channels: [
        channel('general', 'Coordinación general entre personas y agentes.', '#2f8f7a', {
          guide: 'Presenta al equipo y explica qué agentes vais a usar.',
          pinnedMessages: [
            'Bienvenida a #general: aquí se coordina el equipo y se decide qué agentes intervienen.',
          ],
        }),
        channel('agentes', 'Guías, instrucciones y contexto para tus agentes.', '#db2777', {
          guide:
            'Menciona al agente con @ y dale contexto, objetivo y límites. Aprueba las acciones de riesgo desde el aviso.',
          pinnedMessages: [
            'Bienvenida a #agentes: describe el objetivo, el contexto y los límites antes de mencionar a un agente.',
          ],
        }),
        channel('tareas', 'Peticiones y trabajo pendiente para personas y agentes.', '#2563eb', {
          guide:
            'Cada tarea empieza con un verbo claro. Registra las que deban seguirse en la lista del canal.',
        }),
        channel('resultados', 'Entregables y respuestas de los agentes.', '#0d9488', {
          guide:
            'Comparte aquí los resultados, con el enlace a la conversación donde se tomaron las decisiones.',
        }),
        channel('incidencias', 'Bloqueos, errores y aprobaciones pendientes.', '#dc2626', {
          guide:
            'Avisa de bloqueos y errores con pasos para reproducir. Revisa la lista de incidencias.',
        }),
      ],
      notes: [
        {
          channel: 'agentes',
          title: 'Guía de agentes',
          content:
            'Cómo pedir trabajo\nMenciona al agente con @ y explica objetivo, contexto y límites.\n\nAprobaciones\nLas acciones de riesgo necesitan aprobación humana. Revisa la bandeja antes de aprobar.\n\nBuenas prácticas\nNo pegues secretos ni datos privados en el canal. Revisa siempre el resultado.',
        },
      ],
      lists: [
        {
          channel: 'tareas',
          title: 'Tareas',
          description: 'Trabajo pendiente de personas y agentes.',
          template: 'tasks',
        },
        {
          channel: 'incidencias',
          title: 'Incidencias',
          description: 'Bloqueos y errores en seguimiento.',
          template: 'tasks',
        },
      ],
    },
  },
]

export const CHANNEL_TEMPLATES: ChannelCreationTemplate[] = [
  {
    id: CHANNEL_TEMPLATE_IDS.announcements,
    kind: 'channel',
    scope: 'builtin',
    name: 'Anuncios',
    description: 'Avisos importantes en modo solo lectura; solo escriben los administradores.',
    createdAt: null,
    updatedAt: null,
    data: {
      suggestedName: 'anuncios',
      description: 'Novedades y avisos importantes para todo el espacio.',
      color: '#d97706',
      postPermission: 'moderators',
      guide:
        'Canal de solo lectura para el equipo. Publica avisos breves, con fecha y con el enlace a los detalles. Para comentar un anuncio, abre un hilo o usa el canal de conversación.',
      pinnedMessages: [
        'Bienvenida a #anuncios: aquí se publican las novedades y los avisos importantes. Solo los administradores escriben; el resto puede leer y abrir hilos.',
      ],
    },
  },
  {
    id: CHANNEL_TEMPLATE_IDS.project,
    kind: 'channel',
    scope: 'builtin',
    name: 'Proyecto',
    description: 'Coordinación de avance, decisiones y tareas de un proyecto.',
    createdAt: null,
    updatedAt: null,
    data: {
      suggestedName: 'proyecto',
      description: 'Avance, decisiones y coordinación del proyecto.',
      color: '#2563eb',
      postPermission: 'everyone',
      guide:
        'Comparte avances concretos, decisiones con su motivo y bloqueos lo antes posible. Apoya cada entrega con un enlace o un archivo.',
      pinnedMessages: [
        'Bienvenida a #proyecto: comparte avances, decisiones y bloqueos. Si algo requiere seguimiento, conviértelo en una tarea.',
      ],
    },
  },
  {
    id: CHANNEL_TEMPLATE_IDS.support,
    kind: 'channel',
    scope: 'builtin',
    name: 'Soporte',
    description: 'Preguntas y ayuda con un formato claro para resolver antes.',
    createdAt: null,
    updatedAt: null,
    data: {
      suggestedName: 'soporte',
      description: 'Preguntas, incidencias y ayuda del equipo.',
      color: '#7c3aed',
      postPermission: 'everyone',
      guide:
        'Explica qué necesitas, qué has probado y qué resultado esperas. Si puedes, incluye una captura o el mensaje de error completo.',
      pinnedMessages: [
        'Bienvenida a #soporte: cuenta qué intentas hacer, qué pasos seguiste y qué resultado obtuviste. Así podemos ayudarte antes.',
      ],
    },
  },
  {
    id: CHANNEL_TEMPLATE_IDS.voice,
    kind: 'channel',
    scope: 'builtin',
    name: 'Voz y llamada',
    description: 'Un canal para coordinar llamadas y dejar notas de cada reunión.',
    createdAt: null,
    updatedAt: null,
    data: {
      suggestedName: 'llamadas',
      description: 'Coordina llamadas de voz y vídeo y guarda notas de cada reunión.',
      color: '#0d9488',
      postPermission: 'everyone',
      guide:
        'Abre una llamada desde la cabecera del canal. Antes de empezar, escribe el tema y la hora; al terminar, resume acuerdos y encargos.',
      pinnedMessages: [
        'Bienvenida a #llamadas: usa la llamada del canal para hablar en directo y deja aquí el resumen de acuerdos al terminar.',
      ],
    },
  },
  {
    id: CHANNEL_TEMPLATE_IDS.agents,
    kind: 'channel',
    scope: 'builtin',
    name: 'Agentes',
    description: 'Peticiones y contexto para agentes que trabajan como un miembro más.',
    createdAt: null,
    updatedAt: null,
    data: {
      suggestedName: 'agentes',
      description: 'Peticiones, contexto y resultados del trabajo con agentes.',
      color: '#db2777',
      postPermission: 'everyone',
      guide:
        'Menciona al agente con @ y escribe objetivo, contexto y límites. Aprueba las acciones de riesgo desde el aviso. No compartas secretos.',
      pinnedMessages: [
        'Bienvenida a #agentes: menciona al agente con @ y explica objetivo, contexto y límites. Revisa siempre el resultado y aprueba solo lo que entiendas.',
      ],
    },
  },
]

export const CREATION_TEMPLATES: CreationTemplate[] = [...WORKSPACE_TEMPLATES, ...CHANNEL_TEMPLATES]
