import React, { useEffect, useId, useRef, useState } from 'react'
import { Ellipsis, Pencil, Plus, ShieldCheck } from 'lucide-react'
import { api } from './api.js'
import { Avatar, Dialog, ErrorNotice, IconButton, MenuItem, PasswordInput, PendingMark, Popover } from './components.jsx'
import { InlineRestricted, LoadingIndicator } from './chrome.jsx'
import './users.css'

const roles = { member: 'Участник', admin: 'Администратор' }

export function UsersPage({ user, onBoard, onUserSaved, notify }) {
  const [users, setUsers] = useState(null)
  const [failure, setFailure] = useState(null)
  const [loadVersion, setLoadVersion] = useState(0)
  const [menu, setMenu] = useState(null)
  const [form, setForm] = useState(null)

  useEffect(() => {
    if (user.role !== 'admin') return undefined
    const request = new AbortController()
    api('/api/users', 'GET', undefined, { signal: request.signal })
      .then(setUsers, error => { if (!request.signal.aborted) setFailure(error) })
    return () => request.abort()
  }, [user.role, loadVersion])

  function showForm(kind, person, anchor) {
    setMenu(null)
    setForm({ kind, person, anchor })
  }

  function dismissForm() {
    const anchor = form?.anchor
    setForm(null)
    requestAnimationFrame(() => { if (anchor?.isConnected) anchor.focus({ preventScroll: true }) })
  }

  async function saveUser(values) {
    const saved = form.kind === 'create'
      ? await api('/api/users', 'POST', values)
      : await api(`/api/users/${form.person.id}`, 'PATCH', values)

    setUsers(current => form.kind === 'create'
      ? [...(current ?? []), saved]
      : current.map(person => person.id === saved.id ? saved : person))
    onUserSaved(saved)
    notify(form.kind === 'create' ? 'Пользователь добавлен' : form.kind === 'role' ? 'Роль изменена' : 'Пользователь обновлён')
    dismissForm()
  }

  const restricted = user.role !== 'admin' || failure?.status === 403
  const lastAdmin = menu?.person.role === 'admin' && users?.filter(person => person.role === 'admin').length === 1
  const pending = !restricted && !failure && users === null
  return (
    <main className="users-page" id="main-content" tabIndex={-1} aria-busy={pending || undefined}>
      {restricted ? <InlineRestricted onBoard={onBoard} /> : (
        <>
          <div className="users-page-heading">
            <h1 className="page-title">Пользователи</h1>
            <button type="button" className="primary" disabled={users === null} onClick={event => showForm('create', null, event.currentTarget)}>
              <Plus size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
              Добавить пользователя
            </button>
          </div>
          {failure && (
            <ErrorNotice onRetry={() => { setFailure(null); setLoadVersion(version => version + 1) }}>
              Не удалось загрузить пользователей
            </ErrorNotice>
          )}
          {pending && <UsersLoading />}
          {!failure && users && (
            <table className="users-table" role="table">
              <colgroup><col /><col /><col /><col /></colgroup>
              <thead>
                <tr>
                  <th scope="col">Имя</th>
                  <th scope="col">Почта</th>
                  <th scope="col">Роль</th>
                  <th scope="col">Действия</th>
                </tr>
              </thead>
              <tbody>
                {users.length === 0 && <tr><td colSpan={4}>Пользователей пока нет</td></tr>}
                {users.map(person => (
                  <tr key={person.id}>
                    <td className="users-name" data-cell="name">
                      <div><Avatar user={person} size={28} /> <span>{person.name}</span></div>
                    </td>
                    <td data-cell="email"><span className="mobile-field-label" aria-hidden="true">Почта </span>{person.email}</td>
                    <td data-cell="role">
                      <span className="mobile-field-label" aria-hidden="true">Роль </span>
                      <span className="users-role">
                        {person.role === 'admin' && <ShieldCheck size={14} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />}
                        {roles[person.role]}
                      </span>
                    </td>
                    <td data-cell="actions">
                      <IconButton
                        label={`Действия пользователя «${person.name}»`}
                        aria-haspopup="menu"
                        aria-expanded={menu?.person.id === person.id}
                        onClick={event => setMenu(menu?.person.id === person.id ? null : { person, anchor: event.currentTarget })}
                      >
                        <Ellipsis size={16} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {menu && (
            <Popover anchor={menu.anchor} label={`Действия пользователя «${menu.person.name}»`} width={208} onClose={() => setMenu(null)}>
              <MenuItem icon={Pencil} onClick={() => showForm('edit', menu.person, menu.anchor)}>Редактировать</MenuItem>
              <MenuItem icon={ShieldCheck} disabled={lastAdmin} onClick={() => showForm('role', menu.person, menu.anchor)}>Изменить роль</MenuItem>
              {lastAdmin && <p className="users-menu-note">В команде должен остаться хотя бы один администратор.</p>}
            </Popover>
          )}
          {form && <UserForm settings={form} onClose={dismissForm} onSave={saveUser} />}
        </>
      )}
    </main>
  )
}

function UsersLoading() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 180)
    return () => clearTimeout(timer)
  }, [])
  return (
    <>
      <LoadingIndicator />
      <div className="users-loading" aria-hidden="true">
        {visible && Array.from({ length: 3 }, (_, index) => <div key={index} className="ui-skeleton" />)}
      </div>
    </>
  )
}

function UserForm({ settings, onClose, onSave }) {
  const { kind, person } = settings
  const create = kind === 'create'
  const edit = kind === 'edit'
  const roleOnly = kind === 'role'
  const initial = { name: person?.name ?? '', email: person?.email ?? '', password: '', role: person?.role ?? 'member' }
  const [values, setValues] = useState(initial)
  const [failure, setFailure] = useState(null)
  const [pending, setPending] = useState(false)
  const [discard, setDiscard] = useState(false)
  const busy = useRef(false)
  const formRef = useRef(null)
  const formId = useId()
  const title = create ? 'Добавить пользователя' : edit ? 'Редактировать пользователя' : 'Изменить роль'
  const submitLabel = create ? 'Добавить' : edit ? 'Сохранить' : 'Сохранить роль'

  function change(field, value) {
    setValues(current => ({ ...current, [field]: value }))
    setFailure(null)
  }

  function cancel() {
    if (busy.current) return
    const dirty = Object.keys(initial).some(field => values[field] !== initial[field])
    if (dirty) setDiscard(true)
    else onClose()
  }

  async function submit(event) {
    event.preventDefault()
    if (busy.current) return
    const details = { name: values.name.trim(), email: values.email.trim() }
    const body = create ? { ...details, password: values.password, role: values.role } : edit ? details : { role: values.role }
    busy.current = true
    setPending(true)
    setFailure(null)

    try {
      await onSave(body)
    } catch (error) {
      setFailure(error)
      if (error.field) formRef.current?.elements.namedItem(error.field)?.focus()
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  function fieldProps(field) {
    const invalid = failure?.field === field
    return {
      id: `${formId}-${field}`,
      name: field,
      value: values[field],
      onChange: event => change(field, event.target.value),
      'aria-invalid': invalid || undefined,
      'aria-describedby': invalid ? `${formId}-error` : undefined,
    }
  }

  return (
    <>
      <Dialog
        title={title}
        width={440}
        onClose={cancel}
        actions={(
          <>
            <button className="secondary" type="button" onClick={cancel} disabled={pending}>Отмена</button>
            <button className="primary user-form-submit" type="submit" form={formId} disabled={pending}>
              <PendingMark pending={pending} />
              {submitLabel}
            </button>
          </>
        )}
      >
        <form className="user-form" id={formId} ref={formRef} onSubmit={submit} aria-busy={pending || undefined}>
          {!roleOnly && (
            <>
              <label className="form-field" htmlFor={`${formId}-name`}>
                Имя
                <input {...fieldProps('name')} required maxLength={120} autoComplete="name" />
              </label>
              <label className="form-field" htmlFor={`${formId}-email`}>
                Почта
                <input {...fieldProps('email')} type="email" required maxLength={254} autoComplete="email" />
              </label>
            </>
          )}
          {create && (
            <div className="form-field">
              <label htmlFor={`${formId}-password`}>Пароль</label>
              <PasswordInput {...fieldProps('password')} required minLength={8} maxLength={256} autoComplete="new-password" />
            </div>
          )}
          {roleOnly && <p>{person.name}</p>}
          {!edit && (
            <div className="form-field">
              <label htmlFor={`${formId}-role`}>Роль</label>
              <select {...fieldProps('role')}>
                <option value="member">Участник</option>
                <option value="admin">Администратор</option>
              </select>
            </div>
          )}
          {failure && <div id={`${formId}-error`} className="field-error" role="alert">{failure.message}</div>}
          {pending && <LoadingIndicator>Сохранение…</LoadingIndicator>}
        </form>
      </Dialog>
      {discard && (
        <Dialog
          title="Закрыть без сохранения?"
          onClose={() => setDiscard(false)}
          actions={(
            <>
              <button type="button" className="secondary" onClick={() => setDiscard(false)}>Продолжить редактирование</button>
              <button type="button" className="danger" onClick={onClose}>Не сохранять</button>
            </>
          )}
        >
          <p>Изменения пользователя не будут сохранены.</p>
        </Dialog>
      )}
    </>
  )
}
