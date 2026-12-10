import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isInsideTask } from './tree.js';

function dropHit(lanes, x, y) {
  const hit = document.elementFromPoint(x, y);
  return hit && lanes.contains(hit) && !hit.closest('[data-task-archive]') ? hit : null;
}

function siblingDestination(target, source, tree) {
  const group = target.parentId === null ? tree.roots.get(target.columnId) : tree.children.get(target.parentId);
  const siblings = (group ?? []).filter(({ id }) => id !== source.id);
  const firstOrdinary = siblings.findIndex(({ pinned }) => !pinned);
  const pinnedCount = firstOrdinary === -1 ? siblings.length : firstOrdinary;
  const index = target.placement === 'last'
    ? siblings.length
    : siblings.findIndex(({ id }) => id === target.relativeId) + Number(target.placement === 'after');
  if (source.pinned ? index <= pinnedCount : index >= pinnedCount) return target;

  const after = source.pinned ? pinnedCount > 0 : pinnedCount === siblings.length;
  const neighbor = siblings[pinnedCount - Number(after)];
  return { ...target, placement: after ? 'after' : 'before', relativeId: neighbor.id };
}

function destination(drag, tree) {
  const { x, y, source, lanes } = drag;
  const hit = dropHit(lanes, x, y);
  if (!hit) return null;
  if (hit.closest('[data-task-drop-marker]')) return drag.visibleTarget;

  const row = hit.closest('[data-task-drop]');
  if (row) {
    const target = tree.byId.get(Number(row.dataset.taskDrop));
    if (!target || isInsideTask(target.id, source.id, tree.byId)) return null;
    const rect = row.getBoundingClientRect();
    const relative = (y - rect.top) / rect.height;
    if (relative >= 0.25 && relative <= 0.75) {
      return { columnId: target.columnId, parentId: target.id, placement: 'last', insideId: target.id };
    }
    return siblingDestination({
      columnId: target.columnId,
      parentId: target.parentId,
      placement: relative < 0.25 ? 'before' : 'after',
      relativeId: target.id,
    }, source, tree);
  }

  const column = hit.closest('.board-column[data-column-id]');
  if (column) {
    return siblingDestination({ columnId: Number(column.dataset.columnId), parentId: null, placement: 'last' }, source, tree);
  }

  // The strip below short stacks belongs to their columns too.
  for (const candidate of lanes.querySelectorAll('.board-column[data-column-id]')) {
    if (!candidate.getClientRects().length) continue;
    const rect = candidate.getBoundingClientRect();
    if (x >= rect.left && x < rect.right && y >= rect.bottom) {
      return siblingDestination({ columnId: Number(candidate.dataset.columnId), parentId: null, placement: 'last' }, source, tree);
    }
  }
  return null;
}

function sameTarget(left, right) {
  return left === right || (left && right && left.columnId === right.columnId
    && left.parentId === right.parentId && left.placement === right.placement
    && left.relativeId === right.relativeId && left.insideId === right.insideId);
}

function edgeDelta(position, start, end) {
  if (position < start || position > end) return 0;
  if (position < start + 32) return -Math.ceil((start + 32 - position) / 2);
  if (position > end - 32) return Math.ceil((position - end + 32) / 2);
  return 0;
}

export function useTaskDrag({ tree, expand, move }) {
  const active = useRef(null);
  const suppressClick = useRef(0);
  const callbacks = useRef({ tree, expand, move });
  const [snapshot, setSnapshot] = useState(null);
  callbacks.current = { tree, expand, move };

  useLayoutEffect(() => {
    const drag = active.current;
    if (drag && snapshot?.sourceId === drag.source.id) drag.visibleTarget = snapshot.target;
  }, [snapshot]);

  function finish(drag, target, clearState = true) {
    if (active.current !== drag) return;
    active.current = null;
    drag.abort.abort();
    if (drag.lanes.hasPointerCapture(drag.pointerId)) drag.lanes.releasePointerCapture(drag.pointerId);
    cancelAnimationFrame(drag.frame);
    clearTimeout(drag.openTimer);
    drag.ghost?.remove();
    drag.body.removeAttribute('data-task-dragging');
    drag.body.removeAttribute('data-task-drop-invalid');
    if (drag.started) {
      if (clearState) setSnapshot(null);
      suppressClick.current = performance.now() + 180;
      if (target) {
        const { insideId, ...position } = target;
        void callbacks.current.move(drag.source, position).catch(() => undefined);
      }
    }
  }

  useEffect(() => () => {
    if (active.current) finish(active.current, null, false);
  }, []);

  function start(event, source) {
    if (active.current || !event.isPrimary || event.button !== 0 || window.innerWidth < 768) return;
    const handle = event.target.closest('[data-task-grip]');
    if (event.pointerType === 'touch' && !handle) return;
    if (!handle && (event.target.closest('button, a, input, select, textarea, [contenteditable]')
      || event.target.closest('[data-task-drop]') !== event.currentTarget)) return;

    const entry = event.currentTarget.closest('[data-task-entry]');
    const lanes = entry?.closest('[data-board-lanes]');
    if (!lanes) return;
    const rect = entry.getBoundingClientRect();
    const drag = {
      source, entry, lanes, rect,
      pointerId: event.pointerId, initialX: event.clientX, initialY: event.clientY,
      x: event.clientX, y: event.clientY,
      moved: false, target: null, visibleTarget: null, body: document.body, abort: new AbortController(),
    };
    active.current = drag;
    const { signal } = drag.abort;

    function snapshotDrag() {
      setSnapshot({ sourceId: source.id, height: rect.height, target: drag.target });
    }

    function startDrag() {
      drag.started = true;
      const ghost = entry.cloneNode(true);
      for (const element of ghost.querySelectorAll('[id]')) element.removeAttribute('id');
      ghost.removeAttribute('id');
      ghost.classList.add('task-drag-ghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      ghost.style.width = `${rect.width}px`;
      drag.ghost = ghost;
      document.body.append(ghost);
      lanes.setPointerCapture(drag.pointerId);
      drag.body.setAttribute('data-task-dragging', '');
      snapshotDrag();
      drag.frame = requestAnimationFrame(tick);
    }

    function tick() {
      const strip = lanes.getBoundingClientRect();
      const horizontal = edgeDelta(drag.x, strip.left, strip.right);
      const vertical = edgeDelta(drag.y, 0, window.innerHeight);
      if (horizontal) lanes.scrollLeft += horizontal;
      if (vertical) window.scrollBy(0, vertical);
      if (drag.moved || horizontal || vertical) {
        drag.moved = false;
        const x = drag.x - drag.initialX + rect.left;
        const y = drag.y - drag.initialY + rect.top;
        drag.ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        const target = destination(drag, callbacks.current.tree);
        if (!sameTarget(drag.target, target)) {
          drag.target = target;
          drag.body.toggleAttribute('data-task-drop-invalid', !target);
          clearTimeout(drag.openTimer);
          if (target?.insideId) {
            drag.openTimer = setTimeout(() => callbacks.current.expand(target.insideId), 450);
          }
          snapshotDrag();
        }
      }
      drag.frame = requestAnimationFrame(tick);
    }

    window.addEventListener('pointermove', (pointer) => {
      if (pointer.pointerId !== drag.pointerId) return;
      drag.moved ||= drag.x !== pointer.clientX || drag.y !== pointer.clientY;
      drag.x = pointer.clientX;
      drag.y = pointer.clientY;
      if (!drag.started && Math.hypot(drag.x - drag.initialX, drag.y - drag.initialY) >= 5) startDrag();
      if (drag.started && pointer.cancelable) pointer.preventDefault();
    }, { signal, passive: false });
    window.addEventListener('pointerup', (pointer) => {
      if (pointer.pointerId !== drag.pointerId) return;
      const hit = dropHit(lanes, pointer.clientX, pointer.clientY);
      finish(drag, hit ? drag.visibleTarget : null);
    }, { signal });
    window.addEventListener('pointercancel', (pointer) => {
      if (pointer.pointerId === drag.pointerId) finish(drag, null);
    }, { signal });
    lanes.addEventListener('lostpointercapture', (pointer) => {
      if (pointer.pointerId === drag.pointerId) finish(drag, null);
    }, { signal });
    window.addEventListener('blur', () => finish(drag, null), { signal });
    window.addEventListener('keydown', (key) => {
      if (key.key !== 'Escape' || !drag.started) return;
      key.preventDefault();
      key.stopImmediatePropagation();
      finish(drag, null);
    }, { signal, capture: true });
  }

  function cancelClick(event) {
    if (performance.now() > suppressClick.current) return false;
    suppressClick.current = 0;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  return { start, cancelClick, snapshot };
}
