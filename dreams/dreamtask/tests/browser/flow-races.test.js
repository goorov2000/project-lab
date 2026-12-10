import assert from 'node:assert/strict'
import { test } from 'node:test'
import { card, column, exact, focused, openFixture, press, readApi, signIn, taskNamed, title } from './fixture.js'

test('перенос внутри колонки сохраняет подсвеченного родителя после сдвига карточек', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const source = await taskNamed(page, 'Собрать список рисков')
  const target = await taskNamed(page, 'Написать инструкцию')
  const sourceBox = await card(page, source.id).locator('.task-meta').boundingBox()
  const targetRow = card(page, target.id).locator(`[data-task-drop="${target.id}"]`)
  const targetBox = await targetRow.boundingBox()
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2)
  await targetRow.and(page.locator('[data-drop-inside="true"]')).waitFor()
  assert.equal(await card(column(page, source.columnId), source.id).isVisible(), false)

  const moved = page.waitForResponse(response => response.url().endsWith(`/tasks/${source.id}/move`))
  await page.mouse.up()
  assert.equal((await (await moved).json()).parentId, target.id)
  assert.equal((await taskNamed(page, source.title)).parentId, target.id)
})

test('завершение архивации сохраняет открытую другую задачу и её черновик', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t)
  await signIn(page)
  const archived = await taskNamed(page, 'Собрать список рисков')
  const shown = await taskNamed(page, 'Написать инструкцию')
  const panel = page.locator('.task-panel')
  const comment = exact(panel, 'textbox', 'Комментарий')
  const archiveStarted = Promise.withResolvers()
  const releaseArchive = Promise.withResolvers()
  await page.route(`**/api/tasks/${archived.id}/archive`, async route => {
    archiveStarted.resolve()
    await releaseArchive.promise
    await route.continue()
  })

  await title(page, archived.id).click()
  try {
    await press(panel, 'button', 'Действия задачи')
    await press(page, 'menuitem', 'Архивировать')
    await archiveStarted.promise
    await title(page, shown.id).click()
    await comment.fill('Черновик другой задачи')
  } finally {
    releaseArchive.resolve()
  }
  await page.getByText('Задача в архиве', { exact: true }).waitFor()
  await card(page, archived.id).waitFor({ state: 'hidden' })
  assert.equal(await panel.locator('[data-task-panel-heading]').textContent({ timeout: 1000 }), shown.title)
  assert.equal(await comment.inputValue(), 'Черновик другой задачи')
  await focused(comment)
})

test('повтор обновления прежней доски не прерывает загрузку активной вкладки', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t)
  await signIn(page)
  await page.route('**/api/boards/1', route => route.fulfill({
    status: 500, json: { error: 'Ошибка обновления' },
  }), { times: 1 })
  await press(page, 'checkbox', 'Выполнено: Собрать список рисков', 'Space')
  await page.getByText('Изменения сохранены. Не удалось обновить доску.', { exact: true }).waitFor()

  const loadingStarted = Promise.withResolvers()
  const releaseLoading = Promise.withResolvers()
  await page.route('**/api/boards/2', async route => {
    loadingStarted.resolve()
    await releaseLoading.promise
    await route.continue()
  })

  try {
    await exact(page, 'tab', 'Улучшения').click()
    await loadingStarted.promise
    const retry = exact(page, 'button', 'Повторить')
    await retry.click()
    await retry.waitFor({ state: 'hidden' })
  } finally {
    releaseLoading.resolve()
  }
  await exact(exact(page, 'tabpanel', 'Улучшения'), 'button', 'Создать колонку').waitFor({ timeout: 2000 })
})

test('отмена перехода назад сохраняет черновик и обе записи истории', { timeout: 15_000 }, async t => {
  const { page, url } = await openFixture(t)
  await signIn(page, 'admin')
  const task = await taskNamed(page, 'Собрать список рисков')
  const users = exact(page, 'heading', 'Пользователи')
  await press(page, 'button', 'Меню профиля')
  await press(page, 'menuitem', 'Пользователи')
  await users.waitFor()
  await press(page, 'link', 'К доске')
  await title(page, task.id).click()

  const comment = exact(page.locator('.task-panel'), 'textbox', 'Комментарий')
  await comment.fill('Черновик перед переходом')
  const discard = exact(page, 'dialog', 'Закрыть без сохранения?')
  await page.evaluate(() => history.back())
  await press(discard, 'button', 'Продолжить редактирование')
  await discard.waitFor({ state: 'hidden' })
  await page.waitForURL(`${url}/`)
  assert.equal(await comment.inputValue(), 'Черновик перед переходом')

  await page.evaluate(() => history.back())
  await discard.waitFor({ timeout: 2000 })
  await press(discard, 'button', 'Не сохранять')
  await users.waitFor()
  assert.equal(page.url(), `${url}/users`)

  await page.evaluate(() => history.forward())
  await title(page, task.id).waitFor()
  assert.equal(page.url(), `${url}/`)
})

test('пересекающиеся чтение и отправка показывают один комментарий', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t)
  await signIn(page)
  const task = await taskNamed(page, 'Собрать список рисков')
  const endpoint = `/api/tasks/${task.id}/comments`
  const stored = Promise.withResolvers()
  const releaseRead = Promise.withResolvers()
  const releaseSend = Promise.withResolvers()
  await page.route(`**${endpoint}`, async route => {
    if (route.request().method() === 'GET') {
      await releaseRead.promise
      await route.continue()
      return
    }
    const response = await route.fetch()
    stored.resolve()
    await releaseSend.promise
    await route.fulfill({ response })
  })

  const panel = page.locator('.task-panel')
  const composer = exact(panel, 'textbox', 'Комментарий')
  const body = 'Комментарий из двух ответов'
  const text = panel.getByText(body, { exact: true })
  try {
    await title(page, task.id).click()
    await composer.fill(body)
    await composer.press('Control+Enter')
    await stored.promise
    releaseRead.resolve()
    await text.waitFor()
  } finally {
    releaseRead.resolve()
    releaseSend.resolve()
  }
  await composer.and(page.locator(':not([readonly])')).waitFor()
  assert.equal(await composer.inputValue(), '')
  assert.equal(await text.count(), 1)
  assert.equal((await readApi(page, endpoint)).filter(comment => comment.body === body).length, 1)
})

test('после отмены смены задачи закрытие панели возвращает фокус на исходную карточку', { timeout: 15_000 }, async t => {
  const { page } = await openFixture(t)
  await signIn(page)
  const opened = await taskNamed(page, 'Собрать список рисков')
  const cancelled = await taskNamed(page, 'Написать инструкцию')
  const panel = page.locator('.task-panel')
  await title(page, opened.id).click()
  await exact(panel, 'textbox', 'Комментарий').fill('Черновик открытой задачи')
  await title(page, cancelled.id).click()
  const discard = exact(page, 'dialog', 'Закрыть без сохранения?')
  await press(discard, 'button', 'Продолжить редактирование')
  await discard.waitFor({ state: 'hidden' })

  await press(panel, 'button', 'Закрыть задачу')
  await press(discard, 'button', 'Не сохранять')
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.dataset.taskSurface === 'board')
  assert.equal(await page.locator(':focus').getAttribute('data-task-title'), String(opened.id))
})
