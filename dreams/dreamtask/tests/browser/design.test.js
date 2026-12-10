import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capture, card, column, exact, focused, near, openFixture, press, signIn, taskNamed } from './fixture.js'

const controlColumns = [
  ['К работе', '3', ['Собрать список рисков', 'Написать инструкцию', 'Уточнить сроки']],
  ['В работе', '3', ['Подготовить макеты', 'Настроить уведомления', 'Обновить тексты']],
  ['На проверке', '2', ['Проверить форму входа', 'Проверить права доступа']],
  ['Готово', '2', ['Утвердить сценарий', 'Описать роли']],
]

async function withinViewport(locator) {
  await locator.waitFor()
  const box = await locator.boundingBox()
  const { width, height } = locator.page().viewportSize()
  assert.ok(box.x >= -1 && box.x + box.width <= width + 1, JSON.stringify(box))
  assert.ok(box.y >= -1 && box.y + box.height <= height + 1, JSON.stringify(box))
}

async function expectStyle(locator, property, value) {
  await locator.page().waitForFunction(
    ({ element, property, value }) => getComputedStyle(element)[property] === value,
    { element: await locator.elementHandle(), property, value },
  )
}

function contrast(first, second) {
  const luminance = color => {
    const channels = color.match(/\d+/g).slice(0, 3).map(value => {
      const component = Number(value) / 255
      return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4
    })
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  }
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (values[0] + 0.05) / (values[1] + 0.05)
}

test('макет A совпадает по геометрии, данным и порядку элементов при DPR 1', { timeout: 20_000 }, async t => {
  const { page } = await openFixture(t)
  await capture(page, '01-login-light')
  await signIn(page, 'admin')

  assert.equal(await page.evaluate(() => devicePixelRatio), 1)
  near((await page.getByRole('banner').boundingBox()).height, 64, 'Шапка')
  near((await exact(page, 'heading', 'Запуск').boundingBox()).y, 84, 'Заголовок')
  assert.deepEqual(await page.getByRole('tab').allTextContents(), ['Запуск', 'Улучшения', 'Поддержка'])
  assert.equal(await exact(page, 'tab', 'Запуск').getAttribute('aria-selected'), 'true')
  assert.equal(await page.locator('.task-panel').count(), 0)
  assert.equal(await page.getByRole('contentinfo').count(), 0)

  for (const [index, [name, count, tasks]] of controlColumns.entries()) {
    const lane = exact(page, 'region', name)
    const laneBox = await lane.boundingBox()
    near(laneBox.x, 24 + index * 324, `Колонка ${name}`)
    near(laneBox.width, 308, `Ширина ${name}`)
    near((await lane.locator('.column-heading').boundingBox()).y, 172, `Шапка ${name}`)
    assert.equal(await lane.locator('.column-count').textContent(), count)
    assert.deepEqual(await lane.locator('.task-row-root [data-task-title]').allTextContents(), tasks)
    await exact(lane, 'button', 'Добавить задачу').waitFor()
    const first = lane.locator('.task-card').first()
    near((await first.boundingBox()).y, 228, `Первая карточка в ${name}`)
    near((await first.boundingBox()).x, laneBox.x, `Выравнивание в ${name}`)
    const dateBox = await first.locator('.task-row-root [data-task-due]').boundingBox()
    const avatarBox = await first.locator('.task-row-root [data-task-assignees]').boundingBox()
    assert.ok(dateBox.x + dateBox.width < avatarBox.x)
  }

  const first = page.locator('.task-card').first()
  near((await first.boundingBox()).height, 92, 'Простая карточка')
  const actions = await first.locator('[data-task-menu]').boundingBox()
  assert.ok(actions.width >= 24 && actions.height >= 24)
  const create = await exact(page, 'button', 'Создать колонку').boundingBox()
  near(create.x, 1320, 'Кнопка создания колонки')
  near(create.width, 192, 'Ширина кнопки создания колонки')
  const branch = card(page, (await taskNamed(page, 'Подготовить макеты')).id)
  assert.equal(await branch.getByRole('button', { name: /Свернуть подзадачи/ }).getAttribute('aria-expanded'), 'true')
  assert.deepEqual(await branch.locator('.task-row-nested [data-task-title]').allTextContents(), ['Собрать референсы', 'Сверить отступы'])
  assert.equal(await exact(page, 'region', 'Готово').getByRole('checkbox', { checked: true }).count(), 2)
  assert.equal(await exact(page, 'button', 'Архив задач (2)').getAttribute('aria-expanded'), 'false')

  await page.mouse.move(1500, 1010)
  await capture(page, '02-board-reference-a')
  await exact(page, 'button', 'Подготовить макеты').click()
  const panel = page.locator('.task-panel')
  await panel.getByText('Подготовить три макета доски.', { exact: true }).waitFor()
  await panel.getByText('Проверим на небольшом экране.', { exact: true }).waitFor()
  await capture(page, '03-panel-desktop')
})

test('темы и состояния применяют контрольные цвета и сохраняют контраст', { timeout: 25_000 }, async t => {
  const { page } = await openFixture(t)
  const login = exact(page, 'heading', 'Вход в DreamTask')
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expectStyle(login, 'color', 'rgb(243, 240, 247)')
  await capture(page, '04-login-dark')
  await page.getByLabel('Почта', { exact: true }).fill('admin@dreamtask.test')
  await page.getByLabel('Пароль', { exact: true }).fill('ОшибочныйПароль')
  await press(page, 'button', 'Войти')
  await page.getByText('Почта или пароль не подошли', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Почта', { exact: true }).inputValue(), 'admin@dreamtask.test')
  assert.equal(await page.getByLabel('Почта', { exact: true }).getAttribute('aria-invalid'), 'true')
  await signIn(page, 'admin')

  const firstCard = page.locator('.task-card').first()
  const firstButton = exact(page, 'button', 'Собрать список рисков')
  await page.mouse.move(1500, 1010)
  await expectStyle(firstCard, 'backgroundColor', 'rgb(33, 31, 39)')
  await firstCard.hover({ position: { x: 100, y: 80 } })
  await expectStyle(firstCard, 'backgroundColor', 'rgb(49, 45, 57)')
  await page.mouse.down()
  await expectStyle(firstCard, 'backgroundColor', 'rgb(59, 52, 72)')
  await page.keyboard.press('Escape')
  await page.mouse.move(1500, 1010)
  await page.mouse.up()

  const completed = exact(page, 'button', 'Утвердить сценарий')
  await expectStyle(completed, 'color', 'rgb(183, 175, 195)')
  await expectStyle(completed, 'textDecorationLine', 'line-through')
  await expectStyle(exact(page, 'region', 'Готово').locator('.task-check-box').first(), 'backgroundColor', 'rgb(128, 211, 156)')
  await capture(page, '05-board-dark')

  for (const theme of ['dark', 'light']) {
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    const colors = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.hidden = true
      document.body.append(probe)
      const colors = Object.fromEntries([
        'text', 'text-muted', 'surface-board', 'surface-complete', 'surface-card',
        'surface-overlay', 'text-on-accent', 'accent', 'focus', 'line-control',
      ].map(name => {
        probe.style.color = `var(--${name})`
        return [name, getComputedStyle(probe).color]
      }))
      probe.remove()
      return colors
    })
    for (const [foreground, background, minimum] of [
      ['text', 'surface-board', 4.5],
      ['text-muted', 'surface-complete', 4.5],
      ['text-on-accent', 'accent', 4.5],
      ['line-control', 'surface-card', 3],
      ['focus', 'surface-overlay', 3],
    ]) {
      const ratio = contrast(colors[foreground], colors[background])
      assert.ok(ratio >= minimum, `${theme}: ${foreground} / ${background} = ${ratio.toFixed(2)}`)
    }

    await firstButton.press('Enter')
    const panel = page.locator('.task-panel')
    await focused(panel.locator('[data-task-panel-heading]'))
    await expectStyle(panel, 'animationName', 'none')
    await expectStyle(panel, 'backgroundColor', theme === 'dark' ? 'rgb(33, 31, 39)' : 'rgb(255, 255, 255)')
    await expectStyle(firstCard, 'backgroundColor', theme === 'dark' ? 'rgb(48, 38, 64)' : 'rgb(242, 235, 255)')
    await capture(page, `06-panel-${theme}`)
    await press(panel, 'button', 'Закрыть задачу')
    await focused(firstButton)
    await expectStyle(firstButton, 'outlineWidth', '2px')

    if (theme === 'dark') {
      await press(page, 'button', 'Меню профиля')
      await press(page, 'menuitem', 'Пользователи')
      const table = page.getByRole('table')
      await expectStyle(table.getByRole('columnheader').first(), 'backgroundColor', 'rgb(32, 30, 38)')
      await capture(page, '07-users-dark')
      await press(page, 'button', 'Меню профиля')
      await press(page, 'menuitemradio', 'Светлая')
      await page.reload()
      await expectStyle(table.getByRole('columnheader').first(), 'backgroundColor', 'rgb(245, 245, 246)')
      await capture(page, '08-users-light')
      await press(page, 'link', 'К доске')
      await firstButton.waitFor()
    }
  }

  await press(page, 'button', 'Меню профиля')
  await press(page, 'menuitemradio', 'Как в системе')
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
})

test('панель, переключатель и размеры целей адаптируются ко всем контрольным viewport', { timeout: 25_000 }, async t => {
  const { page } = await openFixture(t, { hasTouch: true, reducedMotion: 'reduce' })
  await signIn(page)
  const task = exact(page, 'button', 'Подготовить макеты')
  const panel = page.locator('.task-panel')
  for (const [width, height] of [[1440, 900], [1024, 768], [820, 1180], [768, 1024], [390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width, height })
    const geometry = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      lanes: [...document.querySelectorAll('[data-column-id]')].filter(lane => lane.getClientRects().length).length,
    }))
    assert.deepEqual(geometry, { width, lanes: width < 768 ? 1 : 4 }, `${width} × ${height}`)
    if (width < 768) {
      const picker = exact(page, 'button', 'Колонка: К работе')
      const size = await picker.boundingBox()
      assert.ok(size.height >= 44 && size.width >= 44)
      await picker.tap()
      await exact(page, 'menuitemradio', 'В работе').tap()
      await exact(page, 'button', 'Колонка: В работе').waitFor()
      await withinViewport(column(page, 2).locator('.column-heading'))
      const taskMenu = await column(page, 2).locator('.task-row-root [data-task-menu]').first().boundingBox()
      assert.ok(taskMenu.width >= 44 && taskMenu.height >= 44)
      await capture(page, `09-board-${width}`)
    }

    await task.click()
    await withinViewport(panel)
    const box = await panel.boundingBox()
    const modal = width < 1024
    assert.equal(await panel.evaluate(node => node.matches('dialog:modal')), modal)
    near(box.width, width < 768 ? width : modal ? 440 : Math.min(420, Math.max(320, width / 4)), `Ширина панели при ${width}`)
    near(box.height, modal ? height : height - 64, `Высота панели при ${width}`)
    near(box.x + box.width, width, 'Правый край панели')
    if (modal) {
      assert.equal(await panel.evaluate(node => getComputedStyle(node, '::backdrop').backgroundColor), 'rgba(29, 27, 37, 0.32)')
    }

    await capture(page, `09-panel-${width}x${height}`)
    if (width === 390) {
      await page.setViewportSize({ width, height: 420 })
      const comment = exact(panel, 'textbox', 'Комментарий')
      await comment.fill('Комментарий при уменьшенной высоте')
      const send = exact(panel, 'button', 'Отправить комментарий')
      await send.scrollIntoViewIfNeeded()
      await withinViewport(send)
      const sendBox = await send.boundingBox()
      assert.ok(sendBox.width >= 44 && sendBox.height >= 44)
      await send.tap()
      await panel.getByText('Комментарий при уменьшенной высоте', { exact: true }).waitFor()
      await page.setViewportSize({ width, height })
    }

    await exact(panel, 'button', width < 768 ? 'К доске' : 'Закрыть задачу').click()
    await panel.waitFor({ state: 'hidden' })
    await focused(task)
    if (width < 768) {
      await exact(page, 'button', 'Колонка: В работе').tap()
      await exact(page, 'menuitemradio', 'К работе').tap()
    }
  }
})

test('меню и выбор свойств помещаются на узком экране, следуют за якорем и сохраняют выбор по подтверждению', { timeout: 25_000 }, async t => {
  const { page } = await openFixture(t, { reducedMotion: 'reduce' })
  await signIn(page)
  const task = await taskNamed(page, 'Описать роли')
  const taskCard = card(page, task.id)
  const due = taskCard.locator('[data-task-due]')
  const people = taskCard.locator('[data-task-assignees]')
  const calendar = exact(page, 'dialog', 'Календарь срока')
  const picker = exact(page, 'dialog', 'Выбор исполнителей')
  const first = exact(page, 'button', 'Собрать список рисков')
  await page.setViewportSize({ width: 1024, height: 768 })
  await first.click()
  const menuButton = taskCard.locator('[data-task-menu]')
  await menuButton.click()
  const menu = page.getByRole('menu')
  await withinViewport(menu)
  const before = (await menu.boundingBox()).x
  const lanes = page.locator('[data-board-lanes]')
  await lanes.evaluate(lane => { lane.scrollLeft -= 28 })
  await page.waitForFunction(({ menu, before }) => menu.getBoundingClientRect().x > before + 15, {
    menu: await menu.elementHandle(), before,
  })
  await lanes.evaluate(lane => { lane.scrollLeft = 0 })
  await menu.waitFor({ state: 'hidden' })
  await press(page.locator('.task-panel'), 'button', 'Закрыть задачу')

  for (const [width, height] of [[1536, 1024], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height })
    if (width === 390) {
      await exact(page, 'button', 'Колонка: К работе').click()
      await exact(page, 'menuitemradio', 'Готово').click()
    }
    await menuButton.click()
    await withinViewport(menu)
    await capture(page, `10-menu-${width}`)
    await page.keyboard.press('Escape')
    await focused(menuButton)

    await due.click()
    await withinViewport(calendar)
    assert.equal(await calendar.evaluate(node => node.matches('dialog:modal')), width < 768)
    if (width < 768) {
      const day = await calendar.locator('[data-calendar-date="2026-12-09"]').boundingBox()
      assert.ok(day.width >= 44 && day.height >= 44)
    }
    await capture(page, `10-calendar-${width}`)
    await page.keyboard.press('Escape')
    await calendar.waitFor({ state: 'hidden' })
    await focused(due)

    await people.click()
    await withinViewport(picker)
    const anna = picker.getByRole('checkbox', { name: 'Анна Котова' })
    const irina = picker.getByRole('checkbox', { name: 'Ирина Лебедева' })
    const saved = width === 320
    assert.equal(await anna.isChecked(), saved)
    assert.equal(await irina.isChecked(), true)
    if (!saved) await anna.check()
    await capture(page, `11-assignees-${width}`)
    if (width === 390) {
      await press(picker, 'button', 'Готово')
      await picker.waitFor({ state: 'hidden' })
      assert.deepEqual((await taskNamed(page, 'Описать роли')).assigneeIds, [3, 1])
    } else {
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'hidden' })
      if (width === 1536) assert.deepEqual((await taskNamed(page, 'Описать роли')).assigneeIds, [3])
    }
  }
})
