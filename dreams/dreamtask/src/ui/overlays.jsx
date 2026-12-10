import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { ErrorNotice, MenuItem, PendingMark } from './controls.jsx'

const compactPicker = '(max-width: 767px), (pointer: coarse)'
const menuSelector = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'
const focusSelector = 'input:not([type="hidden"]):enabled, textarea:enabled, select:enabled, button:enabled, a[href], [tabindex="0"]'
const popupEvent = 'dreamtask:popover-open'
const edge = 12
const gap = 6

function sizeValue(width) {
  return typeof width === 'number' ? `${width}px` : width
}

function ModalSurface({ className, children, onClose, anchor, initialFocus, ...props }) {
  const ref = useRef(null)
  const clickedBackdrop = useRef(false)

  useLayoutEffect(() => {
    const node = ref.current
    node.showModal()
    const first = typeof initialFocus === 'string'
      ? node.querySelector(initialFocus)
      : node.querySelector('[data-autofocus]') ?? node.querySelector(focusSelector)
    if (initialFocus !== false) first?.focus({ preventScroll: true })
    return () => {
      node.close()
      if (anchor?.isConnected && document.activeElement === document.body) anchor.focus({ preventScroll: true })
    }
  }, [anchor, initialFocus])

  return createPortal(
    <dialog
      {...props}
      ref={ref}
      className={className}
      onCancel={event => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onPointerDown={event => {
        clickedBackdrop.current = event.target === event.currentTarget
      }}
      onClick={event => {
        if (clickedBackdrop.current && event.target === event.currentTarget) {
          const box = event.currentTarget.getBoundingClientRect()
          if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose()
        }
        clickedBackdrop.current = false
      }}
    >
      {children}
    </dialog>,
    document.body,
  )
}

export function Dialog({ title, onClose, children, actions, width, className = '', style, initialFocus, ...props }) {
  const titleId = useId()
  return (
    <ModalSurface
      {...props}
      className={`ui-dialog ${className}`}
      aria-labelledby={titleId}
      onClose={onClose}
      initialFocus={initialFocus}
      style={{ '--dialog-width': sizeValue(width), ...style }}
    >
      <h2 id={titleId}>{title}</h2>
      <div className="ui-dialog-body">{children}</div>
      {actions && <div className="ui-dialog-actions">{actions}</div>}
    </ModalSurface>
  )
}

export function DeleteDialog({ title, label, onClose, onConfirm, children }) {
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  function close() {
    if (!busy.current) onClose()
  }

  async function remove() {
    if (busy.current) return
    busy.current = true
    setPending(true)
    setError(null)
    try {
      await onConfirm()
    } catch (failure) {
      setError(failure)
      setPending(false)
      busy.current = false
    }
  }

  return (
    <Dialog
      title={title}
      onClose={close}
      aria-busy={pending || undefined}
      actions={(
        <>
          <button type="button" className="secondary" data-autofocus onClick={close} disabled={pending}>Отмена</button>
          <button type="button" className="danger" onClick={remove} disabled={pending}><PendingMark pending={pending} /> {label}</button>
        </>
      )}
    >
      {children}
      {error && <ErrorNotice>{error.message}</ErrorNotice>}
    </Dialog>
  )
}

function enabledMenuItems(element) {
  return [...element.querySelectorAll(menuSelector)].filter(item => !item.disabled && item.getClientRects().length)
}

function useBelowPickerViewport() {
  const [compact, setCompact] = useState(() => matchMedia(compactPicker).matches)
  useEffect(() => {
    const media = matchMedia(compactPicker)
    const update = () => setCompact(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return compact
}

function positionPopup(element, anchor, align) {
  const box = anchor.getBoundingClientRect()
  const viewport = window.visualViewport
  const viewportX = viewport?.offsetLeft ?? 0
  const viewportY = viewport?.offsetTop ?? 0
  const maxX = viewportX + (viewport?.width ?? window.innerWidth)
  const maxY = viewportY + (viewport?.height ?? window.innerHeight)
  if (box.bottom <= viewportY || box.top >= maxY || box.right <= viewportX || box.left >= maxX) return false

  const width = element.offsetWidth
  const below = Math.max(0, maxY - box.bottom - gap - edge)
  const above = Math.max(0, box.top - viewportY - gap - edge)
  const contentHeight = element.scrollHeight + 2
  const placeAbove = contentHeight > below && above > below
  const height = Math.min(contentHeight, Math.max(0, placeAbove ? above : below))
  const left = align === 'left' ? box.left : box.right - width

  element.style.left = `${Math.max(viewportX + edge, Math.min(left, maxX - width - edge))}px`
  element.style.top = `${placeAbove ? box.top - gap - height : box.bottom + gap}px`
  element.style.maxHeight = `${height}px`
  element.dataset.placed = placeAbove ? 'above' : 'below'
  return true
}

function AnchoredPopup({ anchor, label, kind, align, onClose, width, initialFocus, children, className = '', style, ...props }) {
  const elementRef = useRef(null)
  const closeRef = useRef(onClose)
  const menu = kind === 'menu'
  useLayoutEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useLayoutEffect(() => {
    const popup = elementRef.current
    let frame
    const close = (restoreFocus = false) => {
      if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true })
      closeRef.current()
    }
    const place = () => {
      if (!anchor.isConnected || !anchor.getClientRects().length || !positionPopup(popup, anchor, align)) close()
    }
    const onGeometryChange = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(place)
    }
    const outside = event => {
      if (!popup.contains(event.target) && !anchor.contains(event.target)) close()
    }
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        close(true)
        return
      }
      if (!menu || !popup.contains(event.target)) return
      if (event.key === 'Tab') {
        close(true)
        return
      }
      const buttons = enabledMenuItems(popup)
      const current = buttons.indexOf(document.activeElement)
      let index
      switch (event.key) {
        case 'ArrowDown': index = (current + 1) % buttons.length; break
        case 'ArrowUp': index = (Math.max(0, current) + buttons.length - 1) % buttons.length; break
        case 'Home': index = 0; break
        case 'End': index = buttons.length - 1; break
        default: return
      }
      event.preventDefault()
      buttons[index]?.focus()
    }

    place()
    if (initialFocus !== false) {
      const first = typeof initialFocus === 'string'
        ? popup.querySelector(initialFocus)
        : menu ? enabledMenuItems(popup)[0] : popup.querySelector('[data-autofocus]') ?? popup.querySelector(focusSelector)
      first?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onGeometryChange, { capture: true, passive: true })
    window.addEventListener('resize', onGeometryChange)
    window.visualViewport?.addEventListener('resize', onGeometryChange)
    window.visualViewport?.addEventListener('scroll', onGeometryChange)
    const size = new ResizeObserver(onGeometryChange)
    size.observe(anchor)
    size.observe(popup)
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) close()
    })
    visibility.observe(anchor)
    return () => {
      cancelAnimationFrame(frame)
      size.disconnect()
      visibility.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onGeometryChange, true)
      window.removeEventListener('resize', onGeometryChange)
      window.visualViewport?.removeEventListener('resize', onGeometryChange)
      window.visualViewport?.removeEventListener('scroll', onGeometryChange)
    }
  }, [anchor, align, menu, initialFocus])

  return createPortal(
    <div
      {...props}
      ref={elementRef}
      role={menu ? 'menu' : 'dialog'}
      aria-label={label}
      className={`ui-popover ${className}`}
      style={{ inlineSize: sizeValue(width) ?? '192px', ...style }}
    >
      {children}
    </div>,
    anchor.closest('dialog[open]') ?? document.body,
  )
}

export function Popover({ anchor, label, kind = 'menu', align = 'right', onClose, children, width, initialFocus, modalClassName = '', ...props }) {
  const compact = useBelowPickerViewport()
  const token = useId()
  const closeRef = useRef(onClose)
  useLayoutEffect(() => {
    closeRef.current = onClose
  }, [onClose])
  useLayoutEffect(() => {
    if (!anchor) return undefined
    const closePrevious = event => {
      if (event.detail !== token) closeRef.current()
    }
    document.dispatchEvent(new CustomEvent(popupEvent, { detail: token }))
    document.addEventListener(popupEvent, closePrevious)
    return () => document.removeEventListener(popupEvent, closePrevious)
  }, [anchor, token])

  if (!anchor) return null
  if (kind === 'picker' && compact) {
    return (
      <ModalSurface
        className={`ui-sheet ${modalClassName} ${props.className ?? ''}`}
        style={props.style}
        aria-label={label}
        onClose={onClose}
        anchor={anchor}
        initialFocus={initialFocus}
      >
        {children}
      </ModalSurface>
    )
  }
  return <AnchoredPopup {...props} anchor={anchor} label={label} kind={kind} align={align} onClose={onClose} width={width} initialFocus={initialFocus}>{children}</AnchoredPopup>
}

export function colorToken(color) {
  if (color === 'purple') return 'violet'
  if (color === 'pink') return 'rose'
  return color ?? 'none'
}

const colors = [
  [null, 'Без цвета'],
  ['purple', 'Фиолетовый'],
  ['blue', 'Синий'],
  ['amber', 'Янтарный'],
  ['green', 'Зелёный'],
  ['pink', 'Розовый'],
  ['peach', 'Персиковый'],
]

export function ColorMenu({ anchor, value, onSelect, onClose }) {
  return (
    <Popover anchor={anchor} label="Цвет" width={192} onClose={onClose}>
      {colors.map(([color, label]) => {
        const selected = (value ?? null) === color
        return (
          <MenuItem
            key={label}
            role="menuitemradio"
            aria-checked={selected}
            onClick={() => {
              onClose()
              if (anchor.isConnected) anchor.focus({ preventScroll: true })
              if (!selected) onSelect(color)
            }}
          >
            <span className="color-chip" data-none={!color || undefined} style={{ background: color ? `var(--dot-${colorToken(color)})` : undefined }} aria-hidden="true" />
            <span>{label}</span>
            {selected && <Check className="menu-indicator" size={14} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />}
          </MenuItem>
        )
      })}
    </Popover>
  )
}
