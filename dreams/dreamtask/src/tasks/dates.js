const fullDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'full' });
const shortDay = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const dateTime = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

export const monthLabel = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });

export function calendarDate(key) {
  const date = new Date(`${key}T12:00:00`);
  if (date.getFullYear() < 100) date.setFullYear(Number(key.slice(0, 4)));
  return date;
}

export function dateKey(date) {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function monthStart(date) {
  const first = new Date(date);
  first.setDate(1);
  return first;
}

export function addDays(date, count) {
  const day = new Date(date);
  day.setDate(day.getDate() + count);
  return day;
}

export function addMonths(date, count) {
  const target = monthStart(date);
  target.setMonth(target.getMonth() + count);
  const end = new Date(target);
  end.setMonth(end.getMonth() + 1, 0);
  target.setDate(Math.min(date.getDate(), end.getDate()));
  return target;
}

export function monthDays(date) {
  const first = monthStart(date);
  const offset = (first.getDay() + 6) % 7;
  const last = new Date(first);
  last.setMonth(last.getMonth() + 1, 0);
  const start = addDays(first, -offset);
  const count = Math.ceil((offset + last.getDate()) / 7) * 7;
  return Array.from({ length: count }, (_, index) => addDays(start, index));
}

export function formatDueDate(key, today) {
  const date = calendarDate(key);
  const label = shortDay.format(date).replaceAll('.', '').replaceAll(' ', '\u00a0');
  return date.getFullYear() === today.getFullYear()
    ? label
    : `${label}\u00a0${date.getFullYear()}`;
}

export const formatFullDate = (date) => fullDate.format(date);
export const formatCommentDate = (date) => dateTime.format(new Date(date)).replaceAll('.', '');
