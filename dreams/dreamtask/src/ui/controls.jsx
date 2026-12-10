import React, { useEffect, useId, useRef, useState } from 'react'
import { CircleAlert, Eye, EyeOff, LoaderCircle } from 'lucide-react'

export function IconButton({ label, children, className = '', ...props }) {
  return (
    <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...props}>
      {children}
    </button>
  )
}

export function MenuItem({ children, icon: Icon, className = '', danger, ...props }) {
  return (
    <button type="button" role="menuitem" className={`menu-item ${className}`} data-danger={danger || undefined} {...props}>
      {Icon && <Icon size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />}
      {children}
    </button>
  )
}

export function Avatar({ user, size = 28, className = '' }) {
  const name = user?.name ?? ''
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0] ?? '').join('').toLocaleUpperCase('ru')
  const color = ['violet', 'blue', 'green'].includes(user?.color) ? user.color : 'neutral'
  return (
    <span
      className={`avatar ${className}`}
      data-large={size >= 32 || undefined}
      aria-hidden="true"
      style={{
        '--avatar-size': `${size}px`,
        '--avatar-bg': `var(--avatar-${color}-bg)`,
        '--avatar-fg': `var(--avatar-${color}-fg)`,
      }}
    >
      {initials}
    </span>
  )
}

export function ErrorNotice({ children, onRetry }) {
  return (
    <div className="error-notice" role="alert">
      <CircleAlert size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
      {children}
      {onRetry && <button className="text-action" type="button" onClick={onRetry}>Повторить</button>}
    </div>
  )
}

export function PendingMark({ pending }) {
  return (
    <span className="pending-mark" aria-hidden="true">
      {pending && <LoaderCircle size={16} absoluteStrokeWidth strokeWidth={1.5} />}
    </span>
  )
}

export function PasswordInput({ className, ...props }) {
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye
  return (
    <span className="password-input">
      <input {...props} className={className} type={visible ? 'text' : 'password'} />
      <IconButton
        label={visible ? 'Скрыть пароль' : 'Показать пароль'}
        onClick={() => setVisible(value => !value)}
        aria-pressed={visible}
      >
        <Icon size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      </IconButton>
    </span>
  )
}

export function InlineInput({
  label,
  initialValue = '',
  placeholder = label,
  onSave,
  onCancel,
  onComplete,
  autoSelect = true,
  className = '',
  inputClassName = '',
  errorMessage,
  ...inputProps
}) {
  const [value, setValue] = useState(initialValue)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState('')
  const settled = useRef(false)
  const inputRef = useRef(null)
  const errorId = useId()

  useEffect(() => {
    inputRef.current.focus()
    if (autoSelect) inputRef.current.select()
  }, [autoSelect])

  function cancel() {
    if (settled.current) return
    settled.current = true
    onCancel?.()
  }

  async function save() {
    if (settled.current) return
    const next = value.trim()
    if (!next || next === initialValue) {
      cancel()
      return
    }

    settled.current = true
    setPending(true)
    setFailure('')
    let response
    try {
      response = await onSave(next)
    } catch (error) {
      setFailure(errorMessage ? `${errorMessage}. ${error.message}` : error.message)
      settled.current = false
      setPending(false)
      return
    }
    setPending(false)
    onComplete?.(response)
  }

  return (
    <span className={`inline-input ${className}`} aria-busy={pending || undefined}>
      <input
        {...inputProps}
        ref={inputRef}
        className={inputClassName}
        aria-label={label}
        aria-invalid={Boolean(failure) || undefined}
        aria-describedby={failure ? errorId : undefined}
        placeholder={placeholder}
        readOnly={pending}
        value={value}
        onChange={event => {
          setValue(event.target.value)
          if (failure) setFailure('')
        }}
        onBlur={event => {
          if (!event.currentTarget.parentElement.contains(event.relatedTarget) && !failure) void save()
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (event.key === 'Enter') void save()
            else cancel()
          }
        }}
      />
      {pending && <span className="sr-only" role="status">Сохранение…</span>}
      {failure && (
        <span className="inline-input-error">
          <span id={errorId} className="field-error" role="alert" title={failure}>{failure}</span>
          <button type="button" className="text-action" onClick={save}>Повторить</button>
        </span>
      )}
    </span>
  )
}
