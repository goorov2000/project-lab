import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, CircleAlert, CircleCheck, LogOut, Monitor, Moon, Settings, Sun, X } from 'lucide-react'
import { Avatar, ErrorNotice, IconButton, MenuItem, PasswordInput, PendingMark, Popover } from './components.jsx'
import './shell.css'

const themeMedia = '(prefers-color-scheme: dark)'
const themeKey = 'dreamtask-theme'
const themeChoices = [
  ['system', 'Как в системе', Monitor],
  ['light', 'Светлая', Sun],
  ['dark', 'Тёмная', Moon],
]

function readTheme() {
  try {
    const stored = localStorage.getItem(themeKey)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // A blocked preferences store leaves the live theme control available.
  }
  return 'system'
}

export function useTheme() {
  const [theme, setTheme] = useState(readTheme)
  useEffect(() => {
    const media = matchMedia(themeMedia)
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  return {
    theme,
    chooseTheme: value => {
      try { localStorage.setItem(themeKey, value) } catch {
        // Preferences still apply for the current page.
      }
      const dark = value === 'dark' || (value === 'system' && matchMedia(themeMedia).matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      setTheme(value)
    },
  }
}

export function Header({ mode, user, children, theme, chooseTheme, onBoard, onUsers, onLogout }) {
  const [profileAnchor, setProfileAnchor] = useState(null)

  function dismiss() {
    setProfileAnchor(null)
  }

  return (
    <header className={`chrome chrome--${mode}`}>
      <span className="chrome-brand">DreamTask</span>
      {mode === 'board' && children}
      {mode === 'users' && (
        <a
          className="text-action muted chrome-back"
          href="/"
          onClick={event => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            event.preventDefault()
            onBoard()
          }}
        >
          <ArrowLeft size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
          К доске
        </a>
      )}
      {user && (
        <IconButton
          className="profile-button"
          label="Меню профиля"
          aria-haspopup="menu"
          aria-expanded={Boolean(profileAnchor)}
          onClick={event => setProfileAnchor(profileAnchor ? null : event.currentTarget)}
        >
          <Avatar user={user} size={40} />
        </IconButton>
      )}
      {profileAnchor && (
        <Popover anchor={profileAnchor} label="Профиль" width={232} onClose={dismiss}>
          <div className="profile-identity" role="presentation">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </div>
          {user.role === 'admin' && mode !== 'users' && (
            <MenuItem icon={Settings} onClick={() => { dismiss(); onUsers() }}>Пользователи</MenuItem>
          )}
          <div className="profile-theme-label" role="presentation">Тема</div>
          {themeChoices.map(([value, name, Icon]) => (
            <MenuItem
              key={value}
              role="menuitemradio"
              icon={Icon}
              aria-checked={theme === value}
              onClick={() => {
                profileAnchor.focus({ preventScroll: true })
                dismiss()
                chooseTheme(value)
              }}
            >
              {name}
              {theme === value && <Check className="menu-indicator" size={14} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />}
            </MenuItem>
          ))}
          <hr className="ui-divider" role="separator" />
          <MenuItem icon={LogOut} onClick={() => { dismiss(); onLogout() }}>Выйти</MenuItem>
        </Popover>
      )}
    </header>
  )
}

export function SkipLink({ children = 'К содержимому' }) {
  return (
    <a
      className="skip-link"
      href="#main-content"
      onClick={event => {
        const content = document.getElementById('main-content')
        if (!content) return
        event.preventDefault()
        content.focus({ preventScroll: true })
        content.scrollIntoView({ block: 'nearest' })
      }}
    >
      {children}
    </a>
  )
}

export function Login({ onLogin }) {
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)
  const emailRef = useRef(null)

  async function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    const fields = new FormData(event.currentTarget)
    submitting.current = true
    setPending(true)
    setError(null)
    try {
      await onLogin({ email: fields.get('email').trim(), password: fields.get('password') })
    } catch (failure) {
      setError(failure)
      if (failure.status === 401) emailRef.current?.focus()
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <>
      <SkipLink />
      <Header mode="login" />
      <main className="login" id="main-content" tabIndex={-1}>
        <h1 className="page-title">Вход в DreamTask</h1>
        <form onSubmit={submit} onInput={() => setError(null)} aria-busy={pending || undefined}>
          <label className="form-field" htmlFor="login-email">
            Почта
            <input
              ref={emailRef}
              id="login-email"
              name="email"
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              aria-invalid={error?.status === 401 || undefined}
              aria-describedby={error ? 'login-error' : undefined}
            />
          </label>
          <div className="form-field">
            <label htmlFor="login-password">Пароль</label>
            <PasswordInput
              id="login-password"
              name="password"
              autoComplete="current-password"
              required
              aria-invalid={error?.status === 401 || undefined}
              aria-describedby={error ? 'login-error' : undefined}
            />
          </div>
          {error && <div id="login-error"><ErrorNotice>{error.status === 401 ? 'Почта или пароль не подошли' : error.message}</ErrorNotice></div>}
          <button type="submit" className="primary login-submit" disabled={pending}>
            <PendingMark pending={pending} />
            Войти
          </button>
          {pending && <span className="sr-only" role="status">Вход…</span>}
        </form>
      </main>
    </>
  )
}

export function LoadingIndicator({ children = 'Загрузка…' }) {
  return <span className="sr-only" role="status">{children}</span>
}

export function InlineRestricted({ onBoard }) {
  return (
    <>
      <h1 className="page-title">Доступ ограничен</h1>
      <p className="restricted-message">Управление пользователями доступно администраторам</p>
      <button className="secondary" type="button" onClick={onBoard}>К доске</button>
    </>
  )
}

export function Toast({ item, onClose, notify }) {
  const [paused, setPaused] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [running, setRunning] = useState(false)
  const remaining = useRef(item.actionLabel ? 8000 : 5000)
  const acting = useRef(false)

  useEffect(() => {
    if (paused || hovering || running || (item.error && item.actionLabel)) return undefined
    const start = performance.now()
    const timeout = setTimeout(onClose, remaining.current)
    return () => {
      clearTimeout(timeout)
      remaining.current = Math.max(0, remaining.current - (performance.now() - start))
    }
  }, [paused, hovering, running, item.error, item.actionLabel, onClose])

  const Icon = item.error ? CircleAlert : CircleCheck
  async function act() {
    if (acting.current) return
    acting.current = true
    setRunning(true)
    try {
      await item.onAction?.()
      onClose()
    } catch (error) {
      notify(error.message, { error: true, actionLabel: item.actionLabel, onAction: item.onAction })
    } finally {
      acting.current = false
      setRunning(false)
    }
  }

  return (
    <div
      className="ui-toast"
      data-error={item.error || undefined}
      onFocus={() => setPaused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false) }}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
    >
      <Icon size={20} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
      <p role="status">{item.message}</p>
      {item.actionLabel && <button className="text-action" type="button" disabled={running} onClick={act}>{item.actionLabel}</button>}
      <IconButton label="Закрыть уведомление" onClick={onClose}>
        <X size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
      </IconButton>
    </div>
  )
}
