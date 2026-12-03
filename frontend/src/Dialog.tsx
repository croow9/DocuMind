import { BookOpen, LoaderCircle, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api, errorText } from './api'
import type { OwnProfile, ProfileInput, Session } from './api'

export function Dialog({ title, children, onClose, className = '' }: {
  title: string; children: ReactNode; onClose: () => void; className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => { dialog?.close() }
  }, [])

  return <dialog ref={ref} aria-labelledby={titleId} className={`dialog ${className}`}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="dialog-content">
      <div className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" aria-label="Закрыть" onClick={onClose}><X size={20} /></button>
      </div>
      {children}
    </div>
  </dialog>
}

export function AuthDialog({ onClose, onSession, expired }: {
  onClose: () => void; onSession: (session: Session) => void; expired: boolean
}) {
  const [register, setRegister] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const form = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const email = String(fields.get('email')).trim().toLowerCase()
    const password = String(fields.get('password'))
    if (register && new TextEncoder().encode(password).length > 72) {
      setError('Используйте более короткий пароль. Максимальная длина — 72 байта.')
      return
    }
    setBusy(true)
    setError('')
    try {
      onSession(await (register ? api.register(email, password) : api.signIn(email, password)))
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  return <Dialog title={register ? 'Создать аккаунт' : 'Войти в DocuMind'} onClose={() => { if (!busy) onClose() }}>
    <div className="dialog-description"><span className="answer-mark"><BookOpen size={18} /></span>
      <p>{expired ? 'Сессия истекла. Войдите снова, чтобы продолжить.' : 'Сохраняйте документы и возвращайтесь к своим диалогам.'}</p>
    </div>
    <form onSubmit={form} className="form-stack">
      <label className="field">Электронная почта
        <input type="email" name="email" required autoComplete="email" placeholder="name@example.com" autoFocus />
      </label>
      <label className="field">Пароль
        <input type="password" name="password" required minLength={register ? 8 : undefined} maxLength={72}
          autoComplete={register ? 'new-password' : 'current-password'} placeholder={register ? 'От 8 символов' : 'Введите пароль'} />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="button primary wide" disabled={busy}>
        {busy && <LoaderCircle className="spin" size={17} />}{register ? 'Зарегистрироваться' : 'Войти'}
      </button>
      <button type="button" className="text-button auth-switch" disabled={busy}
        onClick={() => { setRegister(!register); setError('') }}>
        {register ? 'У меня уже есть аккаунт' : 'Создать аккаунт'}
      </button>
    </form>
  </Dialog>
}

export function ProfileDialog({ profile, onClose, onSave }: {
  profile: OwnProfile | null; onClose: () => void; onSave: (fields: ProfileInput) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title')).trim()
    const description = String(form.get('description')).trim()
    const domains = [...new Set(String(form.get('domains')).split(/[\s,]+/).filter(Boolean))]
    if (!title || !domains.length || domains.length > 50) {
      setError('Укажите название и от 1 до 50 сайтов.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onSave({ title, description, domains })
      onClose()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }
  return <Dialog title={profile ? 'Изменить список сайтов' : 'Новый список сайтов'} onClose={() => { if (!busy) onClose() }}>
    <form className="form-stack" onSubmit={submit}>
      <label className="field">Название
        <input name="title" required maxLength={100} defaultValue={profile?.title} autoFocus />
      </label>
      <label className="field">Описание <span className="muted">(необязательно)</span>
        <input name="description" maxLength={500} defaultValue={profile?.description} />
      </label>
      <label className="field">Сайты
        <textarea name="domains" required rows={5} defaultValue={profile?.domains.join('\n')}
          placeholder={'docs.python.org\nfastapi.tiangolo.com'} />
        <small>Введите домены или адреса страниц, по одному на строку.</small>
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="button primary wide" disabled={busy}>
        {busy && <LoaderCircle className="spin" size={17} />}Сохранить список
      </button>
    </form>
  </Dialog>
}

export function ConfirmDialog({ title, description, onClose, onConfirm }: {
  title: string; description: string; onClose: () => void; onConfirm: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    setBusy(true)
    try { await onConfirm() } finally { setBusy(false); onClose() }
  }
  return <Dialog title={title} onClose={() => { if (!busy) onClose() }}>
    <p className="muted confirm-description">{description}</p>
    <div className="dialog-actions">
      <button type="button" className="button secondary" onClick={onClose} disabled={busy} autoFocus>Отмена</button>
      <button type="button" className="button danger" onClick={confirm} disabled={busy}>
        {busy && <LoaderCircle className="spin" size={17} />}Удалить
      </button>
    </div>
  </Dialog>
}
