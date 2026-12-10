import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createApp } from '../../server/http.js'

export const demoAccounts = {
  admin: { email: 'admin@dreamtask.test', password: 'DemoAdmin2026!' },
  member: { email: 'member@dreamtask.test', password: 'DemoMember2026!' },
}

export async function openFixture(t, options = {}) {
  const app = createApp({ databasePath: ':memory:' })
  const errors = []
  let browser
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      if (app.listening) await new Promise(resolve => app.close(resolve))
    }
    assert.deepEqual(errors, [], 'Ошибки выполнения в браузере')
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')

  browser = await chromium.launch()
  const url = `http://127.0.0.1:${app.address().port}`
  const page = await browser.newPage({
    baseURL: url,
    viewport: { width: 1536, height: 1024 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    ...options,
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => errors.push(error.message))

  await page.clock.setFixedTime(new Date('2026-12-07T10:00:00+03:00'))
  await page.goto(url)
  await page.getByRole('heading', { name: 'Вход в DreamTask' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  return { page, url }
}

export const exact = (page, role, name) => page.getByRole(role, { name, exact: true })
export const press = (page, role, name, key = 'Enter') => exact(page, role, name).press(key)
export const title = (page, id) => page.locator(`[data-task-title="${id}"][data-task-surface="board"]`)
export const card = (page, id) => page.locator(`[data-task-entry][data-task-id="${id}"]`)
export const column = (page, id) => page.locator(`[data-column-id="${id}"]`)
export const addTask = (page, columnId) => page.locator(`[data-add-task="${columnId}"]`)

export async function signIn(page, role = 'member') {
  await page.getByLabel('Почта', { exact: true }).fill(demoAccounts[role].email)
  await page.getByLabel('Пароль', { exact: true }).fill(demoAccounts[role].password)
  await page.getByLabel('Пароль', { exact: true }).press('Enter')
  await exact(page, 'button', 'Собрать список рисков').waitFor()
  await page.evaluate(() => document.fonts.ready)
}

export async function readApi(page, path) {
  const response = await page.request.get(path)
  assert.equal(response.status(), 200, path)
  return response.json()
}

export async function taskNamed(page, name) {
  const board = await readApi(page, '/api/boards/1')
  const task = board.tasks.find(task => task.title === name)
  assert.ok(task, name)
  return task
}

export async function taskAction(page, id, action) {
  await card(page, id).locator(`[data-task-menu="${id}"]`).press('Enter')
  await press(page, 'menuitem', action)
}

export async function focused(locator) {
  await locator.page().waitForFunction(element => document.activeElement === element, await locator.elementHandle())
}

export async function capture(page, name) {
  if (!process.env.DREAMTASK_SCREENSHOTS) return
  const directory = resolve(process.env.DREAMTASK_SCREENSHOTS)
  await mkdir(directory, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: resolve(directory, `${name}.png`), animations: 'disabled' })
}

export function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= 2, `${label}: ${actual} px, ожидалось ${expected} ±2 px`)
}
