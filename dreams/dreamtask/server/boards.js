import { transaction } from './storage.js'
import { ApiError, colorField, invalid, stringField } from './validation.js'

const BOARD_FIELDS = 'id, title, position'
const COLUMN_FIELDS = 'id, board_id AS boardId, title, color, position'

function boardTitle(value) {
  return stringField(value, 'title', 'Укажите название доски до 300 символов')
}

function columnTitle(value) {
  return stringField(value, 'title', 'Укажите название колонки до 300 символов')
}

export function copyTitle(title) {
  const suffix = ' — копия'
  return title.slice(0, 300 - suffix.length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd() + suffix
}

export function findColumn(db, id) {
  const column = db.prepare('SELECT ' + COLUMN_FIELDS + ' FROM columns WHERE id = ?').get(id)
  if (!column) throw new ApiError(404, 'Колонка не найдена')
  return column
}

export function boards(db, taskStore) {
  const list = () => db.prepare('SELECT ' + BOARD_FIELDS + ' FROM boards ORDER BY position, id').all()
  const columns = (boardId) => db.prepare(
    'SELECT ' + COLUMN_FIELDS + ' FROM columns WHERE board_id = ? ORDER BY position, id'
  ).all(boardId)

  function find(id) {
    const board = db.prepare('SELECT ' + BOARD_FIELDS + ' FROM boards WHERE id = ?').get(id)
    if (!board) throw new ApiError(404, 'Доска не найдена')
    return board
  }

  function insertBoard(title) {
    const result = db.prepare(`
      INSERT INTO boards (title, position)
      VALUES (?, (SELECT COALESCE(MAX(position) + 1, 0) FROM boards))
    `).run(title)
    return find(result.lastInsertRowid)
  }

  return {
    list,

    get(id) {
      return { ...find(id), columns: columns(id), tasks: taskStore.listForBoard(id) }
    },

    create({ title }) {
      return insertBoard(boardTitle(title))
    },

    rename(id, { title }) {
      find(id)
      db.prepare('UPDATE boards SET title = ? WHERE id = ?').run(boardTitle(title), id)
      return find(id)
    },

    duplicate(id) {
      return transaction(db, () => {
        const original = find(id)
        const copy = insertBoard(copyTitle(original.title))
        const insertColumn = db.prepare('INSERT INTO columns (board_id, title, color, position) VALUES (?, ?, ?, ?)')
        for (const column of columns(id)) {
          const result = insertColumn.run(copy.id, column.title, column.color, column.position)
          taskStore.copyColumn(column.id, result.lastInsertRowid)
        }
        return copy
      })
    },

    remove(id) {
      transaction(db, () => {
        const board = find(id)
        db.prepare('DELETE FROM boards WHERE id = ?').run(id)
        db.prepare('UPDATE boards SET position = position - 1 WHERE position > ?').run(board.position)
      })
    },

    createColumn(boardId, { title }) {
      find(boardId)
      const result = db.prepare(`
        INSERT INTO columns (board_id, title, position)
        VALUES (?, ?, (SELECT COALESCE(MAX(position) + 1, 0) FROM columns WHERE board_id = ?))
      `).run(boardId, columnTitle(title), boardId)
      return findColumn(db, result.lastInsertRowid)
    },

    removeColumn(id) {
      transaction(db, () => {
        const column = findColumn(db, id)
        db.prepare('DELETE FROM columns WHERE id = ?').run(id)
        db.prepare('UPDATE columns SET position = position - 1 WHERE board_id = ? AND position > ?')
          .run(column.boardId, column.position)
      })
    },

    updateColumn(id, body) {
      return transaction(db, () => {
        const column = findColumn(db, id)
        const title = Object.hasOwn(body, 'title') ? columnTitle(body.title) : column.title
        const color = Object.hasOwn(body, 'color') ? colorField(body.color) : column.color
        if (Object.hasOwn(body, 'position')) {
          const ordered = columns(column.boardId).map((current) => current.id)
          const position = body.position
          if (!Number.isSafeInteger(position) || position < 0 || position >= ordered.length) {
            invalid('Укажите позицию в пределах доски', 'position')
          }
          ordered.splice(ordered.indexOf(id), 1)
          ordered.splice(position, 0, id)
          const update = db.prepare('UPDATE columns SET position = ? WHERE id = ? AND position <> ?')
          ordered.forEach((columnId, index) => update.run(index, columnId, index))
        }
        db.prepare('UPDATE columns SET title = ?, color = ? WHERE id = ?').run(title, color, id)
        return findColumn(db, id)
      })
    }
  }
}
