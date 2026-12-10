import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DeleteDialog, Dialog } from '../ui/components.jsx';
import { TaskContext } from './context.js';
import { TaskOverlays } from './overlays.jsx';
import { indexTasks, isInsideTask } from './tree.js';
import { useTaskDrag } from './task-drag.js';

export function focusTask(id, surface = 'board') {
  const button = document.querySelector(`[data-task-title="${id}"][data-task-surface="${surface}"]`);
  if (button?.getClientRects().length) {
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function focusAdd(columnId) {
  document.querySelector(`[data-add-task="${columnId}"]`)?.focus({ preventScroll: true });
}

function includesTask(target, id, byId) {
  if (id == null) return false;
  if (target.kind === 'column') return byId.get(id)?.columnId === target.item.id;
  return isInsideTask(id, target.item.id, byId);
}

export function TaskWorkspace({
  board, users, selectedId, openTask, closeTask, registerGuard, revealColumn, mutate, notify, children,
}) {
  const tree = useMemo(() => indexTasks(board.tasks), [board.tasks]);
  const usersById = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [draft, setDraft] = useState(null);
  const [rename, setRename] = useState(null);
  const [overlay, setOverlay] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const discardPanelDraft = useRef(null);
  const trigger = useRef(null);
  const pendingTrigger = useRef(null);
  const previous = useRef({ id: null, columnId: null });
  const liveSelection = useRef(null);
  const dropping = useRef(false);

  const getTask = (id) => tree.active.has(id) ? tree.byId.get(id) : null;
  const selected = getTask(selectedId);

  useLayoutEffect(() => {
    liveSelection.current = { id: selectedId, byId: tree.byId };
    return () => { liveSelection.current = null; };
  }, [selectedId, tree.byId]);

  const expand = useCallback((id) => {
    setCollapsed((old) => {
      if (!old.has(id)) return old;
      const next = new Set(old);
      next.delete(id);
      return next;
    });
  }, []);

  function toggle(id) {
    setCollapsed((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function confirmDiscard(proceed) {
    setConfirmation({ proceed });
  }

  useEffect(() => {
    registerGuard?.((proceed, { discardInPlace = false } = {}) => {
      if (!discardPanelDraft.current) {
        proceed();
        return;
      }
      setConfirmation({ proceed: () => {
        if (discardInPlace) discardPanelDraft.current?.();
        proceed();
      } });
    });
    return () => registerGuard?.(null);
  }, [registerGuard]);

  useEffect(() => {
    const before = previous.current;
    previous.current = { id: selectedId, columnId: selected?.columnId ?? before.columnId };
    if (before.id !== selectedId) {
      const pending = pendingTrigger.current;
      if (pending?.id === selectedId) trigger.current = pending.element;
      pendingTrigger.current = null;
    }
    if (selectedId !== null || before.id === null) return;
    const from = trigger.current;
    trigger.current = null;
    const frame = requestAnimationFrame(() => {
      if (from?.getClientRects().length) from.focus({ preventScroll: true });
      else focusAdd(before.columnId);
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId, selected?.columnId]);

  function open(task, invoker) {
    const boardInvoker = invoker?.closest('[data-board-lanes]') ? invoker : null;
    if (task.id === selectedId && boardInvoker) trigger.current = boardInvoker;
    pendingTrigger.current = boardInvoker ? { id: task.id, element: boardInvoker } : null;
    openTask(task.id, invoker);
  }

  function update(task, patch) {
    return mutate(`/api/tasks/${task.id}`, 'PATCH', patch);
  }

  function quickUpdate(task, patch) {
    return update(task, patch).catch((error) => {
      notify(error.message, {
        error: true, actionLabel: 'Повторить', onAction: () => quickUpdate(task, patch),
      });
    });
  }

  function beginDraft(columnId, parentId, surface) {
    setOverlay(null);
    if (parentId !== null) expand(parentId);
    setDraft({ columnId, parentId, surface });
  }

  function beginRename(task, surface) {
    setOverlay(null);
    setRename({ id: task.id, surface });
  }

  async function create(draftTask, title) {
    const parent = tree.byId.get(draftTask.parentId);
    return mutate('/api/tasks', 'POST', {
      columnId: parent?.columnId ?? draftTask.columnId, parentId: draftTask.parentId, title,
    });
  }

  function focusSoon(id, surface, onlyWhenUnfocused = false) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!onlyWhenUnfocused || document.activeElement === document.body) focusTask(id, surface);
    }));
  }

  async function move(task, position, reportError = true) {
    if (dropping.current) return;
    dropping.current = true;
    try {
      const moved = await mutate(`/api/tasks/${task.id}/move`, 'POST', position);
      for (let id = moved.parentId; id != null; id = tree.byId.get(id)?.parentId) expand(id);
      revealColumn?.(moved.columnId);
      const column = board.columns.find(({ id }) => id === moved.columnId);
      const message = `«${moved.title}» перемещена в «${column?.title ?? 'колонку'}», позиция ${moved.position + 1}`;
      setAnnouncement(message);
      notify(message);
      if (window.innerWidth >= 1024 || selectedId == null) focusSoon(moved.id, 'board');
      else requestAnimationFrame(() => document.querySelector('[data-task-panel-heading]')?.focus());
      return moved;
    } catch (error) {
      if (reportError) {
        notify(error.message, {
          error: true, actionLabel: 'Повторить',
          onAction: () => move(task, position).catch(() => undefined),
        });
      }
      throw error;
    } finally {
      dropping.current = false;
    }
  }

  const drag = useTaskDrag({ tree, expand, move });

  async function restore(task, original = false) {
    try {
      const restored = await mutate(`/api/tasks/${task.id}/restore`, 'POST', { original });
      if (restored.parentId != null) expand(restored.parentId);
      if (original) focusSoon(restored.id, 'board');
      notify('Задача восстановлена');
      return restored;
    } catch (error) {
      notify(error.message, {
        error: true, actionLabel: 'Повторить', onAction: () => restore(task, original),
      });
    }
  }

  async function archive(task, confirmed = false) {
    const closesPanel = selectedId != null && isInsideTask(selectedId, task.id, tree.byId);
    if (closesPanel && discardPanelDraft.current && !confirmed) {
      confirmDiscard(() => archive(task, true));
      return;
    }
    try {
      await mutate(`/api/tasks/${task.id}/archive`, 'POST');
      const current = liveSelection.current;
      if (current?.id != null && isInsideTask(current.id, task.id, current.byId)) {
        discardPanelDraft.current = null;
        closeTask();
      }
      requestAnimationFrame(() => {
        if (liveSelection.current?.id === null) focusAdd(task.columnId);
      });
      notify('Задача в архиве', {
        actionLabel: 'Отменить',
        onAction: () => restore(task, true),
      });
    } catch (error) {
      notify(error.message, {
        error: true, actionLabel: 'Повторить', onAction: () => archive(task, confirmed),
      });
    }
  }

  function duplicate(task, surface) {
    return mutate(`/api/tasks/${task.id}/duplicate`, 'POST').then((copy) => {
      notify('Создана копия задачи');
      if (surface === 'board') focusSoon(copy.id, surface);
    }).catch((error) => {
      notify(error.message, {
        error: true, actionLabel: 'Повторить', onAction: () => duplicate(task, surface),
      });
    });
  }

  async function remove() {
    const { kind, item, anchor } = deleteTarget;
    const deletingColumn = kind === 'column';
    const archiveList = anchor.closest('.task-archive');
    const fromPanel = anchor.closest('.task-panel');
    let nextColumn;
    if (deletingColumn) {
      const index = board.columns.findIndex(column => column.id === item.id);
      nextColumn = board.columns[index - 1] ?? board.columns[index + 1];
    }
    await mutate(`/api/${deletingColumn ? 'columns' : 'tasks'}/${item.id}`, 'DELETE');

    const current = liveSelection.current;
    if (!current) return;
    if (current.id != null && (!current.byId.has(current.id) || includesTask(deleteTarget, current.id, current.byId))) {
      discardPanelDraft.current = null;
      closeTask();
    }
    setDraft((draft) => {
      if (!draft) return draft;
      const removed = draft.parentId === null
        ? deletingColumn && draft.columnId === item.id
        : includesTask(deleteTarget, draft.parentId, tree.byId);
      return removed ? null : draft;
    });
    setRename((rename) => includesTask(deleteTarget, rename?.id, tree.byId) ? null : rename);
    setDeleteTarget(null);
    if (deletingColumn && nextColumn) revealColumn(nextColumn.id);
    requestAnimationFrame(() => {
      if (!liveSelection.current) return;
      if (deletingColumn) {
        const nextActions = document.querySelector(`[data-column-id="${nextColumn?.id}"] .column-actions`);
        (nextActions ?? document.querySelector('.create-column'))?.focus();
      } else if (fromPanel?.isConnected) {
        fromPanel.querySelector('[data-task-panel-heading]')?.focus({ preventScroll: true });
      } else if (archiveList?.isConnected) {
        archiveList.querySelector('.task-archive-toggle')?.focus({ preventScroll: true });
      } else {
        focusAdd(item.columnId);
      }
    });
    notify(deletingColumn ? 'Колонка удалена' : 'Задача удалена');
  }

  const deleteLabel = deleteTarget?.kind === 'column' ? 'Удалить колонку' : 'Удалить задачу';

  const context = {
    board, users, usersById, tree, selected, notify,
    open, closeTask, overlay, setOverlay, update, quickUpdate, archive, restore, duplicate,
    confirmDeleteTask: (task, anchor) => setDeleteTarget({ kind: 'task', item: task, anchor }),
    confirmDeleteColumn: (column, anchor) => setDeleteTarget({ kind: 'column', item: column, anchor }),
    collapsed, toggle, expand, draft, setDraft, beginDraft, create, rename, setRename, beginRename,
    drag, move, focusSoon, discardPanelDraft, confirmDiscard,
  };

  return (
    <TaskContext value={context}>
      {children}
      <TaskOverlays />
      {deleteTarget && (
        <DeleteDialog
          title={`${deleteLabel} «${deleteTarget.item.title}»?`}
          label={deleteLabel}
          onConfirm={remove}
          onClose={() => {
            setDeleteTarget(null);
            requestAnimationFrame(() => deleteTarget.anchor.focus({ preventScroll: true }));
          }}
        >
          <p>{deleteTarget.kind === 'column'
            ? 'Все задачи этой колонки, включая подзадачи и архив, будут удалены без возможности восстановления.'
            : 'Задача, её подзадачи и комментарии будут удалены без возможности восстановления.'}</p>
          {discardPanelDraft.current && includesTask(deleteTarget, selectedId, tree.byId) && (
            <p>Несохранённые изменения в открытой задаче будут потеряны.</p>
          )}
        </DeleteDialog>
      )}
      {confirmation && (
        <Dialog
          title="Закрыть без сохранения?"
          onClose={() => setConfirmation(null)}
          actions={(
            <>
              <button type="button" className="secondary" data-autofocus onClick={() => setConfirmation(null)}>
                Продолжить редактирование
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  setConfirmation(null);
                  confirmation.proceed();
                }}
              >
                Не сохранять
              </button>
            </>
          )}
        >
          <p>Введённый текст будет потерян.</p>
        </Dialog>
      )}
      <span className="sr-only" aria-live="polite">{announcement}</span>
    </TaskContext>
  );
}
