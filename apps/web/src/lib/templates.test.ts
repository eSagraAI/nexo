import {
  CHANNEL_TEMPLATE_IDS,
  CHANNEL_TEMPLATES,
  WORKSPACE_TEMPLATE_IDS,
  WORKSPACE_TEMPLATES,
  type WorkspaceTemplateData,
} from '@nexo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  ChannelTemplatePreviewPanel,
  WorkspaceTemplatePreviewPanel,
} from '../components/TemplatePreview'
import {
  allTemplatesForKind,
  applyChannelTemplateToDraft,
  arrayToPinnedLines,
  buildChannelCreateInput,
  canEditTemplate,
  channelDraftFromTemplate,
  channelNameConflict,
  channelNameConflictMessage,
  channelTemplateSummary,
  clearChannelTemplateFromDraft,
  duplicateTemplateName,
  emptyChannelDraft,
  emptyChannelTemplateData,
  emptyWorkspaceTemplateData,
  FALLBACK_CHANNEL_COLOR,
  normalizeChannelName,
  pinnedLinesToArray,
  postPermissionLabel,
  previewBlankWorkspace,
  previewWorkspaceTemplate,
  scopeLabel,
  templateSummary,
  templatesForKind,
} from './templates'

const WORKSPACE_CASES: Array<{ id: string; name: string; channels: string[] }> = [
  {
    id: WORKSPACE_TEMPLATE_IDS.softwareProject,
    name: 'Proyecto de software',
    channels: ['anuncios', 'general', 'dev', 'bugs', 'preguntas', 'notas'],
  },
  {
    id: WORKSPACE_TEMPLATE_IDS.smallTeam,
    name: 'Equipo pequeño',
    channels: ['general', 'anuncios', 'random', 'ayuda'],
  },
  {
    id: WORKSPACE_TEMPLATE_IDS.openSource,
    name: 'Comunidad open source',
    channels: ['general', 'anuncios', 'ideas', 'ayuda', 'off-topic'],
  },
  {
    id: WORKSPACE_TEMPLATE_IDS.withAgents,
    name: 'Con agentes',
    channels: ['general', 'agentes', 'tareas', 'resultados', 'incidencias'],
  },
]

const CHANNEL_CASES: Array<{ id: string; name: string; suggestedName: string }> = [
  { id: CHANNEL_TEMPLATE_IDS.announcements, name: 'Anuncios', suggestedName: 'anuncios' },
  { id: CHANNEL_TEMPLATE_IDS.project, name: 'Proyecto', suggestedName: 'proyecto' },
  { id: CHANNEL_TEMPLATE_IDS.support, name: 'Soporte', suggestedName: 'soporte' },
  { id: CHANNEL_TEMPLATE_IDS.voice, name: 'Voz y llamada', suggestedName: 'llamadas' },
  { id: CHANNEL_TEMPLATE_IDS.agents, name: 'Agentes', suggestedName: 'agentes' },
]

describe('catálogo de plantillas incluidas', () => {
  it('incluye las cuatro plantillas de espacio con los canales pedidos', () => {
    expect(WORKSPACE_TEMPLATES).toHaveLength(4)
    for (const item of WORKSPACE_CASES) {
      const template = WORKSPACE_TEMPLATES.find((candidate) => candidate.id === item.id)
      expect(template, item.name).toBeTruthy()
      expect(template?.name).toBe(item.name)
      expect(template?.scope).toBe('builtin')
      expect(template?.data.channels.map((channel) => channel.name)).toEqual(item.channels)
      for (const channel of template?.data.channels ?? []) {
        expect(channel.description.length).toBeGreaterThan(5)
        expect(channel.color).toMatch(/^#[0-9a-fA-F]{6}$/)
        expect(['public', 'private']).toContain(channel.kind)
        expect(['chat', 'forum']).toContain(channel.channelType)
        expect(channel.guide.length).toBeGreaterThan(5)
      }
      const anuncios = template?.data.channels.find((channel) => channel.name === 'anuncios')
      if (item.id !== WORKSPACE_TEMPLATE_IDS.withAgents) {
        expect(anuncios?.postPermission, item.name).toBe('moderators')
      } else {
        expect(anuncios, item.name).toBeUndefined()
      }
      expect(
        (template?.data.notes.length ?? 0) + (template?.data.lists.length ?? 0),
        item.name,
      ).toBeGreaterThan(0)
      expect(template?.data.lists.length, item.name).toBeGreaterThan(0)
      for (const note of template?.data.notes ?? []) {
        expect(item.channels).toContain(note.channel)
        expect(note.title.length).toBeGreaterThan(2)
        expect(note.content.length).toBeGreaterThan(10)
      }
      for (const list of template?.data.lists ?? []) {
        expect(item.channels).toContain(list.channel)
        expect(list.title.length).toBeGreaterThan(2)
      }
    }
  })

  it('incluye las cinco plantillas de canal con descripción, permisos, fijados y guía', () => {
    expect(CHANNEL_TEMPLATES).toHaveLength(5)
    for (const item of CHANNEL_CASES) {
      const template = CHANNEL_TEMPLATES.find((candidate) => candidate.id === item.id)
      expect(template, item.name).toBeTruthy()
      expect(template?.name).toBe(item.name)
      expect(template?.data.suggestedName).toBe(item.suggestedName)
      expect(template?.data.description.length).toBeGreaterThan(5)
      expect(template?.data.color).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(template?.data.guide.length).toBeGreaterThan(10)
      expect(template?.data.pinnedMessages.length).toBeGreaterThan(0)
      expect(template?.data.pinnedMessages.length).toBeLessThanOrEqual(4)
      expect(['everyone', 'moderators']).toContain(template?.data.postPermission)
    }
    const announcements = CHANNEL_TEMPLATES.find(
      (template) => template.id === CHANNEL_TEMPLATE_IDS.announcements,
    )
    expect(announcements?.data.postPermission).toBe('moderators')
    const project = CHANNEL_TEMPLATES.find(
      (template) => template.id === CHANNEL_TEMPLATE_IDS.project,
    )
    expect(project?.data.postPermission).toBe('everyone')
  })

  it('separa plantillas incluidas, del espacio y personales por tipo', () => {
    const custom = [
      {
        id: 'custom-ws',
        kind: 'workspace' as const,
        scope: 'workspace' as const,
        name: 'Del equipo',
        description: '',
        data: emptyWorkspaceTemplateData(),
        createdAt: null,
        updatedAt: null,
      },
      {
        id: 'custom-ch',
        kind: 'channel' as const,
        scope: 'user' as const,
        name: 'Mía',
        description: '',
        data: emptyChannelTemplateData(),
        createdAt: null,
        updatedAt: null,
      },
    ]
    const workspaceGroups = templatesForKind(custom, 'workspace')
    expect(workspaceGroups.builtin).toHaveLength(4)
    expect(workspaceGroups.workspace.map((template) => template.name)).toEqual(['Del equipo'])
    expect(workspaceGroups.user).toHaveLength(0)
    const channelGroups = templatesForKind(custom, 'channel')
    expect(channelGroups.builtin).toHaveLength(5)
    expect(channelGroups.workspace).toHaveLength(0)
    expect(channelGroups.user.map((template) => template.name)).toEqual(['Mía'])
    expect(allTemplatesForKind(custom, 'channel').map((template) => template.id)).toEqual([
      ...CHANNEL_TEMPLATES.map((template) => template.id),
      'custom-ch',
    ])
  })
})

describe('vista previa de plantillas de espacio', () => {
  it('muestra canales, notas y listas disponibles para «Proyecto de software»', () => {
    const template = WORKSPACE_TEMPLATES.find(
      (item) => item.id === WORKSPACE_TEMPLATE_IDS.softwareProject,
    )
    if (!template) throw new Error('Sin plantilla')
    const preview = previewWorkspaceTemplate(template.data)
    expect(preview.skipped).toEqual([])
    expect(preview.channels.map((channel) => channel.name)).toEqual(
      WORKSPACE_CASES[0]?.channels ?? [],
    )
    expect(preview.channels.every((channel) => channel.status === 'create')).toBe(true)
    expect(preview.notes).toHaveLength(1)
    expect(preview.notes[0]).toMatchObject({ title: 'Notas del proyecto', available: true })
    expect(preview.lists.map((list) => list.title)).toEqual(['Bugs', 'Plan de trabajo'])
    expect(preview.lists.every((list) => list.available)).toBe(true)
  })

  it('añade #general al inicio si la plantilla no lo incluye', () => {
    const data: WorkspaceTemplateData = {
      channels: [
        {
          name: 'proyecto',
          description: 'Avance',
          color: '#2563eb',
          kind: 'public',
          channelType: 'chat',
          postPermission: 'everyone',
          guide: 'Comparte avances.',
          pinnedMessages: [],
        },
      ],
      notes: [],
      lists: [],
    }
    const preview = previewWorkspaceTemplate(data)
    expect(preview.channels.map((channel) => channel.name)).toEqual(['general', 'proyecto'])
    expect(preview.channels[0]).toMatchObject({
      status: 'create',
      fallback: true,
      color: FALLBACK_CHANNEL_COLOR,
    })
  })

  it('salta canales duplicados o ya existentes con un motivo claro', () => {
    const data: WorkspaceTemplateData = {
      channels: [
        {
          name: 'general',
          description: 'Principal',
          color: '#2f8f7a',
          kind: 'public',
          channelType: 'chat',
          postPermission: 'everyone',
          guide: '',
          pinnedMessages: [],
        },
        {
          name: 'dev',
          description: 'Desarrollo',
          color: '#2563eb',
          kind: 'public',
          channelType: 'chat',
          postPermission: 'everyone',
          guide: '',
          pinnedMessages: [],
        },
        {
          name: 'Dev',
          description: 'Repetido',
          color: '#7c3aed',
          kind: 'public',
          channelType: 'chat',
          postPermission: 'everyone',
          guide: '',
          pinnedMessages: [],
        },
        {
          name: 'notas',
          description: 'Notas',
          color: '#0d9488',
          kind: 'public',
          channelType: 'chat',
          postPermission: 'everyone',
          guide: '',
          pinnedMessages: [],
        },
      ],
      notes: [{ channel: 'notas', title: 'Notas', content: 'Contenido' }],
      lists: [{ channel: 'dev', title: 'Tareas', description: '', template: 'tasks' }],
    }
    const preview = previewWorkspaceTemplate(data, ['General', 'notas'])
    expect(preview.channels.map((channel) => [channel.name, channel.status])).toEqual([
      ['general', 'skip'],
      ['dev', 'create'],
      ['dev', 'skip'],
      ['notas', 'skip'],
    ])
    expect(preview.channels[0]?.skipReason).toBe('exists')
    expect(preview.channels[2]?.skipReason).toBe('duplicate')
    expect(preview.channels[3]?.skipReason).toBe('exists')
    expect(preview.skipped).toEqual(['general', 'dev', 'notas'])
    expect(preview.skippedReasons[0]).toContain('#general ya existe')
    expect(preview.skippedReasons[1]).toContain('#dev está repetido')
    expect(preview.notes[0]?.available).toBe(false)
    expect(preview.lists[0]?.available).toBe(true)
  })

  it('marca los nombres inválidos como omitidos', () => {
    const preview = previewWorkspaceTemplate({
      channels: [
        {
          name: 'x',
          description: '',
          color: '#2f8f7a',
          kind: 'public',
          channelType: 'chat',
          postPermission: 'everyone',
          guide: '',
          pinnedMessages: [],
        },
      ],
      notes: [],
      lists: [],
    })
    expect(
      preview.channels.some(
        (channel) => channel.status === 'skip' && channel.skipReason === 'invalid',
      ),
    ).toBe(true)
    expect(preview.skipped).toContain('x')
  })

  it('la opción en blanco solo prevé #general', () => {
    const preview = previewBlankWorkspace()
    expect(preview.channels.map((channel) => channel.name)).toEqual(['general'])
    expect(preview.channels[0]?.fallback).toBe(true)
    expect(preview.notes).toEqual([])
    expect(preview.lists).toEqual([])
    expect(preview.skipped).toEqual([])
  })
})

describe('creación de canales desde plantilla', () => {
  it('normaliza nombres y detecta choques con canales existentes', () => {
    expect(normalizeChannelName('  #Nuevas Ideas  ')).toBe('nuevas-ideas')
    expect(normalizeChannelName('Diseño & Código')).toBe('diseno-codigo')
    expect(channelNameConflict('General', ['general'])).toBe(true)
    expect(channelNameConflict('#ANUNCIOS', ['anuncios'])).toBe(true)
    expect(channelNameConflict('general-2', ['general'])).toBe(false)
    expect(channelNameConflict('', ['general'])).toBe(false)
    const message = channelNameConflictMessage('Anuncios', ['anuncios'])
    expect(message).toContain('Ya existe #anuncios en este espacio')
    expect(message).toContain('no se creará un canal duplicado')
    expect(channelNameConflictMessage('nuevo', ['anuncios'])).toBeNull()
  })

  it('aplica una plantilla de canal al borrador y conserva el nombre personalizado', () => {
    const announcements = CHANNEL_TEMPLATES.find(
      (template) => template.id === CHANNEL_TEMPLATE_IDS.announcements,
    )
    const project = CHANNEL_TEMPLATES.find(
      (template) => template.id === CHANNEL_TEMPLATE_IDS.project,
    )
    if (!announcements || !project) throw new Error('Faltan plantillas')

    const fromTemplate = channelDraftFromTemplate(announcements)
    expect(fromTemplate).toMatchObject({
      name: 'anuncios',
      color: announcements.data.color,
      postPermission: 'moderators',
      templateId: announcements.id,
      guide: announcements.data.guide,
      pinnedMessages: announcements.data.pinnedMessages,
      channelType: 'chat',
      kind: 'public',
    })

    const renamed = { ...fromTemplate, name: 'avisos-equipo' }
    const switched = applyChannelTemplateToDraft(renamed, project, announcements)
    expect(switched.name).toBe('avisos-equipo')
    expect(switched.description).toBe(project.data.description)
    expect(switched.postPermission).toBe('everyone')
    expect(switched.templateId).toBe(project.id)
    expect(switched.color).toBe(project.data.color)

    const startedBlank = emptyChannelDraft()
    const first = applyChannelTemplateToDraft(startedBlank, project, null)
    expect(first.name).toBe('proyecto')
    const cleared = clearChannelTemplateFromDraft({ ...first, name: 'mi-proyecto' })
    expect(cleared.templateId).toBeNull()
    expect(cleared.guide).toBe('')
    expect(cleared.pinnedMessages).toEqual([])
    expect(cleared.name).toBe('mi-proyecto')
    expect(cleared.postPermission).toBe('everyone')
  })

  it('construye la petición de creación con y sin plantilla', () => {
    const announcements = CHANNEL_TEMPLATES.find(
      (template) => template.id === CHANNEL_TEMPLATE_IDS.announcements,
    )
    if (!announcements) throw new Error('Sin plantilla')
    const draft = channelDraftFromTemplate(announcements)
    expect(buildChannelCreateInput(draft)).toEqual({
      name: 'anuncios',
      description: announcements.data.description,
      color: announcements.data.color,
      kind: 'public',
      channelType: 'chat',
      postPermission: 'moderators',
      templateId: announcements.id,
    })
    const blank = buildChannelCreateInput({ ...emptyChannelDraft(), name: 'saludos' })
    expect(blank).toEqual({
      name: 'saludos',
      description: undefined,
      color: FALLBACK_CHANNEL_COLOR,
      kind: 'public',
      channelType: 'chat',
      postPermission: 'everyone',
      templateId: undefined,
    })
  })

  it('convierte fijados entre texto y lista', () => {
    expect(pinnedLinesToArray('Uno\n\n  Dos  \nTres')).toEqual(['Uno', 'Dos', 'Tres'])
    expect(arrayToPinnedLines(['Uno', 'Dos'])).toBe('Uno\nDos')
  })
})

describe('editor y resúmenes de plantillas', () => {
  it('propone nombres de copia sin chocar', () => {
    expect(duplicateTemplateName('Proyecto de software', [])).toBe('Copia de Proyecto de software')
    expect(duplicateTemplateName('Proyecto de software', ['copia de proyecto de software'])).toBe(
      'Copia de Proyecto de software 2',
    )
    expect(
      duplicateTemplateName('Proyecto de software', [
        'Copia de Proyecto de software',
        'Copia de Proyecto de software 2',
      ]),
    ).toBe('Copia de Proyecto de software 3')
    expect(duplicateTemplateName('x'.repeat(60), []).length).toBeLessThanOrEqual(60)
  })

  it('calcula etiquetas, permisos y resúmenes', () => {
    const builtin = WORKSPACE_TEMPLATES[0]
    if (!builtin) throw new Error('Sin plantilla')
    expect(canEditTemplate(builtin)).toBe(false)
    expect(scopeLabel(builtin)).toBe('Incluida')
    const customChannel = {
      id: 'mía',
      kind: 'channel' as const,
      scope: 'user' as const,
      name: 'Mía',
      description: '',
      data: emptyChannelTemplateData(),
      createdAt: null,
      updatedAt: null,
    }
    expect(canEditTemplate(customChannel)).toBe(true)
    expect(scopeLabel(customChannel)).toBe('Mía')
    expect(scopeLabel({ ...customChannel, scope: 'workspace' })).toBe('Del espacio')
    expect(postPermissionLabel('moderators')).toBe('Solo administradores')
    expect(postPermissionLabel('everyone')).toBe('Cualquier miembro')
    expect(templateSummary(builtin)).toBe('6 canales · 1 nota · 2 listas')
    const announcements = CHANNEL_TEMPLATES.find(
      (template) => template.id === CHANNEL_TEMPLATE_IDS.announcements,
    )
    if (!announcements) throw new Error('Sin plantilla')
    expect(channelTemplateSummary(announcements.data)).toBe('Solo administradores · 2 fijados')
    expect(templateSummary(announcements)).toBe('Solo administradores · 2 fijados')
  })
})

describe('vista previa renderizada', () => {
  it('muestra la plantilla de canal con permisos, fijados y guía', () => {
    const announcements = CHANNEL_TEMPLATES.find(
      (template) => template.id === CHANNEL_TEMPLATE_IDS.announcements,
    )
    if (!announcements) throw new Error('Sin plantilla')
    const html = renderToStaticMarkup(
      createElement(ChannelTemplatePreviewPanel, {
        data: announcements.data,
        name: 'avisos',
      }),
    )
    expect(html).toContain('avisos')
    expect(html).toContain('Solo administradores')
    expect(html).toContain('Fijados de bienvenida')
    expect(html).toContain('Guía del canal')
    expect(html).toContain('Bienvenida a #anuncios')
  })

  it('muestra la vista previa de espacio con canales, notas, listas y avisos de omisión', () => {
    const template = WORKSPACE_TEMPLATES.find(
      (item) => item.id === WORKSPACE_TEMPLATE_IDS.softwareProject,
    )
    if (!template) throw new Error('Sin plantilla')
    const preview = previewWorkspaceTemplate(template.data, ['bugs'])
    const html = renderToStaticMarkup(createElement(WorkspaceTemplatePreviewPanel, { preview }))
    expect(html).toContain('5 canales se crearán')
    expect(html).toContain('1 se omite')
    expect(html).toContain('anuncios')
    expect(html).toContain('bugs')
    expect(html).toContain('Ya existe en el espacio: se omite.')
    expect(html).toContain('Aviso: no se duplican canales')
    expect(html).toContain('#bugs ya existe en este espacio: se omite.')
    expect(html).toContain('Contenido inicial')
    expect(html).toContain('Nota «Notas del proyecto» en #notas')
    expect(html).toContain('Lista «Plan de trabajo» en #dev')
    expect(html).toContain('Lista «Bugs» en #bugs (canal omitido: no se crea)')
  })
})
