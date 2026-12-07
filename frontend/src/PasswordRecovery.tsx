import { ArrowLeft, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, errorText } from './api'

export function PasswordRecovery({ mode, email, onLogin, onRequest }: {
  mode: 'forgot' | 'reset'; email: string; onLogin: () => void; onRequest: () => void
}) {
  const [resetToken] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token') ?? '')
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const reset = mode === 'reset'

  useEffect(() => {
    if (reset) history.replaceState(history.state, '', location.pathname)
    heading.current?.focus({ preventScroll: true })
    return () => pending.current?.abort()
  }, [reset])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    if (reset && (Array.from(password).length < 8 || new TextEncoder().encode(password).length > 72)) {
      setError('Используйте от 8 символов и не более 72 байт.')
      return
    }
    if (reset && password !== form.get('confirm')) {
      setError('Пароли не совпадают.')
      return
    }
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError('')
    try {
      if (reset) await api.resetPassword(resetToken, password, request.signal)
      else await api.forgotPassword(String(form.get('email')).trim(), request.signal)
      if (!request.signal.aborted) setSent(true)
    } catch (reason) {
      if (!request.signal.aborted) setError(errorText(reason))
    } finally {
      if (!request.signal.aborted) { pending.current = null; setBusy(false) }
    }
  }

  return <>
    <button className="text-button" type="button" onClick={onLogin}><ArrowLeft size={16} aria-hidden />Ко входу</button>
    <div className="auth-intro">
      <h1 ref={heading} tabIndex={-1}>{reset ? 'Задайте новый пароль' : 'Восстановление пароля'}</h1>
      <p>{reset ? 'После смены пароля войдите снова.' : 'Укажите электронную почту, которую использовали при регистрации.'}</p>
    </div>
    {sent ? <p className="form-notice" role="status">{reset ? 'Пароль изменён. Можно войти с новым паролем.'
      : 'Если для этого адреса настроен вход по паролю, письмо придёт на почту.'}</p>
      : reset && !resetToken ? <p className="error-text" role="alert">Ссылка для сброса пароля недоступна.</p>
        : <form className="form-stack auth-form" onSubmit={submit}>
          {reset ? <>
            <label className="field">Новый пароль<input type="password" name="password" autoComplete="new-password" required /></label>
            <label className="field">Повторите пароль<input type="password" name="confirm" autoComplete="new-password" required /></label>
          </> : <label className="field">Электронная почта
            <input type="email" name="email" autoComplete="username" defaultValue={email} required />
          </label>}
          {error && <p className="error-text" role="alert">{error}</p>}
          <button type="submit" className="button primary auth-submit" disabled={busy}>
            {busy && <LoaderCircle size={18} className="spin" aria-hidden />}
            {reset ? 'Сохранить новый пароль' : 'Отправить письмо'}
          </button>
        </form>}
    {reset && !sent && <button className="text-button" type="button" onClick={onRequest}>Запросить новую ссылку</button>}
  </>
}
