import { CalendarDays, Check, FileStack, FolderOpen, KeyRound, LoaderCircle, LogOut, MessageSquare, ThumbsDown, ThumbsUp, UserRound } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, ApiError, errorText } from './api'
import type { Account } from './api'

const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long' })

export function AccountPage({ account, loadError, token, retry, onAccount, onPasswordChanged, onSignOut, onExpired }: {
  account: Account | null; loadError: string; token: string; retry: () => void
  onAccount: (account: Account) => void; onPasswordChanged: (token: string) => void
  onSignOut: () => void; onExpired: () => void
}) {
  const [nameInput, setNameInput] = useState<string | null>(null)
  const [savingName, setSavingName] = useState(false)
  const [nameNotice, setNameNotice] = useState('')
  const [nameError, setNameError] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)
  const [passwordNotice, setPasswordNotice] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const name = nameInput ?? account?.display_name ?? ''

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSavingName(true)
    setNameError('')
    setNameNotice('')
    try {
      onAccount(await api.updateAccount(token, name.trim() || null))
      setNameInput(null)
      setNameNotice('Ник сохранён.')
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) onExpired()
      else setNameError(errorText(reason))
    } finally {
      setSavingName(false)
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const current = String(fields.get('current'))
    const next = String(fields.get('new'))
    setPasswordError('')
    setPasswordNotice('')
    if (next !== fields.get('confirm')) {
      setPasswordError('Новые пароли не совпадают.')
      return
    }
    if (new TextEncoder().encode(next).length > 72) {
      setPasswordError('Сократите пароль до 72 байт. Кириллица занимает больше места.')
      return
    }
    setSavingPassword(true)
    try {
      const { access_token } = await api.changePassword(token, current, next)
      onPasswordChanged(access_token)
      form.reset()
      setPasswordNotice('Пароль изменён. Другие сеансы завершены.')
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) onExpired()
      else setPasswordError(errorText(reason))
    } finally {
      setSavingPassword(false)
    }
  }

  return <section className="management account-page" aria-labelledby="account-title">
    <header className="management-head">
      <h1 id="account-title">Профиль</h1>
      <button type="button" className="button secondary" onClick={onSignOut}><LogOut size={17} />Выйти из аккаунта</button>
    </header>
    {loadError && <div className="app-alert account-alert" role="alert">
      <span>{loadError}</span><button type="button" className="text-button" onClick={retry}>Повторить</button>
    </div>}
    {account ? <>
      <section className="account-overview" aria-label="Об аккаунте">
        <div className="account-identity">
          <div className="account-avatar" aria-hidden>{(account.display_name || account.email).charAt(0).toUpperCase()}</div>
          <div><h2>{account.display_name || 'Ваш аккаунт'}</h2><p>{account.email}</p>
            <p className="account-date"><CalendarDays size={15} aria-hidden />С {dateFormat.format(new Date(account.created_at))}</p>
          </div>
        </div>
        <dl className="account-stats">
          <div><dt><FileStack size={17} aria-hidden />Загружено файлов</dt><dd>{account.uploaded_files}</dd></div>
          <div><dt><FolderOpen size={17} aria-hidden />Документов в библиотеке</dt><dd>{account.library_documents}</dd></div>
          <div><dt><MessageSquare size={17} aria-hidden />Вопросов в диалогах</dt><dd>{account.questions_count}</dd></div>
          <div><dt>Оценки ответов</dt><dd className="account-ratings">
            <span><ThumbsUp size={16} aria-hidden /><span className="sr-only">Помогли</span>{account.positive_ratings}</span>
            <span><ThumbsDown size={16} aria-hidden /><span className="sr-only">Не помогли</span>{account.negative_ratings}</span>
          </dd></div>
        </dl>
      </section>
      <section className="account-settings" aria-labelledby="name-heading">
        <div className="account-section-title"><UserRound size={19} aria-hidden /><h2 id="name-heading">Личные данные</h2></div>
        <form className="form-stack account-form" onSubmit={saveName}>
          <label className="field">Ник
            <input name="displayName" autoComplete="nickname" maxLength={40} placeholder="Как к вам обращаться?"
              value={name} onChange={(event) => { setNameInput(event.target.value); setNameNotice('') }} />
          </label>
          {nameError && <p className="error-text" role="alert">{nameError}</p>}
          <div className="account-form-actions">
            <button type="submit" className="button primary" disabled={savingName || (name.trim() || null) === account.display_name}>
              {savingName && <LoaderCircle className="spin" size={17} />}Сохранить ник
            </button>
            {nameNotice && <p className="form-notice" role="status"><Check size={17} aria-hidden />{nameNotice}</p>}
          </div>
        </form>
      </section>
      <section className="account-settings" aria-labelledby="password-heading">
        <div className="account-section-title"><KeyRound size={19} aria-hidden /><h2 id="password-heading">Пароль</h2></div>
        {account.has_password === false ? <p className="muted small">Вы входите через Google или GitHub. Пароль меняется в настройках этого аккаунта.</p>
          : <form className="form-stack account-form" onSubmit={savePassword}>
          <input type="text" name="username" autoComplete="username" value={account.email} readOnly hidden />
          <label className="field">Текущий пароль
            <input type="password" name="current" required autoComplete="current-password" maxLength={72} />
          </label>
          <label className="field">Новый пароль
            <input type="password" name="new" required autoComplete="new-password" minLength={8} maxLength={72}
              aria-describedby="new-password-hint" />
            <small id="new-password-hint">От 8 символов.</small>
          </label>
          <label className="field">Повторите новый пароль
            <input type="password" name="confirm" required autoComplete="new-password" minLength={8} maxLength={72} />
          </label>
          {passwordError && <p className="error-text" role="alert">{passwordError}</p>}
          <div className="account-form-actions">
            <button type="submit" className="button secondary" disabled={savingPassword}>
              {savingPassword && <LoaderCircle className="spin" size={17} />}Изменить пароль
            </button>
            {passwordNotice && <p className="form-notice" role="status"><Check size={17} aria-hidden />{passwordNotice}</p>}
          </div>
        </form>}
      </section>
    </> : !loadError && <p className="chat-status" role="status"><LoaderCircle size={18} className="spin" />Загружаю профиль…</p>}
  </section>
}
