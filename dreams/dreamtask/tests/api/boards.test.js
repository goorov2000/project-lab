import assert from 'node:assert/strict'
import { test } from 'node:test'
import { member, startApp } from './client.js'

test('первый запуск готовит исходные доски и контрольные задания макета', async (t) => {
  const app = await startApp(t)
  const { request } = await app.login(member)
  const boards = await request('/api/boards')
  assert.equal(boards.status, 200)
  assert.deepEqual(boards.data.map((board) => board.title), ['Запуск', 'Улучшения', 'Поддержка'])
  const board = (await request('/api/boards/' + boards.data[0].id)).data
  assert.deepEqual(board.columns.map((column) => [column.title, column.color]), [
    ['К работе', 'purple'], ['В работе', 'blue'], ['На проверке', 'amber'], ['Готово', 'green']
  ])

  const activeRoots = (column) => board.tasks.filter((task) =>
    task.columnId === column.id && task.parentId === null && task.archivedAt === null)
  assert.deepEqual(board.columns.map((column) => activeRoots(column).map((task) => task.title)), [
    ['Собрать список рисков', 'Написать инструкцию', 'Уточнить сроки'],
    ['Подготовить макеты', 'Настроить уведомления', 'Обновить тексты'],
    ['Проверить форму входа', 'Проверить права доступа'],
    ['Утвердить сценарий', 'Описать роли']
  ])
  assert.ok(activeRoots(board.columns[3]).every((task) => task.completed))
  assert.equal(board.tasks.filter((task) => task.columnId === board.columns[3].id && task.archivedAt).length, 2)
  const parent = activeRoots(board.columns[1])[0]
  assert.equal(parent.description, 'Подготовить три макета доски.')
  assert.equal(parent.dueDate, '2026-12-09')
  assert.deepEqual(board.tasks.filter(({ parentId }) => parentId === parent.id).map((task) =>
    [task.title, task.completed, task.dueDate]), [
    ['Собрать референсы', true, '2026-12-08'],
    ['Сверить отступы', false, '2026-12-10']
  ])
  const comments = await request('/api/tasks/' + parent.id + '/comments')
  assert.deepEqual(comments.data.map((comment) => [comment.body, comment.authorName]), [
    ['Проверим на небольшом экране.', 'Анна Котова']
  ])
})

test('доски и колонки создаются, копируются и удаляются независимо', async (t) => {
  const app = await startApp(t)
  const { request } = await app.login(member)
  const createBoard = await request('/api/boards', { method: 'POST', body: { title: '  Проверка доски  ' } })
  assert.equal(createBoard.status, 201)
  const { id } = createBoard.data
  const path = '/api/boards/' + id
  const renamed = await request(path, { method: 'PATCH', body: { title: 'План' } })
  assert.equal(renamed.data.title, 'План')

  const first = (await request(path + '/columns', { method: 'POST', body: { title: 'Первая колонка' } })).data
  const second = (await request(path + '/columns', { method: 'POST', body: { title: 'Вторая колонка' } })).data
  assert.ok(first.id && second.id)
  assert.equal((await request('/api/columns/' + second.id, {
    method: 'PATCH', body: { position: 0, title: 'Работа', color: 'pink' }
  })).status, 200)

  const task = (await request('/api/tasks', { method: 'POST', body: { columnId: second.id, title: 'Задача' } })).data
  const child = (await request('/api/tasks', {
    method: 'POST', body: { columnId: second.id, parentId: task.id, title: 'Подзадача' }
  })).data
  const archived = (await request('/api/tasks', { method: 'POST', body: { columnId: second.id, title: 'Архив' } })).data
  await request('/api/tasks/' + archived.id + '/archive', { method: 'POST' })
  await request('/api/tasks/' + child.id + '/comments', { method: 'POST', body: { body: 'Комментарий источника' } })

  const duplicate = await request(path + '/duplicate', { method: 'POST' })
  assert.equal(duplicate.status, 201)
  assert.equal(duplicate.data.title, 'План — копия')
  const copy = (await request('/api/boards/' + duplicate.data.id)).data
  assert.deepEqual(copy.columns.map(({ title, color }) => [title, color]), [['Работа', 'pink'], ['Первая колонка', null]])
  const copiedTask = copy.tasks.find(({ title }) => title === 'Задача')
  const copiedChild = copy.tasks.find(({ title }) => title === 'Подзадача')
  assert.notEqual(copiedTask.id, task.id)
  assert.notEqual(copiedChild.id, child.id)
  assert.equal(copiedChild.parentId, copiedTask.id)
  assert.equal(copy.tasks.length, 2)
  assert.deepEqual((await request('/api/tasks/' + copiedChild.id + '/comments')).data, [])

  assert.equal((await request(path, { method: 'DELETE' })).status, 204)
  assert.equal((await request(path)).status, 404)
  assert.equal((await request('/api/tasks/' + child.id)).status, 404)
  assert.equal((await request('/api/boards/' + duplicate.data.id)).status, 200)
})

test('удаление колонки очищает её задачи и архив и уплотняет порядок', async (t) => {
  const app = await startApp(t)
  const { request } = await app.login(member)
  const before = (await request('/api/boards/1')).data
  const [, target] = before.columns
  const taskPath = '/api/tasks/' + before.tasks.find(task => task.columnId === target.id && task.parentId === null).id
  const archive = (await request('/api/tasks', {
    method: 'POST', body: { columnId: target.id, title: 'Архив проверяемой колонки' }
  })).data
  assert.equal((await request(`/api/tasks/${archive.id}/archive`, { method: 'POST' })).status, 200)
  const path = `/api/columns/${target.id}`
  assert.equal((await app.request(path, { method: 'DELETE' })).status, 401)
  assert.equal((await request(path, { method: 'DELETE' })).status, 204)
  assert.equal((await request(path, { method: 'DELETE' })).data.error, 'Колонка не найдена')
  assert.equal((await request(taskPath)).status, 404)
  assert.equal((await request(`/api/tasks/${archive.id}`)).status, 404)
  const after = (await request('/api/boards/1')).data
  assert.deepEqual(after.columns.map(({ id, position }) => [id, position]),
    before.columns.filter(item => item.id !== target.id).map(({ id }, index) => [id, index]))
  assert.deepEqual(after.tasks, before.tasks.filter(task => task.columnId !== target.id))
})
