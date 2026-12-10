import { hashPassword } from './credentials.js'

export function seed(db) {
  const users = [
    ['Анна Котова', 'admin@dreamtask.test', 'DemoAdmin2026!', 'admin', 'violet'],
    ['Михаил Соколов', 'member@dreamtask.test', 'DemoMember2026!', 'member', 'blue'],
    ['Ирина Лебедева', 'irina@dreamtask.test', 'DemoIrina2026!', 'member', 'green']
  ]
  const insertUser = db.prepare('INSERT INTO users (name, email, password_hash, role, color) VALUES (?, ?, ?, ?, ?)')
  for (const [name, email, password, role, color] of users) {
    insertUser.run(name, email, hashPassword(password), role, color)
  }

  const addBoard = db.prepare('INSERT INTO boards (title, position) VALUES (?, ?)')
  const launch = addBoard.run('Запуск', 0).lastInsertRowid
  addBoard.run('Улучшения', 1)
  addBoard.run('Поддержка', 2)
  const addColumn = db.prepare('INSERT INTO columns (board_id, title, color, position) VALUES (?, ?, ?, ?)')
  const [todo, working, review, done] = [
    ['К работе', 'purple'], ['В работе', 'blue'], ['На проверке', 'amber'], ['Готово', 'green']
  ].map(([title, color], position) => addColumn.run(launch, title, color, position).lastInsertRowid)

  const insertTask = db.prepare(`
    INSERT INTO tasks
      (column_id, parent_id, title, description, color, due_date, position, completed, archived_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const assign = db.prepare('INSERT INTO task_assignees (task_id, user_id, position) VALUES (?, ?, 0)')
  function add(columnId, position, title, { color = null, day, assignee, parentId = null,
    description = '', completed = false, archived = false } = {}) {
    const dueDate = day ? '2026-12-' + String(day).padStart(2, '0') : null
    const archivedAt = archived ? '2026-12-07T08:00:00.000Z' : null
    const inserted = insertTask.run(columnId, parentId, title, description, color, dueDate,
      position, Number(completed), archivedAt)
    if (assignee) assign.run(inserted.lastInsertRowid, assignee)
    return inserted.lastInsertRowid
  }

  add(todo, 0, 'Собрать список рисков', { color: 'purple', day: 8, assignee: 1 })
  add(todo, 1, 'Написать инструкцию', { color: 'pink', day: 10, assignee: 2 })
  add(todo, 2, 'Уточнить сроки', { color: 'peach', day: 11, assignee: 3 })
  const design = add(working, 0, 'Подготовить макеты', {
    color: 'purple', day: 9, assignee: 1, description: 'Подготовить три макета доски.'
  })
  add(working, 0, 'Собрать референсы', { day: 8, assignee: 2, completed: true, parentId: design })
  add(working, 1, 'Сверить отступы', { day: 10, assignee: 3, parentId: design })
  add(working, 1, 'Настроить уведомления', { color: 'blue', day: 10, assignee: 2 })
  add(working, 2, 'Обновить тексты', { color: 'green', day: 11, assignee: 3 })
  add(review, 0, 'Проверить форму входа', { color: 'pink', day: 9, assignee: 1 })
  add(review, 1, 'Проверить права доступа', { color: 'blue', day: 10, assignee: 2 })
  add(done, 0, 'Утвердить сценарий', { color: 'green', day: 8, assignee: 1, completed: true })
  add(done, 1, 'Описать роли', { color: 'green', day: 9, assignee: 3, completed: true })
  add(done, 0, 'Подготовить список участников', { completed: true, archived: true })
  add(done, 1, 'Согласовать названия колонок', { completed: true, archived: true })
  db.prepare('INSERT INTO comments (task_id, author_id, body, created_at) VALUES (?, ?, ?, ?)')
    .run(design, 1, 'Проверим на небольшом экране.', '2026-12-07T08:30:00.000Z')
}
