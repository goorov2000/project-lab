let accountSession = null

export function beginAccountSession() {
  endAccountSession()
  accountSession = new AbortController()
  return accountSession.signal
}

export function endAccountSession() {
  accountSession?.abort()
  accountSession = null
}

export async function api(path, method = 'GET', body, options = {}) {
  const sessionRequired = path !== '/api/me' && path !== '/api/login'
  const session = sessionRequired ? accountSession : null
  if (sessionRequired && !session) throw new DOMException('Сессия завершена', 'AbortError')

  const signal = session && options.signal
    ? AbortSignal.any([session.signal, options.signal])
    : session?.signal ?? options.signal

  signal?.throwIfAborted()
  const response = await fetch(path, {
    method,
    signal,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(error => {
    if (error.name === 'AbortError') throw error
    throw new Error('Нет соединения. Повторите попытку.', { cause: error })
  })
  signal?.throwIfAborted()
  if (response.status === 204) return undefined

  const result = await response.json().catch(() => null)
  signal?.throwIfAborted()
  if (response.ok && result !== null) return result

  if (response.status === 401 && session && session === accountSession) {
    endAccountSession()
    window.dispatchEvent(new Event('dreamtask:session-ended'))
  }

  const error = new Error(result?.error || 'Сервер не ответил на запрос. Повторите попытку.')
  error.status = response.status
  error.field = result?.field
  throw error
}
