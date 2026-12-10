import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp } from '../../server/http.js'

export const admin = { email: 'admin@dreamtask.test', password: 'DemoAdmin2026!' }
export const member = { email: 'member@dreamtask.test', password: 'DemoMember2026!' }

export async function startApp(t, options = {}) {
  const server = createApp({ databasePath: ':memory:', ...options })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const stop = () => server.listening ? new Promise((resolve) => server.close(resolve)) : Promise.resolve()
  t.after(stop)

  async function request(path, { method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const data = await response.text()
    return { status: response.status, headers: response.headers, data: data ? JSON.parse(data) : null }
  }

  return {
    location: base, request, stop,
    async login(credentials) {
      const result = await request('/api/login', { method: 'POST', body: credentials })
      assert.equal(result.status, 200)
      const setCookie = result.headers.get('set-cookie')
      const cookie = setCookie.split(';')[0]
      return {
        user: result.data, setCookie, cookie,
        request: (path, options = {}) => request(path, {
          ...options, headers: { ...options.headers, Cookie: cookie }
        })
      }
    }
  }
}
