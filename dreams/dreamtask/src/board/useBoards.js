import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../ui/api.js'

const selectedBoardKey = 'dreamtask-board'

function storedBoard() {
  try {
    return Number(localStorage.getItem(selectedBoardKey)) || null
  } catch {
    return null
  }
}

function persistBoard(id) {
  try { localStorage.setItem(selectedBoardKey, id ?? '') } catch {
    // The active board still works when local preferences are blocked.
  }
}

function storedClosedTabs(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key))
    if (Array.isArray(stored)) return new Set(stored.filter(Number.isSafeInteger))
  } catch {
    // Board tabs remain usable when local preferences are blocked.
  }
  return new Set()
}

function adjacentBoard(items, id) {
  const index = items.findIndex(item => item.id === id)
  return items[index - 1]?.id ?? items[index + 1]?.id ?? null
}

export function useBoards({ userId, notify, sessionSignal }) {
  const closedTabsKey = `dreamtask-closed-boards:${userId}`
  const [boards, setBoards] = useState(null)
  const [closedTabs, setClosedTabs] = useState(() => storedClosedTabs(closedTabsKey))
  const [activeId, setActiveId] = useState(null)
  const [board, setBoard] = useState(null)
  const [boardError, setBoardError] = useState(null)
  const [listError, setListError] = useState(null)
  const knownBoards = useRef([])
  const knownClosedTabs = useRef(closedTabs)
  const expectedActiveId = useRef(null)
  const boardRevision = useRef(0)
  const listRevision = useRef(0)
  const boardCache = useRef(new Map())
  const writeQueue = useRef(Promise.resolve())

  const request = useCallback((path, method, body) => (
    api(path, method, body, { signal: sessionSignal })
  ), [sessionSignal])

  const publishBoards = useCallback(items => {
    knownBoards.current = items
    setBoards(items)
  }, [])

  const enqueueWrite = useCallback(work => {
    const action = writeQueue.current.then(() => {
      sessionSignal.throwIfAborted()
      return work()
    })
    writeQueue.current = action.then(() => undefined, () => undefined)
    return action
  }, [sessionSignal])

  const readBoard = useCallback(async (id, quiet = false) => {
    if (sessionSignal.aborted || id == null || expectedActiveId.current !== id) return
    const revision = ++boardRevision.current
    if (!quiet) setBoardError(null)
    try {
      const current = await request(`/api/boards/${id}`)
      if (revision !== boardRevision.current || expectedActiveId.current !== id) return
      boardCache.current.set(id, current)
      setBoard(current)
      setBoardError(null)
    } catch (error) {
      if (sessionSignal.aborted || revision !== boardRevision.current || expectedActiveId.current !== id) return
      if (quiet && boardCache.current.has(id)) {
        notify('Изменения сохранены. Не удалось обновить доску.', {
          error: true,
          actionLabel: 'Повторить',
          onAction: () => readBoard(id, true),
        })
      } else {
        setBoardError(error)
      }
    }
  }, [notify, request, sessionSignal])

  const selectBoard = useCallback(id => {
    if (sessionSignal.aborted || expectedActiveId.current === id) return
    ++boardRevision.current
    expectedActiveId.current = id
    setActiveId(id)
    setBoard(boardCache.current.get(id) ?? null)
    setBoardError(null)
    persistBoard(id)
    if (id !== null) void readBoard(id)
  }, [readBoard, sessionSignal])

  function setTabClosed(id, closed) {
    const tabs = new Set(knownClosedTabs.current)
    if (closed) tabs.add(id)
    else tabs.delete(id)
    knownClosedTabs.current = tabs
    setClosedTabs(tabs)
    try { localStorage.setItem(closedTabsKey, JSON.stringify([...tabs])) } catch {
      // The current board tabs still work when local preferences are blocked.
    }
  }

  function openBoard(id) {
    if (knownClosedTabs.current.has(id)) setTabClosed(id, false)
    selectBoard(id)
  }

  function closeBoard(id) {
    const open = knownBoards.current.filter(item => !knownClosedTabs.current.has(item.id))
    setTabClosed(id, true)
    if (expectedActiveId.current === id) selectBoard(adjacentBoard(open, id))
    return expectedActiveId.current
  }

  const readBoards = useCallback(async () => {
    const revision = ++listRevision.current
    setListError(null)
    try {
      await enqueueWrite(async () => {
        const items = await request('/api/boards')
        if (revision !== listRevision.current) return
        publishBoards(items)
        const wanted = expectedActiveId.current ?? storedBoard()
        const open = items.filter(item => !knownClosedTabs.current.has(item.id))
        selectBoard(open.find(item => item.id === wanted)?.id ?? open[0]?.id ?? null)
      })
    } catch (error) {
      if (!sessionSignal.aborted && revision === listRevision.current) setListError(error)
    }
  }, [enqueueWrite, publishBoards, request, selectBoard, sessionSignal])

  useEffect(() => {
    void readBoards()
    return () => {
      ++listRevision.current
      ++boardRevision.current
    }
  }, [readBoards])

  const mutate = useCallback((path, method, body) => {
    const targetBoard = expectedActiveId.current
    return enqueueWrite(async () => {
      const result = await request(path, method, body)
      if (targetBoard !== null && expectedActiveId.current === targetBoard) await readBoard(targetBoard, true)
      else boardCache.current.delete(targetBoard)
      sessionSignal.throwIfAborted()
      return result
    })
  }, [enqueueWrite, readBoard, request, sessionSignal])

  function activateNew(summary) {
    publishBoards([...knownBoards.current, summary])
    openBoard(summary.id)
  }

  return {
    activeId,
    board,
    boardError,
    boards,
    openBoards: boards?.filter(item => !closedTabs.has(item.id)),
    listError,
    mutate,
    openBoard,
    closeBoard,
    readBoards,
    retryBoard: () => readBoard(activeId),
    createBoard: title => enqueueWrite(async () => {
      const result = await request('/api/boards', 'POST', { title })
      activateNew(result)
      return result
    }),
    renameBoard: (id, title) => enqueueWrite(async () => {
      const result = await request(`/api/boards/${id}`, 'PATCH', { title })
      publishBoards(knownBoards.current.map(item => item.id === id ? result : item))
      const cached = boardCache.current.get(id)
      if (cached) {
        const renamed = { ...cached, title: result.title }
        boardCache.current.set(id, renamed)
        if (expectedActiveId.current === id) setBoard(renamed)
      }
      return result
    }),
    duplicateBoard: id => enqueueWrite(async () => {
      const result = await request(`/api/boards/${id}/duplicate`, 'POST')
      activateNew(result)
      return result
    }),
    deleteBoard: id => enqueueWrite(async () => {
      await request(`/api/boards/${id}`, 'DELETE')
      boardCache.current.delete(id)
      const items = knownBoards.current
      publishBoards(items.filter(item => item.id !== id).map((item, position) => ({ ...item, position })))
      if (expectedActiveId.current === id) {
        const open = items.filter(item => !knownClosedTabs.current.has(item.id))
        selectBoard(adjacentBoard(open, id))
      }
      return expectedActiveId.current
    }),
  }
}
