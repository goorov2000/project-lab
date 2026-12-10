import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const dragThreshold = 5
const edgeThreshold = 32
const maxScroll = 16

function dragGhost(column, box) {
  const view = column.cloneNode(true)
  view.removeAttribute('id')
  view.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'))
  view.className = 'board-column column-ghost'
  view.inert = true
  view.setAttribute('aria-hidden', 'true')
  view.style.inlineSize = `${box.width}px`
  document.body.append(view)
  return view
}

function isInLane(x, y, box) {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

function positionFor(drag, laneBox) {
  const { x, y, lane, centers, origin } = drag
  if (!isInLane(x, y, laneBox)) return null
  const contentX = x - laneBox.left + lane.scrollLeft
  const edgeIndex = centers.findIndex(center => contentX < center)
  const slot = edgeIndex === -1 ? centers.length : edgeIndex
  return slot > origin ? slot - 1 : slot
}

function scrollDirection(x, box) {
  if (x >= box.left && x < box.left + edgeThreshold) {
    return -maxScroll * (1 - (x - box.left) / edgeThreshold)
  }
  if (x <= box.right && x > box.right - edgeThreshold) {
    return maxScroll * (1 - (box.right - x) / edgeThreshold)
  }
  return 0
}

export function useColumnDrag(laneRef, onMove) {
  const [snapshot, setSnapshot] = useState(null)
  const dragging = useRef(null)
  const ignoredClick = useRef(false)
  const callback = useRef(onMove)

  useEffect(() => { callback.current = onMove }, [onMove])
  useEffect(() => () => dragging.current?.end(false, false), [])
  useLayoutEffect(() => {
    const drag = dragging.current
    if (drag && snapshot?.id === drag.id) drag.visibleTarget = snapshot.target
  }, [snapshot])

  function start(event, column, origin) {
    if (event.button !== 0 || !event.isPrimary || dragging.current) return
    const handle = event.currentTarget
    const element = handle.closest('.board-column')
    const lane = laneRef.current
    if (!lane || !element) return
    ignoredClick.current = false

    const box = element.getBoundingClientRect()
    const laneBox = lane.getBoundingClientRect()
    const centers = [...lane.querySelectorAll(':scope > [data-column-id]')].map(node => {
      const area = node.getBoundingClientRect()
      return area.left + area.width / 2 - laneBox.left + lane.scrollLeft
    })
    const drag = {
      id: column.id,
      origin,
      lane,
      centers,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      offsetX: event.clientX - box.left,
      offsetY: event.clientY - box.top,
      pointerId: event.pointerId,
      ghost: null,
      target: null,
      visibleTarget: null,
      frame: null,
    }

    function track() {
      if (!drag.ghost) return
      drag.ghost.style.transform = `translate3d(${drag.x - drag.offsetX}px, ${drag.y - drag.offsetY}px, 0)`
      const bounds = lane.getBoundingClientRect()
      const current = positionFor(drag, bounds)
      if (current !== drag.target) {
        drag.target = current
        setSnapshot({ id: drag.id, origin, target: current, width: box.width, height: box.height })
      }
      if (drag.y >= bounds.top && drag.y <= bounds.bottom) lane.scrollLeft += scrollDirection(drag.x, bounds)
      drag.frame = requestAnimationFrame(track)
    }

    function move(next) {
      if (next.pointerId !== drag.pointerId) return
      drag.x = next.clientX
      drag.y = next.clientY
      if (drag.ghost || Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < dragThreshold) return
      ignoredClick.current = true
      drag.ghost = dragGhost(element, box)
      setSnapshot({ id: drag.id, origin, target: null, width: box.width, height: box.height })
      track()
    }

    function end(commit, update = true) {
      const target = drag.visibleTarget
      dragging.current = null
      cancelAnimationFrame(drag.frame)
      drag.ghost?.remove()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
      handle.removeEventListener('lostpointercapture', cancel)
      if (handle.hasPointerCapture(drag.pointerId)) handle.releasePointerCapture(drag.pointerId)
      if (update) setSnapshot(null)
      if (commit && typeof target === 'number' && target !== origin) callback.current(column, target, handle)
    }

    function release(next) {
      if (next.pointerId !== drag.pointerId) return
      end(isInLane(next.clientX, next.clientY, lane.getBoundingClientRect()))
    }
    function cancel() { end(false) }
    function key(next) {
      if (next.key !== 'Escape') return
      next.preventDefault()
      next.stopPropagation()
      cancel()
      handle.focus({ preventScroll: true })
    }

    drag.end = end
    dragging.current = drag
    handle.setPointerCapture(event.pointerId)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
    handle.addEventListener('lostpointercapture', cancel)
  }

  return {
    snapshot,
    start,
    clickWasDrag: event => {
      const result = event.detail !== 0 && ignoredClick.current
      ignoredClick.current = false
      return result
    },
  }
}
