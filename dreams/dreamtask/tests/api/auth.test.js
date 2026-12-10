import assert from 'node:assert/strict'
import { test } from 'node:test'
import { admin, member, startApp } from './client.js'

test('вход, выход и доступ администратора проверяются сервером', async (t) => {
  const app = await startApp(t)
  assert.equal((await app.request('/api/me')).status, 401)
  assert.equal((await app.request('/api/boards')).status, 401)
  assert.equal((await app.request('/api/login', {
    method: 'POST', body: { ...member, password: 'wrong-password' }
  })).status, 401)

  const memberSession = await app.login(member)
  assert.equal(memberSession.user.role, 'member')
  assert.match(memberSession.setCookie, /HttpOnly/i)
  assert.match(memberSession.setCookie, /SameSite=Strict/i)
  assert.equal((await memberSession.request('/api/users')).status, 403)
  const people = await memberSession.request('/api/assignees')
  assert.equal(people.data.find((person) => person.id === memberSession.user.id).email, member.email)
  assert.ok(people.data.every((person) => !('passwordHash' in person)))

  const adminSession = await app.login(admin)
  const created = await adminSession.request('/api/users', {
    method: 'POST',
    body: { name: 'Тест задачи', email: 'new@dreamtask.test', password: 'DemoNew2026!', role: 'member' }
  })
  assert.equal(created.status, 201)
  assert.equal(created.data.name, 'Тест задачи')

  const duplicate = await adminSession.request('/api/users', {
    method: 'POST',
    body: { name: 'Ещё пользователь', email: 'NEW@dreamtask.test', password: 'DemoNew2026!', role: 'member' }
  })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.data.field, 'email')

  const locked = await adminSession.request('/api/users/' + adminSession.user.id, {
    method: 'PATCH', body: { role: 'member' }
  })
  assert.equal(locked.status, 409)

  const forbiddenOrigin = await adminSession.request('/api/users/' + created.data.id, {
    method: 'PATCH', headers: { Origin: 'https://other.invalid' }, body: { role: 'admin' }
  })
  assert.equal(forbiddenOrigin.status, 403)

  const newSession = await app.login({ email: 'new@dreamtask.test', password: 'DemoNew2026!' })
  assert.equal((await newSession.request('/api/users')).status, 403)
  const updated = await adminSession.request('/api/users/' + created.data.id, {
    method: 'PATCH', body: { role: 'admin', name: 'Тест администрирования' }
  })
  assert.equal(updated.status, 200)
  assert.equal(updated.data.role, 'admin')
  assert.equal((await newSession.request('/api/users')).status, 200)

  assert.equal((await adminSession.request('/api/logout', { method: 'POST' })).status, 204)
  assert.equal((await adminSession.request('/api/me')).status, 401)
})
