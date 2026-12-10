import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Copy, Ellipsis, LayoutGrid, Pencil, Plus, Trash2, X } from 'lucide-react'
import { TaskPanel, TaskWorkspace } from '../tasks/index.jsx'
import { DeleteDialog, ErrorNotice, IconButton, InlineInput, MenuItem, PendingMark, Popover } from '../ui/components.jsx'
import { Header, LoadingIndicator, SkipLink } from '../ui/chrome.jsx'
import { BoardCanvas } from './BoardCanvas.jsx'
import './board.css'

const tabId = id => `board-tab-${id}`

function focusTab(id) {
  requestAnimationFrame(() => {
    const tab = document.getElementById(tabId(id))
    tab?.focus({ preventScroll: true })
    tab?.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}

export function BoardScreen({ workspace, header, assignees, notify, runGuard, registerGuard }) {
  const { activeId, board, boards, openBoards, boardError, listError, mutate } = workspace
  const active = boards?.find(item => item.id === activeId)
  const [draft, setDraft] = useState(false)
  const [renameId, setRenameId] = useState(null)
  const [selection, setSelection] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [columnId, setColumnId] = useState(null)
  const [writing, setWriting] = useState(false)
  const actionPending = useRef(false)
  const selectedId = selection?.boardId === activeId ? selection.id : null

  const revealColumn = useCallback(id => setColumnId(id), [])
  const openTask = useCallback(id => {
    if (selectedId !== id) runGuard(() => setSelection({ id, boardId: activeId }))
  }, [activeId, runGuard, selectedId])
  const closeTask = useCallback(() => runGuard(() => setSelection(null)), [runGuard])

  function activate(id, focus) {
    if (actionPending.current) return
    if (id === activeId) {
      if (focus) focusTab(id)
      return
    }
    runGuard(() => {
      setSelection(null)
      setRenameId(null)
      workspace.openBoard(id)
      if (focus) focusTab(id)
    })
  }

  function closeTab(id) {
    if (actionPending.current) return
    function close() {
      const nextId = workspace.closeBoard(id)
      if (nextId !== null) focusTab(nextId)
      else requestAnimationFrame(() => document.querySelector('.board-list')?.focus())
    }
    if (id !== activeId) {
      close()
      return
    }
    runGuard(() => {
      setSelection(null)
      setRenameId(null)
      close()
    })
  }

  function beginDraft() {
    if (draft) {
      document.querySelector('.board-new-tab input')?.focus()
      return
    }
    runGuard(() => {
      setSelection(null)
      setDraft(true)
    })
  }

  function endDraft() {
    setDraft(false)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.querySelector('.board-plus')?.focus()
    })
  }

  async function duplicate(id) {
    if (actionPending.current) return
    actionPending.current = true
    setWriting(true)
    try {
      const result = await workspace.duplicateBoard(id)
      setSelection(null)
      setRenameId(null)
      focusTab(result.id)
      notify('Доска продублирована')
    } catch (error) {
      notify(error.message, { error: true, actionLabel: 'Повторить', onAction: () => duplicate(id) })
    } finally {
      actionPending.current = false
      setWriting(false)
    }
  }

  async function remove() {
    const nextId = await workspace.deleteBoard(deleteTarget.id)
    setDeleteTarget(null)
    setSelection(current => current?.boardId === deleteTarget.id ? null : current)
    setRenameId(current => current === deleteTarget.id ? null : current)
    if (nextId !== null) focusTab(nextId)
    else requestAnimationFrame(() => document.querySelector('.board-plus')?.focus())
    notify('Доска удалена')
  }

  return (
    <>
      <SkipLink>К доске</SkipLink>
      <Header {...header} mode="board">
        <BoardTabs
          boards={boards ?? []}
          openBoards={openBoards ?? []}
          active={active}
          activate={activate}
          closeTab={closeTab}
          draft={draft}
          beginDraft={beginDraft}
          endDraft={endDraft}
          createBoard={workspace.createBoard}
          onRename={id => setRenameId(id)}
          onDuplicate={id => runGuard(() => { void duplicate(id) })}
          onDelete={(item, anchor) => runGuard(() => setDeleteTarget({ ...item, anchor }))}
          writing={writing}
        />
      </Header>
      {board ? (
        <TaskWorkspace
          key={board.id}
          board={board}
          users={assignees}
          selectedId={selectedId}
          openTask={openTask}
          closeTask={closeTask}
          registerGuard={registerGuard}
          revealColumn={revealColumn}
          mutate={mutate}
          notify={notify}
        >
          <div className={`workspace-grid ${selectedId !== null ? 'workspace-grid--panel' : ''}`}>
            <BoardCanvas
              board={board}
              columnId={columnId}
              revealColumn={revealColumn}
              rename={renameId === board.id}
              setRename={state => setRenameId(state ? board.id : null)}
              onRename={title => workspace.renameBoard(board.id, title)}
              mutate={mutate}
              notify={notify}
            />
            <TaskPanel />
          </div>
        </TaskWorkspace>
      ) : (
        <main className="board-surface" id="main-content" tabIndex={-1}>
          {listError ? (
            <div className="board-empty"><ErrorNotice onRetry={workspace.readBoards}>Не удалось загрузить список досок</ErrorNotice></div>
          ) : boardError ? (
            <div className="board-empty"><ErrorNotice onRetry={workspace.retryBoard}>Не удалось загрузить доску</ErrorNotice></div>
          ) : boards?.length === 0 ? (
            <div className="board-empty">
              <h1 className="page-title">Нет досок</h1>
              <button type="button" className="primary" onClick={beginDraft}>
                <Plus size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
                Создать доску
              </button>
            </div>
          ) : boards && !active ? (
            <div className="board-empty"><h1 className="page-title">Нет открытых досок</h1></div>
          ) : <BoardLoading title={active?.title} labelledBy={active ? tabId(active.id) : undefined} />}
        </main>
      )}
      {deleteTarget && (
        <DeleteDialog
          title={`Удалить доску «${deleteTarget.title}»?`}
          label="Удалить доску"
          onConfirm={remove}
          onClose={() => {
            setDeleteTarget(null)
            requestAnimationFrame(() => deleteTarget.anchor?.focus({ preventScroll: true }))
          }}
        >
          <p>Задачи и колонки этой доски будут удалены.</p>
        </DeleteDialog>
      )}
    </>
  )
}

function BoardTabs({ boards, openBoards, active, activate, closeTab, draft, beginDraft, endDraft, createBoard, onRename, onDuplicate, onDelete, writing }) {
  const [menuAnchor, setMenuAnchor] = useState(null)
  const [listAnchor, setListAnchor] = useState(null)
  const [titleTip, setTitleTip] = useState(null)
  const draftRef = useRef(null)

  useEffect(() => {
    if (active) document.getElementById(tabId(active.id))?.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    setTitleTip(null)
  }, [active?.id])

  useEffect(() => {
    if (draft) draftRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [draft])

  function tabKey(event, index) {
    let next
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % openBoards.length; break
      case 'ArrowLeft': next = (index + openBoards.length - 1) % openBoards.length; break
      case 'Home': next = 0; break
      case 'End': next = openBoards.length - 1; break
      case 'Delete':
        event.preventDefault()
        closeTab(openBoards[index].id)
        return
      default: return
    }
    event.preventDefault()
    activate(openBoards[next].id, true)
  }

  function showTitle(event, item) {
    const text = event.currentTarget.lastElementChild
    if (!text || text.scrollWidth <= text.clientWidth) return
    const box = event.currentTarget.getBoundingClientRect()
    setTitleTip({ id: item.id, title: item.title, top: box.bottom + 5, left: Math.max(12, Math.min(box.left, window.innerWidth - 252)) })
  }

  return (
    <div className="board-navigation">
      {boards.length > 0 && (
        <IconButton
          className="board-list"
          label="Все доски"
          aria-haspopup="menu"
          aria-expanded={Boolean(listAnchor)}
          disabled={writing}
          onClick={event => setListAnchor(listAnchor ? null : event.currentTarget)}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </IconButton>
      )}
      <div className="board-tab-scroll" onScroll={() => titleTip && setTitleTip(null)}>
        {openBoards.length > 0 && (
          <div className="board-tabs" role="tablist" aria-label="Доски">
            {openBoards.map((item, index) => (
              <div className="board-tab-frame" role="presentation" key={item.id} data-active={item.id === active?.id || undefined}>
                <button
                  type="button"
                  role="tab"
                  id={tabId(item.id)}
                  className="board-tab"
                  title={item.title}
                  aria-selected={item.id === active?.id}
                  aria-controls={item.id === active?.id ? 'board-panel' : undefined}
                  tabIndex={item.id === active?.id ? 0 : -1}
                  onClick={() => activate(item.id)}
                  onKeyDown={event => {
                    if (event.key === 'Escape') setTitleTip(null)
                    else tabKey(event, index)
                  }}
                  onFocus={event => { if (event.currentTarget.matches(':focus-visible')) showTitle(event, item) }}
                  onBlur={() => setTitleTip(null)}
                >
                  <LayoutGrid size={14} aria-hidden="true" />
                  <span>{item.title}</span>
                </button>
                <IconButton
                  className="board-tab-close"
                  label={`Закрыть вкладку «${item.title}»`}
                  tabIndex={item.id === active?.id ? 0 : -1}
                  disabled={writing}
                  onClick={() => closeTab(item.id)}
                >
                  <X size={14} aria-hidden="true" />
                </IconButton>
              </div>
            ))}
          </div>
        )}
        {draft && (
          <div ref={draftRef} className="board-new-tab">
            <InlineInput
              label="Название доски"
              maxLength={300}
              onSave={createBoard}
              onCancel={endDraft}
              onComplete={result => { endDraft(); focusTab(result.id) }}
            />
          </div>
        )}
      </div>
      {titleTip && (
        <span className="board-tab-tooltip" aria-hidden="true" style={{ left: titleTip.left, top: titleTip.top }}>{titleTip.title}</span>
      )}
      <IconButton className="board-plus" label="Создать доску" onClick={beginDraft} disabled={writing}>
        <Plus size={20} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
      </IconButton>
      {active && (
        <IconButton
          className="board-action"
          label={`Действия доски «${active.title}»`}
          aria-haspopup="menu"
          aria-expanded={Boolean(menuAnchor)}
          disabled={writing}
          onClick={event => setMenuAnchor(menuAnchor ? null : event.currentTarget)}
        >
          <Ellipsis size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      )}
      {listAnchor && (
        <Popover anchor={listAnchor} label="Все доски" width={240} align="left" onClose={() => setListAnchor(null)}>
          {boards.map(item => (
            <MenuItem
              key={item.id}
              icon={LayoutGrid}
              className="board-list-item"
              aria-current={item.id === active?.id || undefined}
              onClick={() => {
                listAnchor.focus({ preventScroll: true })
                setListAnchor(null)
                activate(item.id, true)
              }}
            >
              <span>{item.title}</span>
            </MenuItem>
          ))}
        </Popover>
      )}
      {menuAnchor && active && (
        <Popover anchor={menuAnchor} label={`Действия доски «${active.title}»`} width={208} onClose={() => setMenuAnchor(null)}>
          <MenuItem icon={Pencil} onClick={() => { setMenuAnchor(null); onRename(active.id) }}>Переименовать</MenuItem>
          <MenuItem icon={Copy} onClick={() => { setMenuAnchor(null); onDuplicate(active.id) }}>Дублировать</MenuItem>
          <hr className="ui-divider" role="separator" />
          <MenuItem icon={Trash2} danger onClick={() => { setMenuAnchor(null); onDelete(active, menuAnchor) }}>Удалить доску</MenuItem>
        </Popover>
      )}
    </div>
  )
}

function BoardLoading({ title, labelledBy }) {
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), 180)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div id="board-panel" className="board-panel" role={labelledBy ? 'tabpanel' : undefined} aria-labelledby={labelledBy} aria-busy="true">
      {title && <div className="board-heading"><h1>{title}</h1></div>}
      <LoadingIndicator />
      {delayed && (
        <div className="board-lanes board-skeleton" aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => (
            <div className={`board-column ${index === 0 ? 'is-mobile-current' : ''}`} key={index}>
              <div className="ui-skeleton" />
              <div className="ui-skeleton" />
              <div className="ui-skeleton" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
