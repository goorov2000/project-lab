import React, { Fragment, useState } from 'react';
import { ArchiveRestore, CalendarDays, Check, ChevronDown, ChevronRight, CircleAlert, Ellipsis, GripVertical, ListPlus, Pin, Plus, Trash2, UserRoundPlus } from 'lucide-react';
import { Avatar, IconButton, InlineInput, colorToken } from '../ui/components.jsx';
import { useTasks } from './context.js';
import { calendarDate, dateKey, formatDueDate, formatFullDate } from './dates.js';
import { isInsideTask, visibleBranch } from './tree.js';

function showPicker(workspace, kind, task, surface, anchor) {
  workspace.setOverlay((current) => current?.kind === kind && current.anchor === anchor
    ? null
    : { kind, id: task.id, surface, anchor });
}

export function TaskCheckbox({ task }) {
  const { quickUpdate } = useTasks();
  const [pending, setPending] = useState(false);
  return (
    <label className="task-check">
      <input
        type="checkbox"
        aria-label={`Выполнено: ${task.title}`}
        checked={task.completed}
        aria-disabled={pending || undefined}
        onChange={async (event) => {
          if (pending) return;
          const completed = event.currentTarget.checked;
          setPending(true);
          try {
            await quickUpdate(task, { completed });
          } finally {
            setPending(false);
          }
        }}
      />
      <span className="task-check-box"><Check size={14} strokeWidth={2} aria-hidden="true" /></span>
    </label>
  );
}

export function TaskActions({ task, surface }) {
  const workspace = useTasks();
  const panel = surface === 'panel-heading';
  return (
    <IconButton
      label={panel ? 'Действия задачи' : `Действия ${task.parentId === null ? 'задачи' : 'подзадачи'} «${task.title}»`}
      className="task-action"
      data-task-menu={task.id}
      aria-haspopup="menu"
      aria-expanded={workspace.overlay?.kind === 'menu' && workspace.overlay?.id === task.id && workspace.overlay?.surface === surface}
      onClick={(event) => showPicker(workspace, 'menu', task, surface, event.currentTarget)}
    >
      <Ellipsis size={16} aria-hidden="true" />
    </IconButton>
  );
}

export function TaskDueDate({ task, surface }) {
  const workspace = useTasks();
  const today = new Date();
  const pastDue = !task.completed && task.dueDate && task.dueDate < dateKey(today);
  const Icon = pastDue ? CircleAlert : CalendarDays;
  const date = task.dueDate ? formatDueDate(task.dueDate, today) : null;
  const emptyLabel = 'Назначить срок';
  const label = task.dueDate
    ? `${pastDue ? 'Просрочено. ' : ''}Срок: ${formatFullDate(calendarDate(task.dueDate))}`
    : emptyLabel;
  return (
    <button
      type="button"
      className="task-property task-date"
      data-task-due={task.id}
      data-overdue={pastDue || undefined}
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      aria-expanded={workspace.overlay?.kind === 'due' && workspace.overlay?.id === task.id && workspace.overlay?.surface === surface}
      onClick={(event) => showPicker(workspace, 'due', task, surface, event.currentTarget)}
    >
      <Icon size={14} aria-hidden="true" />
      {date ? <time dateTime={task.dueDate}>{date}</time> : surface === 'panel-heading' && emptyLabel}
    </button>
  );
}

export function TaskAssignees({ task, surface, nested = false }) {
  const workspace = useTasks();
  const people = task.assigneeIds.map((id) => workspace.usersById.get(id)).filter(Boolean);
  const panel = surface === 'panel-heading';
  const label = people.length
    ? `Исполнители: ${people.map((person) => person.name).join(', ')}`
    : 'Назначить исполнителей';
  return (
    <button
      type="button"
      className="task-property task-people"
      data-task-assignees={task.id}
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      aria-expanded={workspace.overlay?.kind === 'assignees' && workspace.overlay?.id === task.id && workspace.overlay?.surface === surface}
      onClick={(event) => showPicker(workspace, 'assignees', task, surface, event.currentTarget)}
    >
      {people.length === 0 ? (
        <><UserRoundPlus size={16} aria-hidden="true" />{panel && 'Назначить исполнителей'}</>
      ) : panel ? (
        people.map((user) => <span className="task-person" key={user.id}><Avatar user={user} size={24} />{user.name}</span>)
      ) : (
        <>
          <span className="task-avatars" aria-hidden="true">
            {people.slice(0, 2).map((user) => <Avatar key={user.id} user={user} size={nested ? 24 : 32} />)}
          </span>
          {people.length > 2 && <small className="task-people-count" aria-hidden="true">+{people.length - 2}</small>}
        </>
      )}
    </button>
  );
}

export function TaskTitleEditor({ task, surface }) {
  const { update, rename, setRename, focusSoon } = useTasks();
  const finish = () => {
    setRename((shown) => shown === rename ? null : shown);
    focusSoon(task.id, surface, true);
  };
  return (
    <InlineInput
      label="Название задачи"
      initialValue={task.title}
      onSave={(title) => title === task.title ? task : update(task, { title })}
      onComplete={finish}
      onCancel={finish}
      className="task-title-editor"
      inputClassName="task-title-input"
      maxLength={300}
    />
  );
}

function TaskDraft({ draft, level = 0 }) {
  const { create, setDraft, focusSoon } = useTasks();
  const nested = draft.parentId !== null;
  return (
    <div
      className={`task-draft ${nested ? 'task-branch-item' : 'task-card'}`}
      style={nested ? { '--task-depth': level } : undefined}
    >
      <div className="task-row-title">
        <span className="task-check" aria-hidden="true"><span className="task-check-box" /></span>
        <InlineInput
          label={nested ? 'Название подзадачи' : 'Название задачи'}
          onSave={(title) => create(draft, title)}
          onComplete={(created) => {
            setDraft((shown) => shown === draft ? null : shown);
            focusSoon(created.id, draft.surface);
          }}
          onCancel={() => setDraft((shown) => shown === draft ? null : shown)}
          errorMessage="Не удалось добавить задачу"
          className="task-title-editor"
          inputClassName="task-title-input"
          maxLength={300}
        />
        <Ellipsis size={16} className="task-draft-icon" aria-hidden="true" />
      </div>
      <div className="task-meta" aria-hidden="true">
        <CalendarDays size={16} className="task-draft-icon" />
        <UserRoundPlus size={16} className="task-draft-icon" />
      </div>
    </div>
  );
}

function TaskRow({ task, surface, level = 0 }) {
  const workspace = useTasks();
  const nested = task.parentId !== null;
  const draft = workspace.draft;
  const hasBranch = workspace.tree.children.has(task.id)
    || (draft?.parentId === task.id && draft.surface === surface);
  const collapsed = workspace.collapsed.has(task.id);
  const renaming = workspace.rename?.id === task.id && workspace.rename.surface === surface;
  const selected = workspace.selected?.id === task.id;
  const dropInside = surface === 'board' && workspace.drag.snapshot?.target?.insideId === task.id;
  const parent = workspace.tree.byId.get(task.parentId);
  const allowDrag = surface === 'board';
  return (
    <div
      className={`task-row ${nested ? 'task-row-nested' : 'task-row-root'}`}
      data-task-drop={allowDrag ? task.id : undefined}
      data-drop-inside={dropInside || undefined}
      data-completed={nested && task.completed || undefined}
      data-selected={nested && selected || undefined}
      onPointerDown={allowDrag ? (event) => workspace.drag.start(event, task) : undefined}
      onClick={(event) => {
        if (workspace.drag.cancelClick(event) || event.target.closest('button, input, label')) return;
        const invoker = event.currentTarget.querySelector('[data-task-title]');
        if (invoker) workspace.open(task, invoker);
      }}
    >
      <div className={`task-row-title ${hasBranch ? 'task-row-with-branch' : ''}`}>
        {hasBranch && (
          <IconButton
            label={`${collapsed ? 'Раскрыть' : 'Свернуть'} подзадачи «${task.title}»`}
            className="task-disclosure"
            aria-expanded={!collapsed}
            onClick={() => workspace.toggle(task.id)}
          >
            <ChevronRight className="task-chevron" size={16} aria-hidden="true" />
          </IconButton>
        )}
        <TaskCheckbox task={task} />
        {renaming ? (
          <TaskTitleEditor task={task} surface={surface} />
        ) : (
          <button
            className="task-title"
            type="button"
            data-task-title={task.id}
            data-task-surface={surface}
            aria-label={parent ? `${task.title}. Подзадача задачи «${parent.title}»` : undefined}
            aria-current={selected || undefined}
            onClick={(event) => {
              if (!workspace.drag.cancelClick(event)) workspace.open(task, event.currentTarget);
            }}
          >
            {task.pinned && <span className="task-pin" role="img" aria-label="Закреплена"><Pin size={14} aria-hidden="true" /></span>}
            <span>{task.title}</span>
          </button>
        )}
        <TaskActions task={task} surface={surface} />
      </div>
      <div className="task-meta">
        <TaskDueDate task={task} surface={surface} />
        {level > 1 && <span className="task-depth-label" data-level={level}>Уровень {level + 1}</span>}
        {allowDrag && (
          <button
            type="button"
            className="task-grip"
            data-task-grip=""
            data-task-grip-for={task.id}
            aria-label={`Переместить «${task.title}»`}
            aria-haspopup="dialog"
            onClick={(event) => {
              if (!workspace.drag.cancelClick(event)) showPicker(workspace, 'move', task, surface, event.currentTarget);
            }}
          >
            <GripVertical size={16} aria-hidden="true" />
          </button>
        )}
        <div className="task-people-actions">
          {allowDrag && (
            <IconButton
              className="task-add-child"
              label={`Добавить подзадачу к «${task.title}»`}
              onClick={() => workspace.beginDraft(task.columnId, task.id, surface)}
            >
              <ListPlus size={18} aria-hidden="true" />
            </IconButton>
          )}
          <TaskAssignees task={task} surface={surface} nested={nested} />
        </div>
      </div>
    </div>
  );
}

function Marker({ target, task, placement, level = 0 }) {
  const { drag } = useTasks();
  if (!target || target.relativeId !== task.id || target.placement !== placement) return null;
  return (
    <div
      className={`task-drop-marker ${level ? 'task-branch-item' : ''}`}
      style={{ minHeight: Math.max(level ? 56 : 92, drag.snapshot.height), '--task-depth': level }}
      data-task-drop-marker=""
      aria-hidden="true"
    />
  );
}

export function TaskBranch({ root, surface }) {
  const { tree, collapsed, draft, drag } = useTasks();
  const rows = visibleBranch(root, tree.children, collapsed, draft?.surface === surface ? draft : null);
  const snapshot = surface === 'board' ? drag.snapshot : null;
  if (!rows.length) return null;
  const target = snapshot?.target;
  const after = target?.placement === 'after'
    ? rows.findIndex(({ task }) => task?.id === target.relativeId)
    : -1;
  let branchEnd = after;
  while (after !== -1 && rows[branchEnd + 1]?.level > rows[after].level) branchEnd++;

  return (
    <div className="task-branch">
      {rows.map(({ task, level, lastSibling }, index) => (
        <Fragment key={task?.id ?? 'draft'}>
          {task ? (
            <BranchEntry
              task={task}
              surface={surface}
              level={level}
              snapshot={snapshot}
              inDraggedBranch={snapshot && isInsideTask(task.id, snapshot.sourceId, tree.byId)}
              lastAtLevel={lastSibling}
            />
          ) : <TaskDraft draft={draft} level={level} />}
          {index === branchEnd && (
            <Marker target={target} task={rows[after].task} placement="after" level={rows[after].level} />
          )}
        </Fragment>
      ))}
    </div>
  );
}

function BranchEntry({ task, surface, level, snapshot, inDraggedBranch, lastAtLevel }) {
  const target = snapshot?.target;
  return (
    <>
      <Marker target={target} task={task} placement="before" level={level} />
      <div
        className="task-branch-item"
        data-task-entry=""
        data-task-id={task.id}
        data-last-child={lastAtLevel || undefined}
        data-drag-source={snapshot?.sourceId === task.id || undefined}
        hidden={Boolean(target && inDraggedBranch)}
        style={{ '--task-depth': level, '--task-rail': `var(--rail-${colorToken(task.color)})` }}
      >
        <TaskRow task={task} surface={surface} level={level} />
      </div>
    </>
  );
}

function TaskCard({ task }) {
  const { selected, drag } = useTasks();
  const source = drag.snapshot?.sourceId === task.id;
  const target = drag.snapshot?.target;
  return (
    <>
      <Marker target={target} task={task} placement="before" />
      <article
        className="task-card"
        data-task-entry=""
        data-task-id={task.id}
        data-completed={task.completed || undefined}
        data-selected={selected?.id === task.id || undefined}
        data-drag-source={source || undefined}
        hidden={Boolean(source && target)}
        style={{ '--task-rail': `var(--rail-${colorToken(task.color)})` }}
      >
        <TaskRow task={task} surface="board" />
        <TaskBranch root={task} surface="board" />
      </article>
      <Marker target={target} task={task} placement="after" />
    </>
  );
}

function TaskArchive({ column, archived }) {
  const { restore, confirmDeleteTask } = useTasks();
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(null);
  if (!archived.length) return null;
  return (
    <div className="task-archive" data-task-archive="">
      <button
        type="button"
        className="task-archive-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <ChevronRight className="task-chevron" size={16} aria-hidden="true" />
        Архив задач ({archived.length})
      </button>
      {expanded && (
        <ul className="task-archive-list">
          {archived.map((task) => (
            <li key={task.id}>
              <span>{task.title}</span>
              <div className="task-archive-actions">
                <button
                  type="button"
                  className="text-action"
                  disabled={pending !== null}
                  aria-label={`Восстановить «${task.title}»`}
                  onClick={async (event) => {
                    const nearest = event.currentTarget.closest('.task-archive')?.querySelector('.task-archive-toggle');
                    setPending(task.id);
                    try {
                      if (!await restore(task)) return;
                      if (archived.length === 1) document.querySelector(`[data-add-task="${column.id}"]`)?.focus();
                      else nearest?.focus();
                    } finally {
                      setPending(null);
                    }
                  }}
                >
                  <ArchiveRestore size={16} aria-hidden="true" /> Восстановить
                </button>
                <IconButton
                  label={`Удалить «${task.title}»`}
                  className="task-archive-delete"
                  disabled={pending !== null}
                  onClick={(event) => confirmDeleteTask(task, event.currentTarget)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function TaskList({ column }) {
  const { tree, draft, beginDraft, drag } = useTasks();
  const roots = tree.roots.get(column.id) ?? [];
  const archived = tree.archives.get(column.id) ?? [];
  const rootDraft = draft?.surface === 'board' && draft.parentId === null && draft.columnId === column.id;
  const target = drag.snapshot?.target;
  const marker = target?.parentId === null && target?.columnId === column.id && target?.placement === 'last';
  return (
    <div className="task-list" data-task-column={column.id}>
      <div className="task-stack">
        {roots.map((task) => <TaskCard task={task} key={task.id} />)}
        {rootDraft && <TaskDraft draft={draft} />}
        {marker && <div className="task-drop-marker" style={{ minHeight: drag.snapshot.height }} data-task-drop-marker="" aria-hidden="true" />}
      </div>
      {!rootDraft && (
        <button
          type="button"
          className={`text-action task-add ${roots.length ? '' : 'task-add-empty'}`}
          data-add-task={column.id}
          onClick={() => beginDraft(column.id, null, 'board')}
        >
          <Plus size={16} aria-hidden="true" /> Добавить задачу
        </button>
      )}
      <TaskArchive column={column} archived={archived} />
    </div>
  );
}

export function PanelSubtasks({ task }) {
  const { beginDraft, draft } = useTasks();
  const editing = draft?.surface === 'panel' && draft.parentId === task.id;
  return (
    <>
      <TaskBranch root={task} surface="panel" />
      {!editing && (
        <button
          type="button"
          className="text-action task-add-subtask"
          onClick={() => beginDraft(task.columnId, task.id, 'panel')}
        >
          <Plus size={16} aria-hidden="true" /> Добавить подзадачу
        </button>
      )}
    </>
  );
}
