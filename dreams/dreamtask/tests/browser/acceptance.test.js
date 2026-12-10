import assert from 'node:assert/strict'
import { test } from 'node:test'
import { card, column, exact, focused, openFixture, press, readApi, signIn, taskAction, taskNamed, title } from './fixture.js'

async function point(locator, x = 0.5, y = 0.5) {
  const box = await locator.boundingBox()
  assert.ok(box)
  return { x: box.x + box.width * x, y: box.y + box.height * y }
}

async function startDrag(page, handle, destination) {
  const start = await point(handle)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(destination.x, destination.y)
}

async function trackRelease(page) {
  await page.evaluate(() => {
    const requestFrame = window.requestAnimationFrame.bind(window)
    window.pauseDragFrames = false
    window.requestAnimationFrame = callback => requestFrame(time => {
      if (!window.pauseDragFrames) callback(time)
    })
    window.addEventListener('pointerup', event => {
      const marker = document.querySelector('[data-column-drop-marker]')
      const taskMarker = document.querySelector('[data-task-drop-marker]')
      window.dragRelease = {
        trusted: event.isTrusted,
        columnBefore: marker?.previousElementSibling?.dataset.columnId ?? null,
        inside: document.querySelector('[data-drop-inside="true"]')?.dataset.taskDrop ?? null,
        taskBefore: taskMarker?.previousElementSibling?.dataset.taskId ?? null,
        taskAfter: taskMarker?.nextElementSibling?.dataset.taskId ?? null,
      }
    }, { capture: true })
  })
}

async function rapidRelease(page, destination) {
  await page.evaluate(() => { window.pauseDragFrames = true })
  try {
    await page.mouse.move(destination.x, destination.y)
    await page.mouse.up()
    return await page.evaluate(() => window.dragRelease)
  } finally {
    await page.evaluate(() => { window.pauseDragFrames = false })
  }
}

test('быстрое отпускание колонки сохраняет видимый слот, за доской перенос отменяется', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  await trackRelease(page)
  const grip = exact(page, 'button', 'Переместить колонку «К работе»')
  const marker = page.locator('[data-column-drop-marker]')
  const second = await point(column(page, 2), 0.75, 0.05)
  const fourth = await point(column(page, 4), 0.75, 0.05)
  const changes = []
  page.on('request', request => {
    if (request.method() === 'PATCH' && request.url().endsWith('/api/columns/1')) changes.push(request)
  })

  await startDrag(page, grip, second)
  await marker.waitFor()
  const cancel = await rapidRelease(page, { x: second.x, y: 30 })
  assert.equal(cancel.trusted, true)
  assert.equal(cancel.columnBefore, '2')
  await marker.waitFor({ state: 'hidden' })
  assert.equal(changes.length, 0)
  assert.deepEqual((await readApi(page, '/api/boards/1')).columns.map(item => item.id), [1, 2, 3, 4])

  await startDrag(page, grip, second)
  await marker.waitFor()
  const moved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().endsWith('/api/columns/1'))
  const release = await rapidRelease(page, fourth)
  assert.equal(release.trusted, true)
  assert.equal(release.columnBefore, '2')
  assert.equal((await (await moved).json()).position, 1)
  assert.deepEqual((await readApi(page, '/api/boards/1')).columns.map(item => item.id), [2, 1, 3, 4])
})

test('быстрое отпускание задачи сохраняет подсвеченного родителя или соседа', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  await trackRelease(page)
  const source = await taskNamed(page, 'Собрать список рисков')
  const first = await taskNamed(page, 'Проверить форму входа')
  const second = await taskNamed(page, 'Утвердить сценарий')
  const firstRow = page.locator(`[data-task-drop="${first.id}"]`)
  const secondRow = page.locator(`[data-task-drop="${second.id}"]`)
  const handle = page.locator(`[data-task-drop="${source.id}"] .task-meta`)
  const marker = page.locator('[data-task-drop-marker]')
  const moves = []
  page.on('request', request => {
    if (request.url().endsWith(`/api/tasks/${source.id}/move`)) moves.push(request.postDataJSON())
  })

  await startDrag(page, handle, await point(firstRow))
  const inside = firstRow.and(page.locator('[data-drop-inside="true"]'))
  await inside.waitFor()
  const cancel = await rapidRelease(page, { x: 600, y: 30 })
  assert.equal(cancel.trusted, true)
  assert.equal(cancel.inside, String(first.id))
  await inside.waitFor({ state: 'hidden' })
  assert.equal(moves.length, 0)
  assert.equal((await taskNamed(page, source.title)).columnId, source.columnId)

  await startDrag(page, handle, await point(firstRow))
  await inside.waitFor()
  const nested = page.waitForResponse(response => response.url().endsWith(`/api/tasks/${source.id}/move`))
  const release = await rapidRelease(page, await point(secondRow))
  assert.equal(release.trusted, true)
  assert.equal(release.inside, String(first.id))
  assert.equal((await (await nested).json()).parentId, first.id)
  await card(column(page, first.columnId), source.id).waitFor()

  await startDrag(page, handle, await point(secondRow, 0.5, 0.95))
  await marker.waitFor()
  const raised = page.waitForResponse(response => response.url().endsWith(`/api/tasks/${source.id}/move`))
  const adjacent = await rapidRelease(page, await point(firstRow))
  assert.equal(adjacent.trusted, true)
  assert.equal(adjacent.taskBefore, String(second.id))
  const moved = await (await raised).json()
  assert.deepEqual([moved.columnId, moved.parentId, moved.position], [second.columnId, null, second.position + 1])
})

test('пунктир показывает итоговое место в группе закреплённых или обычных задач', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const source = await taskNamed(page, 'Собрать список рисков')
  const ordinarySource = await taskNamed(page, 'Написать инструкцию')
  const firstPinned = await taskNamed(page, 'Проверить форму входа')
  const firstOrdinary = await taskNamed(page, 'Проверить права доступа')
  const nestedPinned = await taskNamed(page, 'Собрать референсы')
  const nestedOrdinary = await taskNamed(page, 'Сверить отступы')
  for (const task of [source, firstPinned, nestedPinned]) {
    const response = await page.request.patch(`/api/tasks/${task.id}`, { data: { pinned: true } })
    assert.equal(response.status(), 200)
  }
  const created = await page.request.post('/api/tasks', { data: {
    title: 'Потомок закреплённой подзадачи', columnId: nestedPinned.columnId, parentId: nestedPinned.id,
  } })
  assert.equal(created.status(), 201)
  const descendant = await created.json()
  await page.reload()
  await title(page, source.id).waitFor()
  const row = task => page.locator(`[data-task-drop="${task.id}"]`)
  const marker = page.locator('[data-task-drop-marker]')
  const markerNeighbors = () => marker.evaluate(element => [
    element.previousElementSibling?.dataset.taskId,
    element.nextElementSibling?.dataset.taskId,
    getComputedStyle(element).borderTopStyle,
  ])
  const order = async () => (await readApi(page, `/api/tasks?columnId=${firstPinned.columnId}`))
    .filter(task => task.parentId === null).map(task => task.id)

  await startDrag(page, row(source).locator('.task-meta'), await point(row(firstOrdinary), 0.5, 0.95))
  await marker.waitFor()
  assert.deepEqual(await markerNeighbors(), [String(firstPinned.id), String(firstOrdinary.id), 'dashed'])
  const pinned = page.waitForResponse(response => response.url().endsWith(`/api/tasks/${source.id}/move`))
  await page.mouse.up()
  assert.equal((await pinned).ok(), true)
  await card(column(page, firstPinned.columnId), source.id).waitFor()
  assert.deepEqual(await order(), [firstPinned.id, source.id, firstOrdinary.id])

  await startDrag(page, row(ordinarySource).locator('.task-meta'), await point(row(firstPinned), 0.5, 0.05))
  await marker.waitFor()
  assert.deepEqual(await markerNeighbors(), [String(source.id), String(firstOrdinary.id), 'dashed'])
  const ordinary = page.waitForResponse(response => response.url().endsWith(`/api/tasks/${ordinarySource.id}/move`))
  await page.mouse.up()
  assert.equal((await ordinary).ok(), true)
  assert.deepEqual(await order(), [firstPinned.id, source.id, ordinarySource.id, firstOrdinary.id])
  await card(column(page, firstPinned.columnId), ordinarySource.id).waitFor()

  await startDrag(page, row(source).locator('.task-meta'), await point(row(nestedOrdinary), 0.5, 0.95))
  await marker.waitFor()
  assert.deepEqual(await markerNeighbors(), [String(descendant.id), String(nestedOrdinary.id), 'dashed'])
  const nested = page.waitForResponse(response => response.url().endsWith(`/api/tasks/${source.id}/move`))
  await page.mouse.up()
  const moved = await (await nested).json()
  assert.deepEqual([moved.parentId, moved.position], [nestedPinned.parentId, nestedPinned.position + 1])
})

async function holdRequest(page, path, method) {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route(`**${path}`, async route => {
    if (route.request().method() === method) {
      started.resolve()
      await release.promise
    }
    await route.continue()
  }, { times: 1 })
  return { started: started.promise, release: release.resolve }
}

test('завершение переименования оставляет фокус в выбранном контроле или возвращает к названию', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const task = await taskNamed(page, 'Собрать список рисков')
  const path = `/api/tasks/${task.id}`
  const due = card(page, task.id).locator(`[data-task-due="${task.id}"]`)
  const assignees = card(page, task.id).locator(`[data-task-assignees="${task.id}"]`)
  const calendar = exact(page, 'dialog', 'Календарь срока')
  const date = calendar.locator('[data-calendar-date="2026-12-08"]')
  const editor = exact(page, 'textbox', 'Название задачи')

  const choices = [
    { control: due, choose: () => due.focus() },
    { control: date, choose: () => due.press('Enter'), close: () => date.press('Escape') },
    { control: assignees, choose: () => assignees.focus() },
  ]
  for (const [index, { control, choose, close }] of choices.entries()) {
    const pending = await holdRequest(page, path, 'PATCH')
    const name = `Список рисков, редакция ${index + 1}`
    try {
      await taskAction(page, task.id, 'Переименовать')
      await editor.fill(name)
      await editor.press('Enter')
      await pending.started
      await choose()
      await focused(control)
    } finally {
      pending.release()
    }
    await exact(page, 'button', name).waitFor()
    // Let the usual post-save focus restoration finish before checking the choice.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await control.evaluate(element => document.activeElement === element), true)
    await close?.()
  }

  await taskAction(page, task.id, 'Переименовать')
  await editor.fill('Итоговый список рисков')
  await editor.press('Enter')
  await focused(exact(page, 'button', 'Итоговый список рисков'))
})

test('завершение отправки комментария сохраняет подзадачу в поле до Enter или ухода', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const parent = await taskNamed(page, 'Подготовить макеты')
  const panel = page.locator('.task-panel')
  const comment = exact(panel, 'textbox', 'Комментарий')
  const editor = exact(panel, 'textbox', 'Название подзадачи')
  const creates = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/tasks')) creates.push(request.postDataJSON())
  })

  await title(page, parent.id).press('Enter')
  await panel.getByText('Проверим на небольшом экране.', { exact: true }).waitFor()
  const cases = [
    { name: 'Подзадача по Enter', save: () => editor.press('Enter') },
    { name: 'Подзадача после ухода', save: () => comment.click() },
  ]
  for (const [index, { name, save }] of cases.entries()) {
    const body = `Комментарий из проверки ${index + 1}`
    const pending = await holdRequest(page, `/api/tasks/${parent.id}/comments`, 'POST')
    try {
      await comment.fill(body)
      await comment.press('Control+Enter')
      await pending.started
      await press(panel, 'button', 'Добавить подзадачу')
      await editor.fill(name)
      await focused(editor)
    } finally {
      pending.release()
    }

    await panel.getByText(body, { exact: true }).waitFor()
    assert.equal(await editor.count(), 1)
    assert.equal(await editor.inputValue(), name)
    await focused(editor)
    assert.equal(creates.length, index)
    await save()
    await panel.getByText(name, { exact: true }).waitFor()
    assert.equal(creates.length, index + 1)
    assert.deepEqual(creates[index], { columnId: parent.columnId, parentId: parent.id, title: name })
  }
})

test('отмена перехода к записи без индекса сохраняет черновик, URL и историю', { timeout: 15_000 }, async t => {
  const { page, url } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page, 'admin')
  const task = await taskNamed(page, 'Собрать список рисков')
  const users = exact(page, 'heading', 'Пользователи')
  await press(page, 'button', 'Меню профиля')
  await press(page, 'menuitem', 'Пользователи')
  await users.waitFor()
  await page.evaluate(() => history.replaceState(null, '', '/users#previous'))
  await press(page, 'link', 'К доске')
  await title(page, task.id).click()

  const comment = exact(page.locator('.task-panel'), 'textbox', 'Комментарий')
  const discard = exact(page, 'dialog', 'Закрыть без сохранения?')
  await comment.fill('Черновик перед предыдущей записью')
  await page.evaluate(() => history.back())
  await press(discard, 'button', 'Продолжить редактирование')
  await page.waitForURL(`${url}/`)
  assert.equal(await comment.inputValue(), 'Черновик перед предыдущей записью')
  await focused(comment)

  await page.evaluate(() => history.back())
  await press(discard, 'button', 'Не сохранять')
  await users.waitFor()
  assert.equal(page.url(), `${url}/users#previous`)
  await page.evaluate(() => history.forward())
  await title(page, task.id).waitFor()
  assert.equal(page.url(), `${url}/`)

  // A fragment can add an entry in the same view as the one that contains the draft.
  await page.evaluate(() => history.pushState(null, '', '/#draft'))
  await title(page, task.id).click()
  await comment.fill('Черновик на доске с фрагментом')
  await page.evaluate(() => history.back())
  await press(discard, 'button', 'Продолжить редактирование')
  await page.waitForURL(`${url}/#draft`)
  assert.equal(await comment.inputValue(), 'Черновик на доске с фрагментом')

  await page.evaluate(() => history.back())
  await press(discard, 'button', 'Не сохранять')
  await page.waitForURL(`${url}/`)
  await discard.waitFor({ state: 'hidden' })
  assert.equal(await comment.inputValue(), '')
})

test('Назад на другой локальный документ позволяет отменить уход с черновиком', { timeout: 15_000 }, async t => {
  const { page, url } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const task = await taskNamed(page, 'Собрать список рисков')
  await page.goto('/api/assignees')
  await page.goto('/')
  await title(page, task.id).click()
  const comment = exact(page.locator('.task-panel'), 'textbox', 'Комментарий')
  await comment.fill('Черновик перед уходом из документа')

  const result = Promise.race([
    page.waitForEvent('dialog').then(async dialog => {
      await dialog.dismiss()
      return dialog.type()
    }),
    page.waitForURL(`${url}/api/assignees`).then(() => 'navigated'),
  ])
  await page.evaluate(() => history.back())
  assert.equal(await result, 'beforeunload')
  assert.equal(page.url(), `${url}/`)
  assert.equal(await comment.inputValue(), 'Черновик перед уходом из документа')

  await comment.fill('')
  await page.goBack()
  assert.equal(page.url(), `${url}/api/assignees`)
})
