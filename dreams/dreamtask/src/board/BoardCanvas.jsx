import React, { useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Ellipsis, GripVertical, Palette, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTasks } from '../tasks/context.js'
import { TaskList } from '../tasks/index.jsx'
import { ColorMenu, IconButton, InlineInput, MenuItem, Popover, colorToken } from '../ui/components.jsx'
import { useColumnDrag } from './useColumnDrag.js'

export function BoardCanvas({ board, rename, setRename, onRename, columnId, revealColumn, mutate, notify }) {
  const { confirmDeleteColumn } = useTasks()
  const [creating, setCreating] = useState(false)
  const [columnRename, setColumnRename] = useState(null)
  const [menu, setMenu] = useState(null)
  const [picker, setPicker] = useState(null)
  const laneRef = useRef(null)
  const titleRef = useRef(null)
  const movingColumn = useRef(false)
  const columns = board.columns
  const currentColumn = columns.find(column => column.id === columnId) ?? columns[0]
  const counts = useMemo(() => {
    const totals = new Map()
    for (const task of board.tasks) {
      if (task.parentId === null && task.archivedAt === null) totals.set(task.columnId, (totals.get(task.columnId) ?? 0) + 1)
    }
    return totals
  }, [board.tasks])

  async function moveColumn(column, position, focus) {
    if (movingColumn.current) return
    movingColumn.current = true
    try {
      await mutate(`/api/columns/${column.id}`, 'PATCH', { position })
      notify(`Колонка «${column.title}» перемещена на позицию ${position + 1}`)
      requestAnimationFrame(() => { if (focus?.isConnected) focus.focus({ preventScroll: true }) })
    } catch (error) {
      notify(error.message, { error: true, actionLabel: 'Повторить', onAction: () => moveColumn(column, position, focus) })
    } finally {
      movingColumn.current = false
    }
  }

  const drag = useColumnDrag(laneRef, moveColumn)
  const marker = drag.snapshot
  const markerPosition = marker?.target !== null && marker?.target !== undefined && marker.target !== marker.origin
    ? marker.target + (marker.target > marker.origin ? 1 : 0)
    : null

  function openMenu(column, anchor) {
    setPicker(null)
    setMenu(menu?.anchor === anchor ? null : { type: 'actions', id: column.id, anchor })
  }

  function cancelTitle() {
    setRename(false)
    requestAnimationFrame(() => { if (document.activeElement === document.body) titleRef.current?.focus() })
  }

  function endColumnRename(id) {
    setColumnRename(null)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.querySelector(`[data-column-title="${id}"]`)?.focus()
    })
  }

  function startColumn() {
    if (creating) {
      laneRef.current.querySelector('.column-creation input')?.focus()
      return
    }
    setCreating(true)
    requestAnimationFrame(() => laneRef.current?.querySelector('.column-creation')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }

  function cancelColumn() {
    setCreating(false)
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      const candidates = document.querySelectorAll('.mobile-create-column, .create-column')
      Array.from(candidates).find(button => button.getClientRects().length)?.focus()
    })
  }

  async function saveColor(id, color) {
    try {
      await mutate(`/api/columns/${id}`, 'PATCH', { color })
    } catch (error) {
      notify(error.message, { error: true, actionLabel: 'Повторить', onAction: () => saveColor(id, color) })
    }
  }

  const columnSections = columns.flatMap((column, index) => {
    const isOrigin = marker?.id === column.id
    const states = [
      column.id === currentColumn?.id ? 'is-mobile-current' : '',
      isOrigin ? 'is-dragging' : '',
      isOrigin && markerPosition !== null ? 'is-dragging-away' : '',
    ].join(' ')
    const section = (
      <section key={column.id} className={`board-column ${states}`} data-column-id={column.id} aria-label={column.title}>
        <div className="column-heading">
          <IconButton
            label={`Переместить колонку «${column.title}»`}
            className="column-grip"
            aria-haspopup="menu"
            onPointerDown={event => drag.start(event, column, index)}
            onClick={event => {
              if (!drag.clickWasDrag(event)) openMenu(column, event.currentTarget)
            }}
          >
            <GripVertical size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
          <span className="column-color" style={{ background: `var(--dot-${colorToken(column.color)})` }} aria-hidden="true" />
          <h2 className="column-name">
            {columnRename === column.id ? (
              <InlineInput
                label="Название колонки"
                initialValue={column.title}
                maxLength={300}
                onSave={title => mutate(`/api/columns/${column.id}`, 'PATCH', { title })}
                onCancel={() => endColumnRename(column.id)}
                onComplete={() => endColumnRename(column.id)}
              />
            ) : (
              <button
                type="button"
                className="rename-title"
                title={column.title}
                data-column-title={column.id}
                onClick={() => setColumnRename(column.id)}
              >
                <span>{column.title}</span>
              </button>
            )}
          </h2>
          <small className="column-count" aria-hidden="true">{counts.get(column.id) ?? 0}</small>
          <IconButton
            className="column-actions"
            label={`Действия колонки «${column.title}»`}
            aria-haspopup="menu"
            aria-expanded={menu?.type === 'actions' && menu.id === column.id || picker?.id === column.id}
            onClick={event => openMenu(column, event.currentTarget)}
          >
            <Ellipsis size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        </div>
        <TaskList column={column} />
      </section>
    )
    return markerPosition === index ? [<ColumnMarker key="marker" marker={marker} />, section] : [section]
  })

  const menuIndex = columns.findIndex(column => column.id === menu?.id)
  const menuColumn = columns[menuIndex]
  const pickerColumn = columns.find(column => column.id === picker?.id)

  return (
    <main className="board-surface" id="main-content" tabIndex={-1}>
      <div className="board-panel" id="board-panel" role="tabpanel" aria-labelledby={`board-tab-${board.id}`}>
        <div className="board-heading">
          <h1>
            {rename ? (
              <InlineInput
                label="Название доски"
                initialValue={board.title}
                maxLength={300}
                onSave={onRename}
                onCancel={cancelTitle}
                onComplete={cancelTitle}
              />
            ) : (
              <button type="button" className="rename-title" ref={titleRef} onClick={() => setRename(true)}>
                {board.title}
              </button>
            )}
          </h1>
        </div>
        {currentColumn && !creating && (
          <div className="mobile-column-picker">
            <button
              type="button"
              className="secondary mobile-column-select"
              aria-haspopup="menu"
              aria-expanded={menu?.type === 'mobile'}
              aria-label={`Колонка: ${currentColumn.title}`}
              onClick={event => setMenu(menu?.type === 'mobile' ? null : { type: 'mobile', anchor: event.currentTarget })}
            >
              <span>{currentColumn.title}</span>
              <ChevronDown size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
            </button>
            <IconButton label="Создать колонку" className="mobile-create-column" onClick={startColumn}>
              <Plus size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          </div>
        )}
        <div className="board-lanes" data-board-lanes="" ref={laneRef} data-column-drag={Boolean(marker) || undefined}>
          {columnSections}
          {markerPosition === columns.length && <ColumnMarker marker={marker} />}
          {creating ? (
            <div className="board-column column-creation">
              <InlineInput
                label="Название колонки"
                maxLength={300}
                onSave={title => mutate(`/api/boards/${board.id}/columns`, 'POST', { title })}
                onCancel={cancelColumn}
                onComplete={column => {
                  setCreating(false)
                  revealColumn(column.id)
                  requestAnimationFrame(() => {
                    const add = document.querySelector(`[data-add-task="${column.id}"]`)
                    add?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                    add?.focus({ preventScroll: true })
                  })
                }}
              />
            </div>
          ) : (
            <button type="button" className={`text-action create-column ${currentColumn ? 'create-column--tail' : ''}`} onClick={startColumn}>
              <Plus size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
              Создать колонку
            </button>
          )}
        </div>
      </div>
      {menu?.type === 'mobile' && (
        <Popover anchor={menu.anchor} label="Колонки" align="left" width={Math.max(192, menu.anchor.offsetWidth)} onClose={() => setMenu(null)}>
          {columns.map(column => (
            <MenuItem
              key={column.id}
              role="menuitemradio"
              aria-checked={column.id === currentColumn.id}
              onClick={() => {
                setMenu(null)
                revealColumn(column.id)
                menu.anchor.focus({ preventScroll: true })
              }}
            >
              {column.title}
              {column.id === currentColumn.id && <Check className="menu-indicator" size={14} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />}
            </MenuItem>
          ))}
        </Popover>
      )}
      {menu?.type === 'actions' && menuColumn && (
        <Popover anchor={menu.anchor} label={`Действия колонки «${menuColumn.title}»`} width={208} onClose={() => setMenu(null)}>
          <MenuItem icon={Pencil} onClick={() => { setMenu(null); setColumnRename(menuColumn.id) }}>Переименовать</MenuItem>
          <MenuItem icon={ArrowLeft} disabled={menuIndex === 0} onClick={() => {
            setMenu(null)
            void moveColumn(menuColumn, menuIndex - 1, menu.anchor)
          }}>Переместить влево</MenuItem>
          <MenuItem icon={ArrowRight} disabled={menuIndex === columns.length - 1} onClick={() => {
            setMenu(null)
            void moveColumn(menuColumn, menuIndex + 1, menu.anchor)
          }}>Переместить вправо</MenuItem>
          <MenuItem icon={Palette} onClick={() => { setPicker(menu); setMenu(null) }}>Цвет</MenuItem>
          <div className="menu-separator" role="separator" />
          <MenuItem danger icon={Trash2} onClick={() => {
            setMenu(null)
            confirmDeleteColumn(menuColumn, menu.anchor)
          }}>Удалить колонку</MenuItem>
        </Popover>
      )}
      {picker && pickerColumn && (
        <ColorMenu
          anchor={picker.anchor}
          value={pickerColumn.color}
          onSelect={color => saveColor(pickerColumn.id, color)}
          onClose={() => setPicker(null)}
        />
      )}
    </main>
  )
}

function ColumnMarker({ marker }) {
  return (
    <div
      className="column-drop-marker"
      data-column-drop-marker=""
      aria-hidden="true"
      style={{ inlineSize: marker.width, blockSize: Math.max(92, marker.height) }}
    />
  )
}
