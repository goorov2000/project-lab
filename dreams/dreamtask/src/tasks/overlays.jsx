import React, { useId, useRef, useState } from 'react';
import { Archive, ArrowLeftRight, CalendarDays, ChevronLeft, ChevronRight, Copy, ListTree, Palette, Pencil, Pin, PinOff, Trash2, UserRoundPlus } from 'lucide-react';
import { Avatar, ColorMenu, Dialog, ErrorNotice, IconButton, MenuItem, Popover } from '../ui/components.jsx';
import { useTasks } from './context.js';
import { addDays, addMonths, calendarDate, dateKey, formatFullDate, monthDays, monthLabel, monthStart } from './dates.js';
import { isInsideTask, visibleBranch } from './tree.js';

function TaskMenu({ task, overlay, close }) {
  const workspace = useTasks();
  const panelHeading = overlay.surface === 'panel-heading';
  const after = (action) => () => {
    close();
    if (overlay.anchor.isConnected) overlay.anchor.focus({ preventScroll: true });
    action();
  };
  const show = (kind, selector) => () => {
    const row = overlay.anchor.closest('.task-row') ?? overlay.anchor.closest('.task-panel');
    const anchor = (selector && row?.querySelector(selector)) || overlay.anchor;
    workspace.setOverlay({ ...overlay, kind, anchor });
  };

  return (
    <Popover anchor={overlay.anchor} label={`Действия «${task.title}»`} width={232} onClose={close}>
      <MenuItem onClick={after(() => workspace.open(task, overlay.anchor))}>
        {task.parentId === null ? 'Открыть задачу' : 'Открыть подзадачу'}
      </MenuItem>
      <MenuItem icon={Pencil} onClick={after(() => workspace.beginRename(task, overlay.surface))}>
        Переименовать
      </MenuItem>
      <MenuItem
        icon={ListTree}
        onClick={after(() => workspace.beginDraft(task.columnId, task.id, panelHeading ? 'panel' : overlay.surface))}
      >
        Добавить подзадачу
      </MenuItem>
      <MenuItem icon={CalendarDays} onClick={show('due', `[data-task-due="${task.id}"]`)}>
        Назначить срок
      </MenuItem>
      <MenuItem icon={UserRoundPlus} onClick={show('assignees', `[data-task-assignees="${task.id}"]`)}>
        Назначить исполнителей
      </MenuItem>
      <div className="menu-separator" role="separator" />
      <MenuItem icon={task.pinned ? PinOff : Pin} onClick={after(() => workspace.quickUpdate(task, { pinned: !task.pinned }))}>
        {task.pinned ? 'Открепить' : 'Закрепить'}
      </MenuItem>
      <MenuItem icon={Copy} onClick={after(() => workspace.duplicate(task, overlay.surface))}>
        Дублировать
      </MenuItem>
      <MenuItem icon={Palette} onClick={show('color')}>Цвет</MenuItem>
      <MenuItem icon={ArrowLeftRight} onClick={show('move')}>Переместить</MenuItem>
      <div className="menu-separator" role="separator" />
      <MenuItem danger icon={Archive} onClick={after(() => workspace.archive(task))}>Архивировать</MenuItem>
      <MenuItem danger icon={Trash2} onClick={after(() => workspace.confirmDeleteTask(task, overlay.anchor))}>
        Удалить задачу
      </MenuItem>
    </Popover>
  );
}

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function Calendar({ task, overlay, close, finish }) {
  const { update } = useTasks();
  const today = new Date();
  const todayKey = dateKey(today);
  const initial = task.dueDate ? calendarDate(task.dueDate) : calendarDate(todayKey);
  const [month, setMonth] = useState(() => monthStart(initial));
  const [focused, setFocused] = useState(() => dateKey(initial));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const grid = useRef(null);
  const days = monthDays(month);
  const weeks = Array.from({ length: days.length / 7 }, (_, index) => days.slice(index * 7, index * 7 + 7));

  async function save(dueDate) {
    if (pending) return;
    if (task.dueDate === dueDate) {
      finish();
      return;
    }
    setPending(true);
    setError('');
    try {
      await update(task, { dueDate });
      finish();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function go(date, focus) {
    setMonth(monthStart(date));
    const key = dateKey(date);
    setFocused(key);
    if (focus) {
      requestAnimationFrame(() => grid.current?.querySelector(`[data-calendar-date="${key}"]`)?.focus());
    }
  }

  function onGridKey(event) {
    const key = event.target.dataset.calendarDate;
    if (!key || pending) return;
    const date = calendarDate(key);
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (Object.hasOwn(offsets, event.key)) {
      event.preventDefault();
      go(addDays(date, offsets[event.key]), true);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      go(addMonths(date, event.key === 'PageUp' ? -1 : 1), true);
    }
  }

  return (
    <Popover
      anchor={overlay.anchor}
      label="Календарь срока"
      kind="picker"
      align="left"
      width={288}
      className="task-calendar-popover"
      modalClassName="task-calendar-sheet"
      initialFocus='[data-calendar-date][tabindex="0"]'
      onClose={close}
    >
      <div className="task-calendar" aria-busy={pending || undefined}>
        <div className="task-calendar-heading">
          <IconButton
            label="Предыдущий месяц"
            disabled={pending}
            onClick={() => go(addMonths(calendarDate(focused), -1), false)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </IconButton>
          <strong aria-live="polite">{monthLabel.format(month).replace(/\s*г\.$/, '')}</strong>
          <IconButton
            label="Следующий месяц"
            disabled={pending}
            onClick={() => go(addMonths(calendarDate(focused), 1), false)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </IconButton>
        </div>
        <div role="grid" aria-label="Дни месяца" ref={grid} onKeyDown={onGridKey}>
          <div className="task-calendar-week task-calendar-weekdays" role="row">
            {weekdays.map((day) => <span key={day} role="columnheader">{day}</span>)}
          </div>
          {weeks.map((week) => (
            <div className="task-calendar-week" key={dateKey(week[0])} role="row">
              {week.map((date) => {
                const key = dateKey(date);
                return (
                  <span key={key} role="gridcell" aria-selected={task.dueDate === key}>
                    <button
                      type="button"
                      className="task-calendar-day"
                      data-calendar-date={key}
                      data-outside={date.getMonth() !== month.getMonth() || undefined}
                      aria-label={formatFullDate(date)}
                      aria-current={key === todayKey ? 'date' : undefined}
                      aria-pressed={key === task.dueDate}
                      tabIndex={key === focused ? 0 : -1}
                      disabled={pending}
                      onClick={() => save(key)}
                    >
                      {date.getDate()}
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
        <div className="task-calendar-footer">
          <button type="button" className="text-action" disabled={pending} onClick={() => save(todayKey)}>Сегодня</button>
          {task.dueDate && (
            <button type="button" className="text-action" disabled={pending} onClick={() => save(null)}>Снять срок</button>
          )}
        </div>
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </div>
    </Popover>
  );
}

function AssigneePicker({ task, overlay, close, finish }) {
  const { users, update } = useTasks();
  const [selected, setSelected] = useState(() => new Set(task.assigneeIds));
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const search = query.trim().toLocaleLowerCase('ru');
  const results = users.filter(({ name, email }) => `${name} ${email}`.toLocaleLowerCase('ru').includes(search));

  async function save(event) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await update(task, { assigneeIds: [...selected] });
      finish();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Popover
      anchor={overlay.anchor}
      label="Выбор исполнителей"
      kind="picker"
      width={280}
      className="task-assignee-popover"
      modalClassName="task-assignee-sheet"
      onClose={close}
    >
      <form className="task-assignee-picker" onSubmit={save} aria-busy={pending || undefined}>
        <input
          type="search"
          aria-label="Найти участника"
          placeholder="Найти участника"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            // Chromium gives a non-empty search field first claim on Escape.
            event.preventDefault();
            event.stopPropagation();
            finish();
          }}
          disabled={pending}
        />
        <div className="task-assignee-list">
          {results.map((user) => (
            <label key={user.id} data-selected={selected.has(user.id) || undefined}>
              <Avatar user={user} size={24} />
              <span>{user.name}</span>
              <input
                type="checkbox"
                checked={selected.has(user.id)}
                disabled={pending}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelected((old) => {
                    const next = new Set(old);
                    if (checked) next.add(user.id);
                    else next.delete(user.id);
                    return next;
                  });
                }}
              />
            </label>
          ))}
          {!results.length && <p>Участники не найдены</p>}
        </div>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <div className="task-assignee-footer">
          <button className="primary" type="submit" disabled={pending}>Готово</button>
        </div>
      </form>
    </Popover>
  );
}

function MoveDialog({ task, close }) {
  const { board, tree, move } = useTasks();
  const formId = useId();
  const [columnId, setColumnId] = useState(task.columnId);
  const [parentId, setParentId] = useState(task.parentId);
  const [placement, setPlacement] = useState('last');
  const [relativeId, setRelativeId] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const roots = tree.roots.get(columnId) ?? [];
  const parents = roots.flatMap((root) => [
    { task: root, level: 0 },
    ...visibleBranch(root, tree.children, new Set(), null),
  ]).filter(({ task: candidate }) => !isInsideTask(candidate.id, task.id, tree.byId));
  const siblings = (parentId === null ? roots : tree.children.get(parentId) ?? [])
    .filter((candidate) => candidate.id !== task.id);
  const relative = placement === 'before' || placement === 'after';
  const valid = !relative || siblings.some((candidate) => candidate.id === relativeId);

  async function submit(event) {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true);
    setError('');
    try {
      await move(task, { columnId, parentId, placement, relativeId: relative ? relativeId : undefined }, false);
      close();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      title="Переместить задачу"
      onClose={() => !pending && close()}
      width={400}
      actions={(
        <>
          <button className="secondary" type="button" disabled={pending} onClick={close}>Отмена</button>
          <button className="primary" type="submit" form={formId} disabled={!valid || pending}>Переместить</button>
        </>
      )}
    >
      <form id={formId} className="task-move-fields" onSubmit={submit} aria-busy={pending || undefined}>
        <label>
          <span id={`${formId}-column`}>Колонка</span>
          <select aria-labelledby={`${formId}-column`} value={columnId} disabled={pending} onChange={(event) => {
            setColumnId(Number(event.target.value));
            setParentId(null);
            setRelativeId(null);
          }}>
            {board.columns.map((column) => <option value={column.id} key={column.id}>{column.title}</option>)}
          </select>
        </label>
        <label>
          <span id={`${formId}-parent`}>Родительская задача</span>
          <select aria-labelledby={`${formId}-parent`} value={parentId ?? ''} disabled={pending} onChange={(event) => {
            setParentId(event.target.value ? Number(event.target.value) : null);
            setRelativeId(null);
          }}>
            <option value="">На верхний уровень</option>
            {parents.map(({ task: parent, level }) => (
              <option key={parent.id} value={parent.id}>{'↳ '.repeat(Math.min(level, 3))}{parent.title}</option>
            ))}
          </select>
        </label>
        <label>
          <span id={`${formId}-position`}>Позиция</span>
          <select aria-labelledby={`${formId}-position`} value={placement} disabled={pending} onChange={(event) => setPlacement(event.target.value)}>
            <option value="first">В начало</option>
            <option value="last">В конец</option>
            <option value="before" disabled={!siblings.length}>До задачи</option>
            <option value="after" disabled={!siblings.length}>После задачи</option>
          </select>
        </label>
        {relative && (
          <label>
            <span id={`${formId}-relative`}>Задача</span>
            <select aria-labelledby={`${formId}-relative`} value={relativeId ?? ''} disabled={pending} onChange={(event) => {
              setRelativeId(event.target.value ? Number(event.target.value) : null);
            }}>
              <option value="" disabled>Выберите задачу</option>
              {siblings.map((sibling) => <option key={sibling.id} value={sibling.id}>{sibling.title}</option>)}
            </select>
          </label>
        )}
        {error && <ErrorNotice>{error}</ErrorNotice>}
      </form>
    </Dialog>
  );
}

export function TaskOverlays() {
  const { overlay, setOverlay, tree, quickUpdate } = useTasks();
  if (!overlay || !tree.active.has(overlay.id)) return null;
  const task = tree.byId.get(overlay.id);
  const close = () => setOverlay((current) => current === overlay ? null : current);
  const finish = () => {
    close();
    requestAnimationFrame(() => {
      if (overlay.anchor.isConnected) overlay.anchor.focus({ preventScroll: true });
    });
  };
  const props = { task, overlay, close, finish };
  switch (overlay.kind) {
    case 'menu': return <TaskMenu key={task.id} {...props} />;
    case 'due': return <Calendar key={task.id} {...props} />;
    case 'assignees': return <AssigneePicker key={task.id} {...props} />;
    case 'move': return <MoveDialog key={task.id} {...props} close={finish} />;
    case 'color': {
      return (
        <ColorMenu
          anchor={overlay.anchor}
          value={task.color}
          onSelect={(color) => quickUpdate(task, { color })}
          onClose={close}
        />
      );
    }
    default: return null;
  }
}
