import { hashPassword, hashToken, matchesPassword, newToken } from './credentials.js'
import { transaction } from './storage.js'
import { ApiError, invalid, stringField } from './validation.js'

const SESSION_AGE = 7 * 24 * 60 * 60
const SESSION_COOKIE = 'dreamtask_session'
const AVATAR_COLORS = ['violet', 'blue', 'green', 'neutral']
const PUBLIC_COLUMNS = 'id, name, email, role, color'

function emailField(value) {
  const message = 'Укажите действительный адрес почты'
  const email = stringField(value, 'email', message, { max: 254 }).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) invalid(message, 'email')
  return email
}

function nameField(value) {
  return stringField(value, 'name', 'Укажите имя до 120 символов', { max: 120 })
}

function roleField(value) {
  if (value !== 'admin' && value !== 'member') invalid('Выберите роль пользователя', 'role')
  return value
}

function passwordField(value) {
  return stringField(value, 'password', 'Пароль должен содержать от 8 до 256 символов', {
    min: 8, max: 256, trim: false
  })
}

function readToken(cookie) {
  if (!cookie) return null
  const prefix = SESSION_COOKIE + '='
  const value = cookie.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length)
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
}

function sessionCookie(token, age) {
  return SESSION_COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age
}

export function accounts(db) {
  const find = (id) => {
    const user = db.prepare('SELECT ' + PUBLIC_COLUMNS + ' FROM users WHERE id = ?').get(id)
    if (!user) throw new ApiError(404, 'Пользователь не найден')
    return user
  }

  function assertUniqueEmail(email, except = 0) {
    if (db.prepare('SELECT id FROM users WHERE email = ? AND id <> ?').get(email, except)) {
      throw new ApiError(409, 'Пользователь с этой почтой уже есть', 'email')
    }
  }

  return {
    authenticate(cookie) {
      const token = readToken(cookie)
      if (!token) return null
      return db.prepare(`
        SELECT users.id, users.name, users.email, users.role, users.color
        FROM sessions JOIN users ON sessions.user_id = users.id
        WHERE sessions.token_hash = ? AND sessions.expires_at > ?
      `).get(hashToken(token), Date.now()) ?? null
    },

    login({ email, password }, cookie) {
      const message = 'Почта или пароль не подошли'
      if (typeof email !== 'string' || email.length > 254 ||
          typeof password !== 'string' || !password.length || password.length > 256) {
        throw new ApiError(401, message)
      }

      const row = db.prepare('SELECT id, password_hash FROM users WHERE email = ?')
        .get(email.trim().toLowerCase())
      const matches = matchesPassword(password, row?.password_hash)
      if (!row || !matches) throw new ApiError(401, message)

      const oldToken = readToken(cookie)
      const token = newToken()
      const now = Date.now()
      transaction(db, () => {
        if (oldToken) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(oldToken))
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?)')
          .run(hashToken(token), row.id, now + SESSION_AGE * 1000)
      })
      return { user: find(row.id), cookie: sessionCookie(token, SESSION_AGE) }
    },

    logout(cookie) {
      const token = readToken(cookie)
      if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
      return sessionCookie('', 0)
    },

    listUsers() {
      return db.prepare('SELECT ' + PUBLIC_COLUMNS + ' FROM users ORDER BY id').all()
    },

    listAssignees() {
      return db.prepare('SELECT id, name, email, color FROM users ORDER BY id').all()
    },

    createUser(body) {
      const name = nameField(body.name)
      const email = emailField(body.email)
      const role = roleField(body.role)
      const password = passwordField(body.password)

      return transaction(db, () => {
        assertUniqueEmail(email)
        const count = db.prepare('SELECT COUNT(*) AS count FROM users').get().count
        const result = db.prepare('INSERT INTO users (name, email, password_hash, role, color) VALUES (?, ?, ?, ?, ?)')
          .run(name, email, hashPassword(password), role, AVATAR_COLORS[count % AVATAR_COLORS.length])
        return find(result.lastInsertRowid)
      })
    },

    updateUser(id, body) {
      return transaction(db, () => {
        const previous = find(id)
        const name = Object.hasOwn(body, 'name') ? nameField(body.name) : previous.name
        const email = Object.hasOwn(body, 'email') ? emailField(body.email) : previous.email
        const role = Object.hasOwn(body, 'role') ? roleField(body.role) : previous.role
        if (previous.role === 'admin' && role === 'member' &&
            !db.prepare("SELECT id FROM users WHERE role = 'admin' AND id <> ? LIMIT 1").get(id)) {
          throw new ApiError(409, 'В команде должен остаться хотя бы один администратор', 'role')
        }
        assertUniqueEmail(email, id)
        db.prepare('UPDATE users SET name = ?, email = ?, role = ? WHERE id = ?').run(name, email, role, id)
        return find(id)
      })
    }
  }
}
