import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { accounts } from './accounts.js'
import { boards } from './boards.js'
import { servePage } from './static.js'
import { openDatabase } from './storage.js'
import { tasks } from './tasks.js'
import { teamRoutes } from './team-routes.js'
import { ApiError, idField, invalid } from './validation.js'

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i
const WRITES = new Set(['POST', 'PATCH', 'DELETE'])
const MAX_BODY_BYTES = 128 * 1024
const defaultDatabase = fileURLToPath(new URL('../data/dreamtask.sqlite', import.meta.url))
const defaultDist = fileURLToPath(new URL('../dist/', import.meta.url))

function json(response, status, data) {
  response.statusCode = status
  response.setHeader('Cache-Control', 'no-store')
  if (status === 204) {
    response.end()
    return
  }
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(data))
}

async function bodyOf(request) {
  const buffers = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) {
      request.resume()
      throw new ApiError(413, 'Запрос слишком большой')
    }
    buffers.push(chunk)
  }
  if (!length) return {}

  const mediaType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
  if (mediaType !== 'application/json') throw new ApiError(415, 'Ожидается JSON')
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(buffers, length).toString('utf8'))
  } catch {
    invalid('Не удалось прочитать JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    invalid('Тело запроса должно быть объектом JSON')
  }
  return parsed
}

function checkOrigin(request) {
  const { host, origin, 'sec-fetch-site': fetchSite } = request.headers
  if (fetchSite === 'cross-site' || (origin && origin !== 'http://' + host.toLowerCase()) ||
      (!origin && fetchSite === 'same-site')) {
    throw new ApiError(403, 'Запрос с другого сайта запрещён')
  }
}

export function createApp({ databasePath = defaultDatabase, staticDirectory = defaultDist } = {}) {
  const db = openDatabase(databasePath)
  const account = accounts(db)
  const task = tasks(db)
  const routes = teamRoutes(boards(db, task), task)

  async function handle(request, response) {
    const { method, headers } = request
    if (!LOCAL_HOST.test(headers.host ?? '')) {
      throw new ApiError(400, 'Откройте приложение по локальному адресу')
    }

    if (!request.url?.startsWith('/') || request.url.startsWith('//')) {
      throw new ApiError(400, 'Не удалось прочитать адрес запроса')
    }
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    if (!pathname.startsWith('/api/')) return servePage(staticDirectory, pathname, method, response)
    if (WRITES.has(method)) checkOrigin(request)

    if (method === 'POST' && pathname === '/api/login') {
      const session = account.login(await bodyOf(request), headers.cookie)
      response.setHeader('Set-Cookie', session.cookie)
      return json(response, 200, session.user)
    }

    if (method === 'POST' && pathname === '/api/logout') {
      response.setHeader('Set-Cookie', account.logout(headers.cookie))
      return json(response, 204)
    }

    const body = WRITES.has(method) ? await bodyOf(request) : {}
    const user = account.authenticate(headers.cookie)
    if (!user) throw new ApiError(401, 'Войдите в DreamTask')

    if (method === 'GET' && pathname === '/api/me') return json(response, 200, user)

    if (method === 'GET' && pathname === '/api/assignees') {
      return json(response, 200, account.listAssignees())
    }

    if (pathname === '/api/users' || pathname.startsWith('/api/users/')) {
      if (user.role !== 'admin') throw new ApiError(403, 'Доступно только администраторам')
      if (method === 'GET' && pathname === '/api/users') return json(response, 200, account.listUsers())
      if (method === 'POST' && pathname === '/api/users') return json(response, 201, account.createUser(body))

      const match = /^\/api\/users\/(\d+)$/.exec(pathname)
      if (method === 'PATCH' && match) {
        return json(response, 200, account.updateUser(idField(Number(match[1]), 'id'), body))
      }
    }

    for (const [verb, pattern, status, run] of routes) {
      if (verb !== method) continue
      const match = pattern.exec(pathname)
      if (!match) continue
      const id = match[1] === undefined ? undefined : idField(Number(match[1]), 'id')
      return json(response, status, run({ id, body, user, params: searchParams }))
    }

    throw new ApiError(404, 'Маршрут не найден')
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    handle(request, response).catch((error) => {
      if (response.headersSent) {
        response.destroy()
      } else if (error instanceof ApiError) {
        json(response, error.status, { error: error.message, field: error.field })
      } else {
        console.error('Ошибка DreamTask:', error)
        json(response, 500, { error: 'Не удалось обработать запрос' })
      }
    })
  })
  server.once('close', () => db.close())
  return server
}
