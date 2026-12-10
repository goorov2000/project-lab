import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startApp } from './client.js'

test('сервер раздаёт одну SPA для корня и /users, а сборку отдельно от API', async (t) => {
  const staticDirectory = await mkdtemp(join(tmpdir(), 'dreamtask-static-'))
  t.after(() => rm(staticDirectory, { recursive: true, force: true }))
  await mkdir(join(staticDirectory, 'assets'))
  await writeFile(join(staticDirectory, 'index.html'), '<html><title>DreamTask</title></html>')
  await writeFile(join(staticDirectory, 'assets', 'main-123.js'), 'export {}')
  const app = await startApp(t, { staticDirectory })

  for (const path of ['/', '/users']) {
    const response = await fetch(app.location + path)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /text\/html/u)
    assert.match(await response.text(), /DreamTask/u)
  }
  const asset = await fetch(app.location + '/assets/main-123.js', { method: 'HEAD' })
  assert.equal(asset.status, 200)
  assert.match(asset.headers.get('content-type'), /javascript/u)
  assert.equal(await asset.text(), '')
  assert.equal((await fetch(app.location + '/assets/missing.js')).status, 404)
  assert.equal((await app.request('/api/me')).status, 401)
})
