import { idField, invalid } from './validation.js'

function columnFilter(params) {
  const value = params.get('columnId')
  if (value === null) return null
  if (!/^\d+$/u.test(value)) invalid('Укажите корректный идентификатор', 'columnId')
  return idField(Number(value), 'columnId')
}

export function teamRoutes(board, task) {
  return [
    ['GET', /^\/api\/boards$/u, 200, () => board.list()],
    ['POST', /^\/api\/boards$/u, 201, ({ body }) => board.create(body)],
    ['GET', /^\/api\/boards\/(\d+)$/u, 200, ({ id }) => board.get(id)],
    ['PATCH', /^\/api\/boards\/(\d+)$/u, 200, ({ id, body }) => board.rename(id, body)],
    ['DELETE', /^\/api\/boards\/(\d+)$/u, 204, ({ id }) => board.remove(id)],
    ['POST', /^\/api\/boards\/(\d+)\/duplicate$/u, 201, ({ id }) => board.duplicate(id)],
    ['POST', /^\/api\/boards\/(\d+)\/columns$/u, 201, ({ id, body }) => board.createColumn(id, body)],
    ['PATCH', /^\/api\/columns\/(\d+)$/u, 200, ({ id, body }) => board.updateColumn(id, body)],
    ['DELETE', /^\/api\/columns\/(\d+)$/u, 204, ({ id }) => board.removeColumn(id)],
    ['GET', /^\/api\/tasks$/u, 200, ({ params }) => task.list(columnFilter(params))],
    ['POST', /^\/api\/tasks$/u, 201, ({ body }) => task.create(body)],
    ['GET', /^\/api\/tasks\/(\d+)$/u, 200, ({ id }) => task.get(id)],
    ['PATCH', /^\/api\/tasks\/(\d+)$/u, 200, ({ id, body }) => task.update(id, body)],
    ['DELETE', /^\/api\/tasks\/(\d+)$/u, 204, ({ id }) => task.remove(id)],
    ['POST', /^\/api\/tasks\/(\d+)\/move$/u, 200, ({ id, body }) => task.move(id, body)],
    ['POST', /^\/api\/tasks\/(\d+)\/duplicate$/u, 201, ({ id }) => task.duplicate(id)],
    ['POST', /^\/api\/tasks\/(\d+)\/archive$/u, 200, ({ id }) => task.archive(id)],
    ['POST', /^\/api\/tasks\/(\d+)\/restore$/u, 200, ({ id, body }) => task.restore(id, body)],
    ['GET', /^\/api\/tasks\/(\d+)\/comments$/u, 200, ({ id, user }) => task.listComments(id, user.id)],
    ['POST', /^\/api\/tasks\/(\d+)\/comments$/u, 201, ({ id, user, body }) => task.addComment(id, user.id, body)],
    ['PATCH', /^\/api\/comments\/(\d+)$/u, 200, ({ id, user, body }) => task.setCommentLike(id, user.id, body)],
    ['DELETE', /^\/api\/comments\/(\d+)$/u, 204, ({ id, user }) => task.removeComment(id, user.id)]
  ]
}
