import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import './base.css'
import { api, beginAccountSession, endAccountSession } from './ui/api.js'
import { ErrorNotice } from './ui/components.jsx'
import { Header, LoadingIndicator, Login, SkipLink, Toast, useTheme } from './ui/chrome.jsx'
import { UsersPage } from './ui/users.jsx'
import { BoardScreen } from './board/BoardScreen.jsx'
import { useBoards } from './board/useBoards.js'

const historyIndexKey = 'dreamtaskRouteIndex'

function pageRoute() {
  return location.pathname === '/users' || location.pathname === '/users/' ? 'users' : 'board'
}

function SignedIn({ user, setUser, sessionSignal, theme, onLogout, notify }) {
  const [route, setRoute] = useState(pageRoute)
  const [assignees, setAssignees] = useState([])
  const guard = useRef(null)
  const historyEntry = useRef(null)
  const workspace = useBoards({ userId: user.id, notify, sessionSignal })

  const registerGuard = useCallback(value => { guard.current = value }, [])
  const runGuard = useCallback((proceed, options) => {
    if (guard.current) guard.current(proceed, options)
    else proceed()
  }, [])

  useEffect(() => {
    const request = new AbortController()
    function readAssignees() {
      return api('/api/assignees', 'GET', undefined, { signal: request.signal })
        .then(setAssignees, error => {
          if (!request.signal.aborted) notify('Не удалось загрузить список участников', {
            error: true, actionLabel: 'Повторить', onAction: readAssignees,
          })
        })
    }
    void readAssignees()
    return () => request.abort()
  }, [notify])

  useEffect(() => {
    const index = history.state?.[historyIndexKey] ?? 0
    history.replaceState({ ...history.state, [historyIndexKey]: index }, '')
    historyEntry.current = { index, route: pageRoute() }
    const navigation = window.navigation
    let returning = null
    let approvedEntry = null

    function replay(transition) {
      approvedEntry = transition.to
      history.go(transition.delta)
    }

    function restoreHistory(from, to, targetIndex) {
      const current = historyEntry.current
      const destination = pageRoute()
      if (returning && to === returning.from) {
        const transition = returning
        returning = null
        if (transition.approved) replay(transition)
        return
      }

      function commit() {
        historyEntry.current = { index: targetIndex ?? current.index, route: destination }
        if (destination === current.route) return
        setRoute(destination)
        window.scrollTo(0, 0)
      }
      if (to == null || from === to || to === approvedEntry) {
        approvedEntry = null
        commit()
        return
      }

      let transition
      runGuard(() => {
        if (!transition) commit()
        else if (returning === transition) transition.approved = true
        else replay(transition)
      }, { discardInPlace: destination === current.route })
      if (historyEntry.current !== current) return

      transition = { from, to, delta: to - from, approved: false }
      returning = transition
      // Bring the browser back to the current entry while the draft remains open.
      history.go(-transition.delta)
    }

    if (navigation?.currentEntry) {
      function onEntryChange(event) {
        if (event.navigationType !== 'traverse') return
        restoreHistory(event.from.index, navigation.currentEntry.index, history.state?.[historyIndexKey])
      }
      navigation.addEventListener('currententrychange', onEntryChange)
      return () => navigation.removeEventListener('currententrychange', onEntryChange)
    }

    function onPopState(event) {
      const targetIndex = event.state?.[historyIndexKey]
      restoreHistory(historyEntry.current.index, targetIndex, targetIndex)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [runGuard])

  function navigate(destination) {
    if (destination === route) {
      const path = destination === 'users' ? '/users' : '/'
      if (location.pathname !== path) history.replaceState(history.state, '', path)
      return
    }
    runGuard(() => {
      const path = destination === 'users' ? '/users' : '/'
      if (location.pathname !== path) {
        const index = historyEntry.current.index + 1
        history.pushState({ [historyIndexKey]: index }, '', path)
        historyEntry.current = { index, route: destination }
      }
      setRoute(destination)
      window.scrollTo(0, 0)
      requestAnimationFrame(() => document.getElementById('main-content')?.focus({ preventScroll: true }))
    })
  }

  function userSaved(saved) {
    const { id, name, email, color } = saved
    setAssignees(current => {
      const updated = { id, name, email, color }
      return current.some(item => item.id === id)
        ? current.map(item => item.id === id ? updated : item)
        : [...current, updated]
    })
    if (id === user.id) setUser(saved)
  }

  const header = {
    user,
    ...theme,
    onLogout: () => runGuard(onLogout),
    onBoard: () => navigate('board'),
    onUsers: () => navigate('users'),
  }

  if (route === 'users') {
    return (
      <>
        <SkipLink />
        <Header {...header} mode="users" />
        <UsersPage user={user} onBoard={header.onBoard} onUserSaved={userSaved} notify={notify} />
      </>
    )
  }

  return (
    <BoardScreen
      workspace={workspace}
      header={header}
      assignees={assignees}
      notify={notify}
      runGuard={runGuard}
      registerGuard={registerGuard}
    />
  )
}

function App() {
  const [session, setSession] = useState(undefined)
  const [sessionFailure, setSessionFailure] = useState(null)
  const [sessionAttempt, setSessionAttempt] = useState(0)
  const [toast, setToast] = useState(null)
  const toastSequence = useRef(0)
  const logoutPending = useRef(false)
  const theme = useTheme()
  const sessionSignal = session?.signal

  const notify = useCallback((message, options = {}) => {
    if (!sessionSignal || sessionSignal.aborted) return
    const action = options.onAction
    const onAction = action && (() => {
      if (!sessionSignal.aborted) return action()
    })
    setToast({ ...options, onAction, message, id: ++toastSequence.current })
  }, [sessionSignal])

  const startSession = useCallback(user => {
    setToast(null)
    setSession({ user, signal: beginAccountSession() })
  }, [])

  const endSession = useCallback(() => {
    endAccountSession()
    setToast(null)
    setSession(null)
  }, [])

  useEffect(() => {
    const request = new AbortController()
    api('/api/me', 'GET', undefined, { signal: request.signal }).then(startSession, error => {
      if (request.signal.aborted) return
      if (error.status === 401) setSession(null)
      else setSessionFailure(error)
    })
    return () => request.abort()
  }, [sessionAttempt, startSession])

  useEffect(() => {
    window.addEventListener('dreamtask:session-ended', endSession)
    return () => window.removeEventListener('dreamtask:session-ended', endSession)
  }, [endSession])

  async function login(credentials) {
    startSession(await api('/api/login', 'POST', credentials))
  }

  async function logout() {
    if (logoutPending.current) return
    logoutPending.current = true
    try {
      await api('/api/logout', 'POST', undefined, { signal: sessionSignal })
      endSession()
    } catch (error) {
      notify(error.message, { error: true, actionLabel: 'Повторить', onAction: logout })
    } finally {
      logoutPending.current = false
    }
  }

  let surface
  if (session === undefined) {
    surface = (
      <>
        <Header mode="login" />
        <main className="login" aria-busy={!sessionFailure}>
          {sessionFailure ? <ErrorNotice onRetry={() => {
            setSessionFailure(null)
            setSessionAttempt(attempt => attempt + 1)
          }}>Не удалось проверить вход</ErrorNotice> : <LoadingIndicator />}
        </main>
      </>
    )
  } else if (session === null) {
    surface = <Login onLogin={login} />
  } else {
    surface = (
      <SignedIn
        user={session.user}
        setUser={user => setSession(current => current?.signal === sessionSignal ? { ...current, user } : current)}
        sessionSignal={sessionSignal}
        theme={theme}
        onLogout={logout}
        notify={notify}
      />
    )
  }

  return (
    <>
      {surface}
      {toast && (
        <Toast
          key={toast.id}
          item={toast}
          notify={notify}
          onClose={() => setToast(current => current?.id === toast.id ? null : current)}
        />
      )}
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
