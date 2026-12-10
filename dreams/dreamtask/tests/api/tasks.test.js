import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { admin, member, startApp } from './client.js'

test('удаление задачи очищает её ветку и сохраняет порядок соседей', async (t) => {
  const { request } = await (await startApp(t)).login(member)
  const board = (await request('/api/boards/1')).data
  const [column] = board.columns
  const [target, ...siblings] = board.tasks.filter(task => task.columnId === column.id && !task.archivedAt)
  const create = async (parentId, title) => {
    const response = await request('/api/tasks', { method: 'POST', body: { columnId: column.id, parentId, title } })
    assert.equal(response.status, 201)
    return response.data.id
  }
  const child = await create(target.id, 'Подзадача')
  const grandchild = await create(child, 'Вложенная подзадача')
  const detached = await create(target.id, 'Отдельно архивированная подзадача')
  assert.equal((await request(`/api/tasks/${detached}/archive`, { method: 'POST' })).status, 200)
  const comment = (await request(`/api/tasks/${grandchild}/comments`, {
    method: 'POST', body: { body: 'Комментарий удаляемой ветки' }
  })).data
  assert.equal((await request(`/api/comments/${comment.id}`, { method: 'PATCH', body: { liked: true } })).status, 200)

  assert.equal((await request(`/api/tasks/${target.id}`, { method: 'DELETE' })).status, 204)
  for (const id of [target.id, child, grandchild]) assert.equal((await request(`/api/tasks/${id}`)).status, 404)
  assert.equal((await request(`/api/comments/${comment.id}`, { method: 'DELETE' })).data.error, 'Комментарий не найден')
  const after = (await request(`/api/tasks?columnId=${column.id}`)).data
  assert.deepEqual(after.filter(task => !task.archivedAt).map(({ id, position }) => [id, position]),
    siblings.map(({ id }, index) => [id, index]))
  const restored = await request(`/api/tasks/${detached}/restore`, { method: 'POST', body: { original: true } })
  assert.equal(restored.data.parentId, null)
  assert.equal((await request(`/api/tasks/${target.id}`, { method: 'DELETE' })).data.error, 'Задача не найдена')
})

test('HTTP API переносит ветки и восстанавливает прежнее или новое место', async (t) => {
  const { request } = await (await startApp(t)).login(member)
  const post = (path, body) => request('/api' + path, { method: 'POST', body })
  const board = await post('/boards', { title: 'Ветви' })
  assert.equal(board.status, 201)
  const boardPath = '/boards/' + board.data.id
  const first = (await post(boardPath + '/columns', { title: 'Первая' })).data.id
  const second = (await post(boardPath + '/columns', { title: 'Вторая' })).data.id

  const add = async (columnId, title, parentId) => {
    const response = await post('/tasks', { columnId, title, parentId })
    assert.equal(response.status, 201)
    return response.data.id
  }
  const task = await add(first, 'Первая задача')
  const child = await add(first, 'Подзадача', task)
  let deepest = child
  for (let depth = 1; depth <= 8; depth++) deepest = await add(first, 'Уровень ' + depth, deepest)
  const sibling = await add(first, 'Соседняя подзадача', task)
  const anchor = await add(second, 'Верхняя задача')
  const move = (taskId, body) => post('/tasks/' + taskId + '/move', body)
  const get = async (taskId) => (await request('/api/tasks/' + taskId)).data

  const invalid = await move(task, { columnId: first, parentId: deepest, placement: 'last' })
  assert.equal(invalid.status, 400)
  const wrongRelative = await move(task, { columnId: second, parentId: null, placement: 'after', relativeId: child })
  assert.equal(wrongRelative.status, 400)
  assert.equal((await get(deepest)).columnId, first)

  const moved = await move(child, { columnId: second, parentId: null, placement: 'before', relativeId: anchor })
  assert.equal(moved.status, 200)
  assert.equal(moved.data.parentId, null)
  assert.equal(moved.data.position, 0)
  assert.equal((await get(deepest)).columnId, second)
  const nested = await move(child, { columnId: first, parentId: task, placement: 'before', relativeId: sibling })
  assert.equal(nested.data.parentId, task)
  assert.equal(nested.data.position, 0)
  assert.equal((await get(deepest)).columnId, first)

  const archived = await post('/tasks/' + child + '/archive')
  assert.equal(archived.status, 200)
  assert.equal(archived.data.columnId, first)
  assert.ok(archived.data.archivedAt)
  assert.equal((await get(deepest)).archivedAt, null)
  assert.equal((await move(deepest, { columnId: second, parentId: null, placement: 'last' })).status, 409)

  const restored = await post('/tasks/' + child + '/restore', { original: true })
  assert.equal(restored.data.parentId, task)
  assert.equal(restored.data.position, 0)
  await post('/tasks/' + child + '/archive')
  const recovered = await post('/tasks/' + child + '/restore')
  assert.equal(recovered.data.parentId, null)
  assert.equal(recovered.data.position, 1)
  assert.equal(recovered.data.archivedAt, null)
})

test('изменения, назначения, комментарии и сессия сохраняются при перезапуске', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dreamtask-api-'))
  const databasePath = join(directory, 'db.sqlite')
  let first
  let second
  t.after(async () => {
    await first?.stop()
    await second?.stop()
    await rm(directory, { recursive: true, force: true })
  })
  first = await startApp(t, { databasePath })
  const session = await first.login(member)
  const boards = await session.request('/api/boards')
  assert.equal(boards.status, 200)
  const list = boards.data
  assert.equal(list.length, 3)
  const board = (await session.request('/api/boards/' + list[0].id)).data
  const people = (await session.request('/api/assignees')).data
  const task = await session.request('/api/tasks', {
    method: 'POST',
    body: { columnId: board.columns[0].id, title: 'Данные после запуска', assigneeIds: people.map(({ id }) => id) }
  })
  assert.equal(task.status, 201)
  const path = '/api/tasks/' + task.data.id
  const wrongDate = await session.request(path, { method: 'PATCH', body: { dueDate: '2026-02-29' } })
  assert.equal(wrongDate.status, 400)
  assert.equal(wrongDate.data.field, 'dueDate')
  const updated = await session.request(path, {
    method: 'PATCH', body: { description: 'Текст\nна двух строках', dueDate: '2028-02-29', pinned: true, completed: true }
  })
  assert.equal(updated.status, 200)
  assert.equal(updated.data.description, 'Текст\nна двух строках')
  const comment = await session.request(path + '/comments', { method: 'POST', body: { body: 'Готово к проверке' } })
  assert.equal(comment.status, 201)
  const commentPath = '/api/comments/' + comment.data.id
  const adminSession = await first.login(admin)
  const like = { method: 'PATCH', body: { liked: true } }
  assert.equal((await adminSession.request(commentPath, { method: 'DELETE' })).status, 403)
  assert.equal((await session.request(commentPath, like)).data.likeCount, 1)
  assert.equal((await session.request(commentPath, like)).data.likeCount, 1)
  const sharedReaction = await adminSession.request(commentPath, like)
  assert.equal(sharedReaction.data.likeCount, 2)
  assert.equal(sharedReaction.data.canDelete, false)
  await first.stop()

  second = await startApp(t, { databasePath })
  const headers = { Cookie: session.cookie }
  assert.equal((await second.request('/api/me', { headers })).status, 200)
  const saved = await second.request(path, { headers })
  assert.deepEqual(saved.data.assigneeIds, people.map(({ id }) => id))
  assert.equal(saved.data.completed, true)
  assert.equal(saved.data.pinned, true)
  assert.equal(saved.data.dueDate, '2028-02-29')
  const savedComment = (await second.request(path + '/comments', { headers })).data[0]
  assert.equal(savedComment.body, 'Готово к проверке')
  assert.equal(savedComment.liked, true)
  assert.equal(savedComment.likeCount, 2)
  const unliked = await second.request(commentPath, { method: 'PATCH', headers, body: { liked: false } })
  assert.equal(unliked.data.liked, false)
  assert.equal(unliked.data.likeCount, 1)
  assert.equal((await second.request(commentPath, { method: 'DELETE', headers })).status, 204)
  assert.deepEqual((await second.request(path + '/comments', { headers })).data, [])
  const nextComment = await second.request(path + '/comments', { method: 'POST', headers, body: { body: 'Новый комментарий' } })
  assert.ok(nextComment.data.id > comment.data.id)
  assert.equal((await second.request(commentPath, { method: 'DELETE', headers })).status, 404)
  assert.equal((await second.request('/api/boards', { headers })).data.length, 3)
})
