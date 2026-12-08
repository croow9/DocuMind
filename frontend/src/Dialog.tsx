import { LoaderCircle, X } from 'lucide-react'
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { errorText } from './api'
import type { OwnProfile, ProfileInput } from './api'
import { afterTransitions } from './transitions'

export function Dialog({ title, children, onClose, className = '', open = true, onClosed }: {
  title: string; children: ReactNode; onClose: () => void; className?: string; open?: boolean
  onClosed?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [retained, setRetained] = useState(false)
  const last = useRef({ title, className, children })
  const closed = useEffectEvent(() => onClosed?.())

  useLayoutEffect(() => {
    if (open) last.current = { title, className, children }
  }, [open, title, className, children])

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open) {
      dialog.showModal()
      setRetained(true)
      return () => { dialog.close() }
    }
    // The top-layer CSS exit can keep drawing after the native modal releases focus.
    closed()
    return afterTransitions(dialog, () => setRetained(false))
  }, [open])

  if (!open && !retained) return null
  const content = open ? { title, className, children } : last.current
  return <dialog ref={ref} aria-labelledby={titleId} className={`dialog ${content.className}`} inert={!open}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="dialog-content">
      <div className="dialog-heading">
        <h2 id={titleId}>{content.title}</h2>
        <button type="button" className="icon-button" aria-label="Закрыть" onClick={onClose}><X size={20} /></button>
      </div>
      {content.children}
    </div>
  </dialog>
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
