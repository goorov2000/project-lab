import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ApiError } from './validation.js'

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp'
}

export async function servePage(directory, path, method, response) {
  const notFound = () => new ApiError(404, 'Страница не найдена')
  if (method !== 'GET' && method !== 'HEAD') throw notFound()

  const shell = path === '/' || path === '/users' || path === '/users/'
  const asset = /^\/assets\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(path)
  if (!shell && !asset && !/^\/favicon\.(ico|svg|png)$/u.test(path)) throw notFound()
  const file = join(directory, shell ? 'index.html' : path.slice(1))
  let metadata
  try {
    metadata = await stat(file)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw notFound()
    throw error
  }
  if (!metadata.isFile()) throw notFound()

  response.setHeader('Content-Type', contentTypes[extname(file)] ?? 'application/octet-stream')
  response.setHeader('Content-Length', metadata.size)
  response.setHeader('Cache-Control', asset ? 'public, max-age=31536000, immutable' : 'no-cache')
  if (method === 'HEAD') {
    response.end()
    return
  }
  await pipeline(createReadStream(file), response)
}
