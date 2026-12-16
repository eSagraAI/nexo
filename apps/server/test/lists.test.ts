import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ListDetail, ListRowComment } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { api, bootstrap, generalOf, register, WsClient } from './support.js'

let app: FastifyInstance
let tempDir: string

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-lists-test-'))
  app = await buildApp({
    config: {
      dataDir: tempDir,
      dbPath: ':memory:',
      uploadsDir: path.join(tempDir, 'uploads'),
      webDistDir: path.join(tempDir, 'missing-web'),
      logger: false,
    },
    logger: false,
    schedulerIntervalMs: 60_000,
  })
})

afterEach(async () => {
  await app.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
})

describe('listas', () => {
  it('crea desde plantilla o en blanco, configura columnas, filas, filtros, orden y comentarios', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const carol = await register(app, 'Carol', 'carol@example.com')
    const general = generalOf(await bootstrap(app, alice))

    const tasksResponse = await api(app, alice, 'POST', `/api/channels/${general.id}/lists`, {
      title: 'Tareas del sprint',
      description: 'Lo que hay que cerrar esta semana',
      template: 'tasks',
    })
    expect(tasksResponse.statusCode, tasksResponse.body).toBe(201)
    const tasks = tasksResponse.json() as ListDetail
    expect(tasks.list.template).toBe('tasks')
    expect(tasks.columns.map((column) => column.kind)).toEqual([
      'text',
      'status',
      'person',
      'date',
      'tag',
    ])
    expect(tasks.rows).toHaveLength(1)
    expect(tasks.totalRows).toBe(1)

    const blankResponse = await api(app, alice, 'POST', `/api/channels/${general.id}/lists`, {
      title: 'Ideas',
      template: 'blank',
    })
    expect(blankResponse.statusCode, blankResponse.body).toBe(201)
    const blank = blankResponse.json() as ListDetail
    expect(blank.columns).toHaveLength(1)
    expect(blank.rows).toHaveLength(0)

    const addColumn = await api(app, bob, 'POST', `/api/lists/${blank.list.id}/columns`, {
      name: 'Prioridad',
      kind: 'status',
      options: ['Alta', 'Baja'],
    })
    expect(addColumn.statusCode, addColumn.body).toBe(201)
    let detail = addColumn.json() as ListDetail
    expect(detail.columns).toHaveLength(2)
    const textColumn = detail.columns[0]
    const statusColumn = detail.columns[1]
    if (!textColumn || !statusColumn) throw new Error('Faltan columnas.')

    const addRow = await api(app, bob, 'POST', `/api/lists/${blank.list.id}/rows`, {
      cells: {
        [textColumn.id]: 'Comprar pan',
        [statusColumn.id]: 'Alta',
      },
      dueDate: '2026-12-22',
    })
    expect(addRow.statusCode, addRow.body).toBe(201)
    detail = addRow.json() as ListDetail
    expect(detail.rows).toHaveLength(1)
    const firstRow = detail.rows[0]
    if (!firstRow) throw new Error('Falta la fila.')
    expect(firstRow.cells[textColumn.id]).toBe('Comprar pan')
    expect(firstRow.cells[statusColumn.id]).toBe('Alta')
    expect(firstRow.dueDate).toBe('2026-12-22')

    const invalidStatus = await api(app, bob, 'POST', `/api/lists/${blank.list.id}/rows`, {
      cells: { [statusColumn.id]: 'Media' },
    })
    expect(invalidStatus.statusCode).toBe(400)
    const invalidDate = await api(app, bob, 'POST', `/api/lists/${blank.list.id}/rows`, {
      dueDate: '22/12/2026',
    })
    expect(invalidDate.statusCode).toBe(400)

    const personColumnResponse = await api(
      app,
      alice,
      'POST',
      `/api/lists/${blank.list.id}/columns`,
      {
        name: 'Persona',
        kind: 'person',
      },
    )
    expect(personColumnResponse.statusCode, personColumnResponse.body).toBe(201)
    detail = personColumnResponse.json() as ListDetail
    const personColumn = detail.columns[2]
    if (!personColumn) throw new Error('Falta la columna de persona.')

    const invalidPerson = await api(
      app,
      alice,
      'PATCH',
      `/api/lists/${blank.list.id}/rows/${firstRow.id}`,
      {
        cells: { [personColumn.id]: carol.user.id },
      },
    )
    expect(invalidPerson.statusCode).toBe(400)

    const assign = await api(
      app,
      alice,
      'PATCH',
      `/api/lists/${blank.list.id}/rows/${firstRow.id}`,
      {
        cells: { [personColumn.id]: bob.user.id, [textColumn.id]: 'Comprar pan integral' },
        dueDate: '2026-12-19',
      },
    )
    expect(assign.statusCode, assign.body).toBe(200)
    detail = assign.json() as ListDetail
    expect(detail.rows[0]?.cells[personColumn.id]).toBe(bob.user.id)
    expect(detail.rows[0]?.dueDate).toBe('2026-12-19')

    const secondRowResponse = await api(app, alice, 'POST', `/api/lists/${blank.list.id}/rows`, {
      cells: {
        [textColumn.id]: 'Llamar al banco',
        [statusColumn.id]: 'Baja',
        [personColumn.id]: alice.user.id,
      },
      dueDate: '2026-12-18',
    })
    expect(secondRowResponse.statusCode, secondRowResponse.body).toBe(201)
    detail = secondRowResponse.json() as ListDetail
    expect(detail.rows).toHaveLength(2)

    const filtered = await api(app, bob, 'GET', `/api/lists/${blank.list.id}?filter=pan`)
    expect(filtered.statusCode).toBe(200)
    const filteredDetail = filtered.json() as ListDetail
    expect(filteredDetail.rows).toHaveLength(1)
    expect(filteredDetail.totalRows).toBe(2)
    expect(filteredDetail.filtered).toBe(true)

    const filteredByPerson = await api(app, bob, 'GET', `/api/lists/${blank.list.id}?filter=Alice`)
    expect((filteredByPerson.json() as ListDetail).rows).toHaveLength(1)

    const sortedAsc = await api(app, bob, 'GET', `/api/lists/${blank.list.id}?sort=dueDate&dir=asc`)
    const ascRows = (sortedAsc.json() as ListDetail).rows
    expect(ascRows.map((row) => row.dueDate)).toEqual(['2026-12-18', '2026-12-19'])

    const sortedDesc = await api(
      app,
      bob,
      'GET',
      `/api/lists/${blank.list.id}?sort=dueDate&dir=desc`,
    )
    const descRows = (sortedDesc.json() as ListDetail).rows
    expect(descRows.map((row) => row.dueDate)).toEqual(['2026-12-19', '2026-12-18'])

    const sortedByText = await api(
      app,
      bob,
      'GET',
      `/api/lists/${blank.list.id}?sort=${textColumn.id}&dir=asc`,
    )
    expect((sortedByText.json() as ListDetail).rows.map((row) => row.cells[textColumn.id])).toEqual(
      ['Comprar pan integral', 'Llamar al banco'],
    )

    const commentResponse = await api(
      app,
      bob,
      'POST',
      `/api/lists/${blank.list.id}/rows/${firstRow.id}/comments`,
      { content: 'Lo compro de camino a casa.' },
    )
    expect(commentResponse.statusCode, commentResponse.body).toBe(201)
    const comment = commentResponse.json() as ListRowComment
    expect(comment.author.name).toBe('Bob')
    expect(comment.content).toBe('Lo compro de camino a casa.')

    const comments = await api(
      app,
      alice,
      'GET',
      `/api/lists/${blank.list.id}/rows/${firstRow.id}/comments`,
    )
    expect(comments.statusCode).toBe(200)
    expect((comments.json() as { comments: ListRowComment[] }).comments).toHaveLength(1)

    const withComment = await api(app, alice, 'GET', `/api/lists/${blank.list.id}`)
    const commentRow = (withComment.json() as ListDetail).rows.find((row) => row.id === firstRow.id)
    expect(commentRow?.commentCount).toBe(1)

    const renameColumn = await api(
      app,
      alice,
      'PATCH',
      `/api/lists/${blank.list.id}/columns/${statusColumn.id}`,
      { name: 'Urgencia', options: ['Alta', 'Media', 'Baja'] },
    )
    expect(renameColumn.statusCode, renameColumn.body).toBe(200)
    const renamed = (renameColumn.json() as ListDetail).columns.find(
      (column) => column.id === statusColumn.id,
    )
    expect(renamed?.name).toBe('Urgencia')
    expect(renamed?.options).toEqual(['Alta', 'Media', 'Baja'])

    const deleteColumn = await api(
      app,
      alice,
      'DELETE',
      `/api/lists/${blank.list.id}/columns/${statusColumn.id}`,
    )
    expect(deleteColumn.statusCode).toBe(200)
    expect((deleteColumn.json() as ListDetail).columns).toHaveLength(2)

    const deleteRow = await api(
      app,
      alice,
      'DELETE',
      `/api/lists/${blank.list.id}/rows/${firstRow.id}`,
    )
    expect(deleteRow.statusCode).toBe(200)
    expect((deleteRow.json() as ListDetail).rows).toHaveLength(1)

    // Permisos: Carol está en otro espacio; Bob no puede borrar la lista.
    const denied = await api(app, carol, 'GET', `/api/lists/${blank.list.id}`)
    expect(denied.statusCode).toBe(404)
    const deniedDelete = await api(app, bob, 'DELETE', `/api/lists/${blank.list.id}`)
    expect(deniedDelete.statusCode).toBe(403)
    const deleted = await api(app, alice, 'DELETE', `/api/lists/${blank.list.id}`)
    expect(deleted.statusCode).toBe(200)
    const gone = await api(app, alice, 'GET', `/api/lists/${blank.list.id}`)
    expect(gone.statusCode).toBe(404)

    const lists = await api(app, bob, 'GET', `/api/channels/${general.id}/lists`)
    expect(lists.statusCode).toBe(200)
    const listSummaries = (lists.json() as { lists: Array<{ id: string; rowCount: number }> }).lists
    expect(listSummaries.map((item) => item.id)).toContain(tasks.list.id)
    expect(listSummaries.map((item) => item.id)).not.toContain(blank.list.id)
  })

  it('emite lists.refresh a los miembros del canal cuando cambia una lista', async () => {
    const alice = await register(app, 'Alice', 'alice@example.com')
    const inviteCode = (await bootstrap(app, alice)).workspace.inviteCode
    const bob = await register(app, 'Bob', 'bob@example.com', inviteCode)
    const general = generalOf(await bootstrap(app, alice))

    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const wsUrl = `${address.replace('http', 'ws')}/ws`
    const bobWs = new WsClient(wsUrl, bob.cookie)
    await bobWs.opened

    const created = await api(app, alice, 'POST', `/api/channels/${general.id}/lists`, {
      title: 'Compartida',
      template: 'project',
    })
    expect(created.statusCode, created.body).toBe(201)
    const refresh = await bobWs.waitFor('lists.refresh', (event) => event.channelId === general.id)
    expect(refresh.channelId).toBe(general.id)
    bobWs.close()
  })
})
