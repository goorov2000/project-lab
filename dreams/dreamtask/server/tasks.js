import { copyTitle, findColumn } from './boards.js'
import { transaction } from './storage.js'
import { ApiError, booleanField, colorField, dateField, idField, invalid, stringField } from './validation.js'

const TASK_FIELDS = `
  t.id, t.column_id AS columnId, t.parent_id AS parentId, t.title, t.description, t.color,
  t.completed, t.pinned, t.due_date AS dueDate, t.position, t.archived_at AS archivedAt,
  (SELECT json_group_array(user_id ORDER BY position) FROM task_assignees WHERE task_id = t.id) AS assignees
`

const COMMENT_FIELDS = `
  c.id, c.task_id AS taskId, c.author_id AS authorId, u.name AS authorName,
  u.color AS authorColor, c.body, c.created_at AS createdAt,
  (SELECT COUNT(*) FROM comment_likes WHERE comment_id = c.id) AS likeCount,
  EXISTS (SELECT 1 FROM comment_likes WHERE comment_id = c.id AND user_id = ?) AS liked
`

function toComment(row, userId) {
  return { ...row, liked: Boolean(row.liked), canDelete: row.authorId === userId }
}

function toTask(row) {
  const { assignees, ...task } = row
  return { ...task, completed: Boolean(task.completed), pinned: Boolean(task.pinned), assigneeIds: JSON.parse(assignees) }
}

function titleField(value) {
  return stringField(value, 'title', 'Укажите название задачи до 300 символов')
}

function descriptionField(value) {
  return stringField(value, 'description', 'Описание должно быть не длиннее 16 000 символов', {
    min: 0, max: 16_000, trim: false
  })
}

export function tasks(db) {
  const selectTask = db.prepare(`SELECT ${TASK_FIELDS} FROM tasks t WHERE t.id = ?`)
  const selectSiblings = db.prepare(`
    SELECT id, pinned FROM tasks
    WHERE column_id = ? AND parent_id IS ? AND archived_at IS NULL AND id <> ?
    ORDER BY pinned DESC, position, id
  `)
  const updatePosition = db.prepare('UPDATE tasks SET position = ? WHERE id = ? AND position <> ?')
  const insertTask = db.prepare(`
    INSERT INTO tasks
      (column_id, parent_id, title, description, color, due_date, completed, pinned, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const addAssignee = db.prepare('INSERT INTO task_assignees (task_id, user_id, position) VALUES (?, ?, ?)')
  const removeAssignees = db.prepare('DELETE FROM task_assignees WHERE task_id = ?')
  const findUser = db.prepare('SELECT id FROM users WHERE id = ?')
  const ancestors = db.prepare(`
    WITH RECURSIVE ancestors(id, parent_id, archived_at) AS (
      SELECT id, parent_id, archived_at FROM tasks WHERE id = ?
      UNION ALL
      SELECT t.id, t.parent_id, t.archived_at FROM tasks t JOIN ancestors a ON t.id = a.parent_id
    )
    SELECT id, archived_at AS archivedAt FROM ancestors
  `)

  function find(id) {
    const row = selectTask.get(id)
    if (!row) throw new ApiError(404, 'Задача не найдена')
    return toTask(row)
  }

  function assertActive(task) {
    if (task.archivedAt || ancestors.all(task.id).some((ancestor) => ancestor.archivedAt)) {
      throw new ApiError(409, 'Задача находится в архиве')
    }
  }

  function findComment(id, userId) {
    const row = db.prepare(`
      SELECT ${COMMENT_FIELDS} FROM comments c JOIN users u ON u.id = c.author_id WHERE c.id = ?
    `).get(userId, id)
    if (!row) throw new ApiError(404, 'Комментарий не найден')
    return toComment(row, userId)
  }

  function readAssignees(value) {
    if (!Array.isArray(value)) invalid('Выберите исполнителей из списка', 'assigneeIds')
    const ids = [...new Set(value.map((id) => idField(id, 'assigneeIds')))]
    if (ids.some((id) => !findUser.get(id))) invalid('Исполнитель не найден', 'assigneeIds')
    return ids
  }

  function replaceAssignees(id, ids) {
    removeAssignees.run(id)
    ids.forEach((value, position) => addAssignee.run(id, value, position))
  }

  function editable(body, previous = {}) {
    return {
      title: Object.hasOwn(body, 'title') || !previous.id ? titleField(body.title) : previous.title,
      description: Object.hasOwn(body, 'description') ? descriptionField(body.description) : previous.description ?? '',
      color: Object.hasOwn(body, 'color') ? colorField(body.color) : previous.color ?? null,
      dueDate: Object.hasOwn(body, 'dueDate') ? dateField(body.dueDate) : previous.dueDate ?? null,
      completed: Object.hasOwn(body, 'completed') ? booleanField(body.completed, 'completed') : Number(previous.completed ?? false),
      pinned: Object.hasOwn(body, 'pinned') ? booleanField(body.pinned, 'pinned') : Number(previous.pinned ?? false),
      assigneeIds: Object.hasOwn(body, 'assigneeIds') ? readAssignees(body.assigneeIds) : previous.assigneeIds ?? []
    }
  }

  function createRow(columnId, parentId, info, position) {
    const { lastInsertRowid: id } = insertTask.run(columnId, parentId, info.title, info.description, info.color,
      info.dueDate, Number(info.completed), Number(info.pinned), position)
    replaceAssignees(id, info.assigneeIds)
    return id
  }

  function validateParent(columnId, parentId, againstId) {
    if (parentId === null) return
    const parent = find(parentId)
    if (parent.columnId !== columnId) invalid('Родительская задача должна быть в выбранной колонке', 'parentId')
    const chain = ancestors.all(parentId)
    if (chain.some((entry) => entry.id === againstId)) {
      invalid('Нельзя перенести задачу в её собственную ветку', 'parentId')
    }
    if (chain.some((entry) => entry.archivedAt)) invalid('Выберите задачу вне архива', 'parentId')
  }

  function saveOrder(order) {
    order.forEach((id, index) => updatePosition.run(index, id, index))
  }

  function positionTask(task, order, index) {
    const pinnedCount = order.filter((sibling) => sibling.pinned).length
    const start = task.pinned ? 0 : pinnedCount
    const end = task.pinned ? pinnedCount : order.length
    const ids = order.map(({ id }) => id)
    ids.splice(Math.min(Math.max(index, start), end), 0, task.id)
    saveOrder(ids)
  }

  function resolvePlacement(placement, relativeId, order) {
    if (placement === 'first') return 0
    if (placement === 'last') return order.length
    if (placement !== 'before' && placement !== 'after') invalid('Укажите позицию задачи', 'placement')
    const id = idField(relativeId, 'relativeId')
    const ref = order.findIndex((sibling) => sibling.id === id)
    if (ref === -1) invalid('Выберите другую задачу на этом уровне', 'relativeId')
    return ref + Number(placement === 'after')
  }

  function copyTree(sourceColumn, sourceParent, targetColumn, targetParent, rootId = null) {
    const rows = db.prepare(`
      WITH RECURSIVE tree(id, depth) AS (
        SELECT id, 0 FROM tasks
        WHERE column_id = ? AND parent_id IS ? AND archived_at IS NULL AND (? IS NULL OR id = ?)
        UNION ALL
        SELECT t.id, tree.depth + 1
        FROM tasks t JOIN tree ON t.parent_id = tree.id
        WHERE t.column_id = ? AND t.archived_at IS NULL
      )
      SELECT ${TASK_FIELDS}, tree.depth
      FROM tasks t JOIN tree ON t.id = tree.id
      ORDER BY tree.depth, t.position, t.id
    `).all(sourceColumn, sourceParent, rootId, rootId, sourceColumn)

    const copies = new Map()
    for (const { depth, ...row } of rows) {
      const task = toTask(row)
      const parentId = depth === 0 ? targetParent : copies.get(task.parentId)
      if (task.id === rootId) task.title = copyTitle(task.title)
      const copyId = createRow(targetColumn, parentId, task, task.position)
      copies.set(task.id, copyId)
    }
    return copies.get(rootId)
  }

  return {
    get: find,

    list(columnId) {
      if (columnId !== null) findColumn(db, columnId)
      return db.prepare(`
        SELECT ${TASK_FIELDS} FROM tasks t
        ${columnId === null ? '' : 'WHERE t.column_id = ?'}
        ORDER BY t.column_id, t.pinned DESC, t.position, t.id
      `).all(...(columnId === null ? [] : [columnId])).map(toTask)
    },

    listForBoard(boardId) {
      return db.prepare(`
        SELECT ${TASK_FIELDS} FROM tasks t JOIN columns c ON c.id = t.column_id
        WHERE c.board_id = ? ORDER BY c.position, t.pinned DESC, t.position, t.id
      `).all(boardId).map(toTask)
    },

    copyColumn(sourceColumn, targetColumn) {
      copyTree(sourceColumn, null, targetColumn, null)
    },

    create(body) {
      return transaction(db, () => {
        const columnId = idField(body.columnId, 'columnId')
        const parentId = body.parentId === null || body.parentId === undefined ? null : idField(body.parentId, 'parentId')
        findColumn(db, columnId)
        validateParent(columnId, parentId)
        const info = editable(body)
        const id = createRow(columnId, parentId, info, 0)
        const order = selectSiblings.all(columnId, parentId, id)
        positionTask({ id, pinned: info.pinned }, order, order.length)
        return find(id)
      })
    },

    update(id, body) {
      return transaction(db, () => {
        const task = find(id)
        assertActive(task)
        const info = editable(body, task)
        db.prepare(`
          UPDATE tasks SET title = ?, description = ?, color = ?, due_date = ?, completed = ?, pinned = ?
          WHERE id = ?
        `).run(info.title, info.description, info.color, info.dueDate, info.completed, info.pinned, id)
        if (Object.hasOwn(body, 'assigneeIds')) replaceAssignees(id, info.assigneeIds)
        if (info.pinned !== Number(task.pinned)) {
          const order = selectSiblings.all(task.columnId, task.parentId, id)
          positionTask({ id, pinned: info.pinned }, order, task.position)
        }
        return find(id)
      })
    },

    remove(id) {
      transaction(db, () => {
        const task = find(id)
        db.prepare(`
          WITH RECURSIVE tree(id) AS (
            SELECT id FROM tasks WHERE id = ?
            UNION ALL
            SELECT t.id FROM tasks t JOIN tree ON t.parent_id = tree.id WHERE t.column_id = ?
          )
          DELETE FROM tasks WHERE id IN (SELECT id FROM tree)
        `).run(id, task.columnId)
        if (!task.archivedAt) {
          saveOrder(selectSiblings.all(task.columnId, task.parentId, id).map((sibling) => sibling.id))
        }
      })
    },

    move(id, body) {
      return transaction(db, () => {
        const task = find(id)
        assertActive(task)
        const columnId = idField(body.columnId, 'columnId')
        const parentId = body.parentId === null ? null : idField(body.parentId, 'parentId')
        if (findColumn(db, task.columnId).boardId !== findColumn(db, columnId).boardId) {
          invalid('Задачу можно перенести между колонками одной доски', 'columnId')
        }
        validateParent(columnId, parentId, id)
        const order = selectSiblings.all(columnId, parentId, id)
        const index = resolvePlacement(body.placement, body.relativeId, order)

        if (task.columnId !== columnId) {
          db.prepare(`
            WITH RECURSIVE tree(id) AS (
              SELECT id FROM tasks WHERE id = ?
              UNION ALL
              SELECT t.id FROM tasks t JOIN tree ON t.parent_id = tree.id WHERE t.column_id = ?
            )
            UPDATE tasks SET column_id = ? WHERE id IN (SELECT id FROM tree)
          `).run(id, task.columnId, columnId)
        }
        db.prepare('UPDATE tasks SET parent_id = ? WHERE id = ?').run(parentId, id)
        if (task.columnId !== columnId || task.parentId !== parentId) {
          saveOrder(selectSiblings.all(task.columnId, task.parentId, id).map((sibling) => sibling.id))
        }

        positionTask(task, order, index)
        return find(id)
      })
    },

    duplicate(id) {
      return transaction(db, () => {
        const task = find(id)
        assertActive(task)
        const copyId = copyTree(task.columnId, task.parentId, task.columnId, task.parentId, id)
        const order = selectSiblings.all(task.columnId, task.parentId, copyId)
        const source = order.findIndex((sibling) => sibling.id === id)
        positionTask({ id: copyId, pinned: task.pinned }, order, source + 1)
        return find(copyId)
      })
    },

    archive(id) {
      return transaction(db, () => {
        const task = find(id)
        if (task.archivedAt) return task
        assertActive(task)
        const order = selectSiblings.all(task.columnId, task.parentId, 0)
        const index = order.findIndex((sibling) => sibling.id === id)
        const before = order[index - 1]?.id ?? null
        const after = order[index + 1]?.id ?? null

        db.prepare(`
          UPDATE tasks
          SET archived_at = ?, parent_id = NULL, archive_parent_id = ?, archive_previous_id = ?, archive_next_id = ?
          WHERE id = ?
        `).run(new Date().toISOString(), task.parentId, before, after, id)
        saveOrder(order.filter((sibling) => sibling.id !== id).map((sibling) => sibling.id))
        return find(id)
      })
    },

    restore(id, body) {
      return transaction(db, () => {
        const task = find(id)
        if (!task.archivedAt) {
          assertActive(task)
          return task
        }

        const original = Object.hasOwn(body, 'original') && booleanField(body.original, 'original')
        const archive = db.prepare(`
          SELECT archive_parent_id AS parent, archive_previous_id AS previous, archive_next_id AS next
          FROM tasks WHERE id = ?
        `).get(id)
        const parent = archive.parent === null ? null : selectTask.get(archive.parent)
        const hasOriginalParent = archive.parent === null || (
          parent?.columnId === task.columnId && !ancestors.all(parent.id).some((ancestor) => ancestor.archivedAt)
        )
        const parentId = original && hasOriginalParent ? archive.parent : null
        const siblings = selectSiblings.all(task.columnId, parentId, id)
        let index = siblings.length
        if (original && hasOriginalParent) {
          const next = siblings.findIndex((sibling) => sibling.id === archive.next)
          const previous = siblings.findIndex((sibling) => sibling.id === archive.previous)
          index = next !== -1 ? next : previous !== -1 ? previous + 1 : task.position
        }

        db.prepare(`
          UPDATE tasks SET parent_id = ?, archived_at = NULL,
            archive_parent_id = NULL, archive_previous_id = NULL, archive_next_id = NULL
          WHERE id = ?
        `).run(parentId, id)
        positionTask(task, siblings, index)
        return find(id)
      })
    },

    listComments(id, userId) {
      find(id)
      return db.prepare(`
        SELECT ${COMMENT_FIELDS} FROM comments c JOIN users u ON u.id = c.author_id
        WHERE c.task_id = ? ORDER BY c.id
      `).all(userId, id).map(row => toComment(row, userId))
    },

    addComment(id, authorId, { body }) {
      return transaction(db, () => {
        assertActive(find(id))
        const text = stringField(body, 'body', 'Комментарий должен содержать от 1 до 10 000 символов', { max: 10_000 })
        const result = db.prepare('INSERT INTO comments (task_id, author_id, body, created_at) VALUES (?, ?, ?, ?)')
          .run(id, authorId, text, new Date().toISOString())
        return findComment(result.lastInsertRowid, authorId)
      })
    },

    setCommentLike(id, userId, { liked }) {
      return transaction(db, () => {
        const comment = findComment(id, userId)
        assertActive(find(comment.taskId))
        if (booleanField(liked, 'liked')) {
          db.prepare('INSERT INTO comment_likes (comment_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, userId)
        } else {
          db.prepare('DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?').run(id, userId)
        }
        return findComment(id, userId)
      })
    },

    removeComment(id, userId) {
      return transaction(db, () => {
        const comment = findComment(id, userId)
        if (!comment.canDelete) throw new ApiError(403, 'Удалить комментарий может его автор')
        assertActive(find(comment.taskId))
        db.prepare('DELETE FROM comments WHERE id = ?').run(id)
      })
    },
  }
}
