export class ApiError extends Error {
  constructor(status, message, field) {
    super(message)
    this.status = status
    this.field = field
  }
}

export const colors = ['purple', 'blue', 'pink', 'peach', 'amber', 'green']

export function invalid(message, field) {
  throw new ApiError(400, message, field)
}

export function stringField(value, field, label, { min = 1, max = 300, trim = true } = {}) {
  if (typeof value !== 'string') invalid(label, field)
  const result = trim ? value.trim() : value
  if (result.length < min || result.length > max) invalid(label, field)
  return result
}

export function idField(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) invalid('Укажите корректный идентификатор', field)
  return value
}

export function colorField(value) {
  if (value !== null && !colors.includes(value)) invalid('Выберите доступный цвет', 'color')
  return value
}

export function booleanField(value, field) {
  if (typeof value !== 'boolean') invalid('Укажите логическое значение', field)
  return Number(value)
}

export function dateField(value) {
  if (value === null) return null
  const message = 'Укажите дату в формате ГГГГ-ММ-ДД'
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) {
    invalid(message, 'dueDate')
  }
  const time = Date.parse(value)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    invalid(message, 'dueDate')
  }
  return value
}
