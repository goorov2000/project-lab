import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { addTask, capture, card, column, exact, focused, openFixture, readApi, signIn, taskNamed, title } from './fixture.js'

test('вкладки закрываются без удаления досок, а карточка открывает поле подзадачи', { timeout: 20_000 }, async t => {
  const { page } = await openFixture(t)
  await signIn(page)
  const task = await taskNamed(page, 'Собрать список рисков')
  const launch = exact(page, 'tab', 'Запуск')
  const improvements = exact(page, 'tab', 'Улучшения')
  assert.equal(await page.locator('.chrome-brand').textContent(), 'DreamTask')
  await capture(page, 'board-tabs')

  await exact(page, 'button', 'Закрыть вкладку «Улучшения»').click()
  await improvements.waitFor({ state: 'hidden' })
  assert.equal(await launch.getAttribute('aria-selected'), 'true')

  await title(page, task.id).click()
  const panel = page.locator('.task-panel')
  await exact(panel, 'textbox', 'Комментарий').fill('Черновик перед закрытием вкладки')
  await exact(page, 'button', 'Закрыть вкладку «Запуск»').click()
  const discard = exact(page, 'dialog', 'Закрыть без сохранения?')
  await exact(discard, 'button', 'Продолжить редактирование').click()
  assert.equal(await launch.getAttribute('aria-selected'), 'true')
  assert.equal(await exact(panel, 'textbox', 'Комментарий').inputValue(), 'Черновик перед закрытием вкладки')
  await exact(page, 'button', 'Закрыть вкладку «Запуск»').click()
  await exact(discard, 'button', 'Не сохранять').click()
  await exact(page, 'heading', 'Поддержка').waitFor()
  await exact(page, 'tab', 'Поддержка').press('Delete')
  await exact(page, 'heading', 'Нет открытых досок').waitFor()

  await page.reload()
  await exact(page, 'heading', 'Нет открытых досок').waitFor()
  assert.equal((await readApi(page, '/api/boards')).length, 3)
  await exact(page, 'button', 'Все доски').click()
  await exact(page, 'menuitem', 'Запуск').click()
  await focused(launch)

  await exact(card(page, task.id), 'button', `Добавить подзадачу к «${task.title}»`).press('Enter')
  const input = exact(card(page, task.id), 'textbox', 'Название подзадачи')
  await focused(input)
  await input.fill('Подзадача из карточки')
  await input.press('Enter')
  await card(page, task.id).getByRole('button', { name: /^Подзадача из карточки/ }).waitFor()
  assert.equal((await taskNamed(page, 'Подзадача из карточки')).parentId, task.id)
})

async function dragTo(page, from, x, y) {
  const box = await from.boundingBox()
  assert.ok(box)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y)
}

async function dashed(locator) {
  await locator.waitFor()
  const properties = await locator.evaluate(element => {
    const style = getComputedStyle(element)
    return [style.borderTopWidth, style.borderTopStyle]
  })
  assert.deepEqual(properties, ['2px', 'dashed'])
}

test('перенос колонки показывает место вставки, отменяется и сохраняет новый порядок', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const grip = exact(page, 'button', 'Переместить колонку «К работе»')
  const marker = page.locator('[data-column-drop-marker]')
  const lanes = page.locator('[data-board-lanes]')
  const firstPosition = () => lanes.locator('[data-column-id]').first().getAttribute('data-column-id')

  const target = await column(page, 2).boundingBox()
  const x = target.x + target.width * 0.75
  const y = target.y + 20
  await dragTo(page, grip, x, y)
  await dashed(marker)
  assert.equal(await marker.evaluate(node => node.previousElementSibling.dataset.columnId), '2')
  await capture(page, '12-column-drag')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await marker.waitFor({ state: 'hidden' })
  await focused(grip)
  assert.equal(await firstPosition(), '1')

  await dragTo(page, grip, x, y)
  await dashed(marker)
  await page.mouse.up()
  await lanes.locator('[data-column-id="2"] + [data-column-id="1"]').waitFor()
  await focused(grip)
  assert.deepEqual((await readApi(page, '/api/boards/1')).columns.map(column => column.id), [2, 1, 3, 4])
})

test('перенос задачи показывает цели до, после и внутрь и умеет поднимать подзадачу', { timeout: 20_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const source = await taskNamed(page, 'Сверить отступы')
  const target = await taskNamed(page, 'Собрать список рисков')
  const targetRow = card(column(page, 1), target.id).locator(`[data-task-drop="${target.id}"]`)
  const sourceMeta = column(page, 2).locator(`[data-task-drop="${source.id}"] .task-meta`)
  const marker = page.locator('[data-task-drop-marker]')
  const targetBox = await targetRow.boundingBox()
  const x = targetBox.x + targetBox.width / 2

  await dragTo(page, sourceMeta, x, targetBox.y + 4)
  await dashed(marker)
  assert.equal(await marker.evaluate(node => node.nextElementSibling.dataset.taskId), String(target.id))
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await marker.waitFor({ state: 'hidden' })
  assert.equal((await taskNamed(page, source.title)).parentId, source.parentId)

  await dragTo(page, sourceMeta, x, targetBox.y + targetBox.height - 4)
  await dashed(marker)
  assert.equal(await marker.evaluate(node => node.previousElementSibling.dataset.taskId), String(target.id))
  await capture(page, '13-task-drag-after')
  await page.mouse.up()
  await column(page, 1).locator(`article[data-task-id="${target.id}"] + article[data-task-id="${source.id}"]`).waitFor()
  const raised = await taskNamed(page, source.title)
  assert.deepEqual([raised.columnId, raised.parentId], [1, null])

  const nestedTarget = await taskNamed(page, 'Проверить форму входа')
  const nestedRow = card(column(page, 3), nestedTarget.id).locator(`[data-task-drop="${nestedTarget.id}"]`)
  const nestedBox = await nestedRow.boundingBox()
  await dragTo(page, column(page, 1).locator(`[data-task-drop="${source.id}"] .task-meta`), nestedBox.x + nestedBox.width / 2, nestedBox.y + nestedBox.height / 2)
  const inside = column(page, 3).locator(`[data-task-drop="${nestedTarget.id}"][data-drop-inside="true"]`)
  await inside.waitFor()
  assert.equal(await inside.evaluate(element => getComputedStyle(element, '::after').borderTopWidth), '2px')
  await capture(page, '14-task-drag-inside')
  await page.mouse.up()
  await card(column(page, 3), nestedTarget.id).locator(`[data-task-id="${source.id}"]`).waitFor()
  const nested = await taskNamed(page, source.title)
  assert.deepEqual([nested.columnId, nested.parentId], [3, nestedTarget.id])
})

async function createResource(page, path, data) {
  const response = await page.request.post(path, { data })
  assert.equal(response.status(), 201, path)
  return response.json()
}

test('стрессовые данные остаются доступны на 320 CSS px и при масштабе 200%', { timeout: 35_000 }, async t => {
  const { page } = await openFixture(t, {
    viewport: { width: 640, height: 1136 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  await signIn(page, 'admin')

  const lastBoard = 'Контрольная доска 20'
  for (let index = 4; index <= 20; index++) {
    await createResource(page, '/api/boards', { title: `Контрольная доска ${index}` })
  }
  let emptyColumn
  for (let index = 5; index <= 12; index++) {
    emptyColumn = await createResource(page, '/api/boards/1/columns', { title: `Контрольная колонка ${index}` })
  }
  const assigneeIds = (await readApi(page, '/api/assignees')).map(user => user.id)
  for (let index = 4; index <= 20; index++) {
    const user = await createResource(page, '/api/users', {
      name: `Проверка Исполнитель ${index}`,
      email: `stress-${index}@dreamtask.test`,
      password: 'DemoStress2026!',
      role: 'member',
    })
    assigneeIds.push(user.id)
  }

  const longWord = 'Д'.repeat(180)
  const root = await createResource(page, '/api/tasks', { columnId: 1, title: longWord, assigneeIds, pinned: true })
  let parent = root
  for (let level = 1; level <= 8; level++) {
    parent = await createResource(page, '/api/tasks', { columnId: 1, parentId: parent.id, title: `Подзадача уровня ${level}` })
  }

  await page.reload()
  await exact(page, 'button', 'Собрать список рисков').waitFor()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
  assert.equal(await page.evaluate(() => visualViewport.scale), 2)
  assert.equal(await page.evaluate(() => Math.round(visualViewport.width)), 320)
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  await page.setViewportSize({ width: 320, height: 568 })

  assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [320, 320])
  assert.equal(await page.getByRole('tab').count(), 20)
  await exact(page, 'tab', 'Запуск').press('End')
  await exact(page, 'heading', lastBoard).waitFor()
  await focused(exact(page, 'tab', lastBoard))
  assert.equal(await exact(page, 'tab', lastBoard).getAttribute('aria-selected'), 'true')
  await exact(page, 'tab', lastBoard).press('Home')
  await exact(page, 'heading', 'Запуск').waitFor()
  await focused(exact(page, 'tab', 'Запуск'))

  const picker = exact(page, 'button', 'Колонка: К работе')
  await picker.press('Enter')
  assert.equal(await page.getByRole('menuitemradio').count(), 12)
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await exact(page, 'button', `Колонка: ${emptyColumn.title}`).waitFor()
  await addTask(page, emptyColumn.id).waitFor()
  assert.equal(await column(page, emptyColumn.id).locator('.column-count').textContent(), '0')
  await exact(page, 'button', `Колонка: ${emptyColumn.title}`).press('Enter')
  await exact(page, 'menuitemradio', 'К работе').press('Enter')
  assert.equal(await page.locator('[data-column-id]:visible').count(), 1)

  const rootCard = card(page, root.id)
  const rootTitle = title(page, root.id)
  await rootTitle.scrollIntoViewIfNeeded()
  const cardBox = await rootCard.boundingBox()
  const titleBox = await rootTitle.boundingBox()
  assert.equal(await rootTitle.textContent(), longWord)
  assert.ok(titleBox.x > cardBox.x && titleBox.x + titleBox.width < cardBox.x + cardBox.width)
  assert.equal(await title(page, parent.id).isVisible(), true)
  assert.equal(await rootCard.locator('.task-row-nested').count(), 8)
  await capture(page, '15-stress-long-title')

  const people = rootCard.locator(`[data-task-assignees="${root.id}"]`)
  assert.match(await people.textContent(), /\+18/)
  await people.press('Enter')
  const assignees = exact(page, 'dialog', 'Выбор исполнителей')
  assert.equal(await assignees.getByRole('checkbox', { checked: true }).count(), 20)
  await assignees.getByRole('searchbox').fill('Проверка Исполнитель 20')
  assert.equal(await assignees.getByRole('checkbox').count(), 1)
  await page.keyboard.press('Escape')
  await assignees.waitFor({ state: 'hidden' })
  await focused(people)

  const deepest = title(page, parent.id)
  await deepest.scrollIntoViewIfNeeded()
  await deepest.press('Enter')
  const panel = page.locator('dialog.task-panel[open]')
  await focused(panel.locator('[data-task-panel-heading]'))
  assert.match(await panel.locator('[data-task-panel-heading]').textContent(), /Подзадача уровня 8/)
  await exact(panel, 'button', 'К доске').press('Enter')
  await focused(deepest)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
})

test('удаление прежней доски не сбрасывает вкладку, созданную при незавершённом запросе', { timeout: 20_000 }, async t => {
  const { page } = await openFixture(t)
  await signIn(page)
  const name = 'Новая вкладка при удалении'
  const creation = Promise.withResolvers()
  const allowCreation = Promise.withResolvers()
  const allowDeletion = Promise.withResolvers()
  await page.route('**/api/boards', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch()
    creation.resolve()
    await allowCreation.promise
    await route.fulfill({ response })
  })
  await page.route('**/api/boards/1', async route => {
    if (route.request().method() !== 'DELETE') return route.continue()
    await allowDeletion.promise
    await route.continue()
  })

  try {
    await exact(page, 'button', 'Создать доску').click()
    const input = exact(page, 'textbox', 'Название доски')
    await input.fill(name)
    await input.press('Enter')
    await creation.promise

    await exact(page, 'button', 'Действия доски «Запуск»').click()
    await exact(page, 'menuitem', 'Удалить доску').click()
    const dialog = page.getByRole('dialog', { name: /Удалить доску.*Запуск/ })
    await exact(dialog, 'button', 'Удалить доску').click()
    allowCreation.resolve()
    // Release deletion independently so the fixture also permits serialized requests.
    await delay(300)
    allowDeletion.resolve()
    await dialog.waitFor({ state: 'hidden' })
    await exact(page, 'heading', name).waitFor()
    assert.deepEqual(await page.getByRole('tab').allTextContents(), ['Улучшения', 'Поддержка', name])
    const selected = page.getByRole('tab', { selected: true })
    assert.deepEqual(await selected.allTextContents(), [name])
    await focused(exact(page, 'tab', name))
    assert.deepEqual((await readApi(page, '/api/boards')).map(board => board.title), ['Улучшения', 'Поддержка', name])
  } finally {
    allowCreation.resolve()
    allowDeletion.resolve()
  }
})

test('участник удаляет задачу с подзадачами через панель', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t)
  await signIn(page)
  const task = await taskNamed(page, 'Подготовить макеты')
  const child = await taskNamed(page, 'Собрать референсы')
  await title(page, task.id).click()
  const panel = page.locator('.task-panel')
  const comment = exact(panel, 'textbox', 'Комментарий')
  await comment.fill('Черновик перед удалением')
  const actions = exact(panel, 'button', 'Действия задачи')
  const showDelete = async () => {
    await actions.press('Enter')
    const option = exact(page, 'menuitem', 'Удалить задачу')
    assert.equal(await option.count(), 1)
    await option.press('Enter')
  }
  const dialog = exact(page, 'dialog', 'Удалить задачу «Подготовить макеты»?')
  const cancel = exact(dialog, 'button', 'Отмена')
  const confirm = exact(dialog, 'button', 'Удалить задачу')
  await showDelete()
  await focused(cancel)
  await dialog.getByText('Несохранённые изменения в открытой задаче будут потеряны.').waitFor()
  await cancel.press('Enter')
  await focused(actions)
  assert.equal(await comment.inputValue(), 'Черновик перед удалением')

  await page.route(`**/api/tasks/${task.id}`, async route => {
    if (route.request().method() !== 'DELETE') return route.continue()
    await route.fulfill({ status: 503, json: { error: 'Попробуйте ещё раз' } })
  })
  await showDelete()
  await confirm.press('Enter')
  await dialog.getByText('Попробуйте ещё раз').waitFor()
  assert.equal(await comment.inputValue(), 'Черновик перед удалением')
  await page.unroute(`**/api/tasks/${task.id}`)

  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  await panel.waitFor({ state: 'hidden' })
  await title(page, task.id).waitFor({ state: 'detached' })
  await focused(addTask(page, task.columnId))
  await page.reload()
  await exact(page, 'button', 'Собрать список рисков').waitFor()
  const board = await readApi(page, '/api/boards/1')
  assert.ok(!board.tasks.some(item => item.id === task.id || item.id === child.id))
})

test('участник удаляет архивную задачу и колонку с телефона', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await signIn(page)
  const initial = await readApi(page, '/api/boards/1')
  const target = initial.columns.find(item => item.title === 'Готово')
  const archived = initial.tasks.filter(item => item.columnId === target.id && item.archivedAt)

  await exact(page, 'button', 'Колонка: К работе').click()
  await exact(page, 'menuitemradio', 'Готово').click()
  await exact(page, 'button', `Архив задач (${archived.length})`).click()
  await exact(page, 'button', `Удалить «${archived[0].title}»`).click()
  const taskDialog = exact(page, 'dialog', `Удалить задачу «${archived[0].title}»?`)
  await exact(taskDialog, 'button', 'Удалить задачу').click()
  const remainingArchive = exact(page, 'button', `Архив задач (${archived.length - 1})`)
  await focused(remainingArchive)
  assert.equal((await page.request.get(`/api/tasks/${archived[0].id}`)).status(), 404)

  await exact(page, 'button', 'Действия колонки «Готово»').click()
  const option = exact(page, 'menuitem', 'Удалить колонку')
  assert.equal(await option.count(), 1)
  await option.click()
  const dialog = exact(page, 'dialog', 'Удалить колонку «Готово»?')
  await dialog.getByText('Все задачи этой колонки, включая подзадачи и архив, будут удалены без возможности восстановления.').waitFor()
  await exact(dialog, 'button', 'Отмена').click()
  const columnActions = exact(page, 'button', 'Действия колонки «Готово»')
  await focused(columnActions)
  await columnActions.click()
  await option.click()
  await exact(dialog, 'button', 'Удалить колонку').click()
  await column(page, target.id).waitFor({ state: 'detached' })
  await exact(page, 'button', 'Колонка: На проверке').waitFor()
  await focused(exact(page, 'button', 'Действия колонки «На проверке»'))
  await page.reload()
  await exact(page, 'button', 'Собрать список рисков').waitFor()
  const remaining = await readApi(page, '/api/boards/1')
  assert.deepEqual(remaining.columns.map(item => item.title), ['К работе', 'В работе', 'На проверке'])
  assert.ok(!remaining.tasks.some(item => item.columnId === target.id))
})
