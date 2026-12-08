import { ArrowLeft, ArrowRight, CircleAlert, Eye, EyeOff, FileText, LoaderCircle, Moon, Sun } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import { api, ApiError, errorText } from './api'
import type { OAuthProvider, Session } from './api'
import { OAuthButtons } from './OAuthButtons'
import { PasswordRecovery } from './PasswordRecovery'
import { oauthNames, saveOAuthDestination } from './oauth'
import './auth.css'

export const authPaths = { login: '/login', register: '/register', forgot: '/forgot-password', reset: '/reset-password' }
export type AuthMode = keyof typeof authPaths

function AuthBrand() {
  return <div className="auth-brand">
    <img src="/mark.svg" alt="" width="38" height="38" />
    <span className="wordmark">DocuMind</span>
  </div>
}

function AuthStory() {
  return <aside className="auth-story" aria-labelledby="auth-story-title">
    <AuthBrand />
    <div className="auth-story-content">
      <h2 id="auth-story-title">Ответы, которые<br />можно проверить.</h2>
      <p>Задайте вопрос по своим документам и откройте фрагмент, на котором основан ответ.</p>
      <figure className="auth-figure">
        <img src="/archive.webp" alt="" className="auth-archive" fetchPriority="high" />
        <figcaption className="auth-example">
          <div className="auth-example-answer">
            <span>Пример ответа</span>
            <p>Итоговый отчёт нужно сдать до 15 апреля. <sup>1</sup></p>
          </div>
          <div className="auth-example-source">
            <FileText size={17} strokeWidth={1.7} aria-hidden />
            <div>
              <p>Положение о проекте, стр. 4</p>
              <blockquote>«Итоговый отчёт подаётся <mark>до 15 апреля</mark>».</blockquote>
            </div>
          </div>
        </figcaption>
      </figure>
    </div>
  </aside>
}

function navigate(event: MouseEvent<HTMLAnchorElement>, action: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  action()
}

export function AuthPage({ mode, returnPath, oauthReturnPath, expiredEmail, reason, dark, oauthCallback, oauthError, onMode, onBack, onTheme,
  onSession, onDismissOAuthError }: {
  mode: AuthMode; returnPath: string; oauthReturnPath: string; expiredEmail: string; reason?: string; dark: boolean
  oauthCallback: OAuthProvider | null; oauthError: string; onDismissOAuthError: () => void
  onMode: (mode: AuthMode) => void; onBack: () => void; onTheme: () => void; onSession: (session: Session) => void
}) {
  const [email, setEmail] = useState(expiredEmail)
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [passwordError, setPasswordError] = useState(false)
  const [providers, setProviders] = useState<OAuthProvider[] | null>(null)
  const [openingProvider, setOpeningProvider] = useState<OAuthProvider | null>(null)
  const [providerError, setProviderError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const register = mode === 'register'
  const recovery = mode === 'forgot' || mode === 'reset'

  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    const previous = document.title
    document.title = `${recovery ? 'Восстановление пароля' : register ? 'Регистрация' : 'Вход'} | DocuMind`
    return () => { document.title = previous }
  }, [recovery, register])
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    api.oauthProviders(controller.signal).then(setProviders).catch(() => {
      if (!controller.signal.aborted) setProviders([])
    })
    return () => controller.abort()
  }, [])

  function changeMode(next: AuthMode) {
    setPassword('')
    setVisible(false)
    setPasswordError(false)
    setError('')
    setProviderError('')
    onDismissOAuthError()
    onMode(next)
  }

  async function connect(provider: OAuthProvider) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setOpeningProvider(provider)
    setProviderError('')
    onDismissOAuthError()
    try {
      const { authorization_url } = await api.oauthStart(provider, controller.signal)
      if (controller.signal.aborted) return
      saveOAuthDestination(provider, mode, oauthReturnPath)
      window.location.assign(authorization_url)
    } catch (reason) {
      if (!controller.signal.aborted) setProviderError(errorText(reason))
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setOpeningProvider(null)
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const fields = new FormData(event.currentTarget)
    const address = String(fields.get('email')).trim().toLowerCase()
    const secret = String(fields.get('password'))
    if (register) {
      const tooShort = Array.from(secret).length < 8
      if (tooShort || new TextEncoder().encode(secret).length > 72) {
        setError(tooShort ? 'Введите пароль длиной от 8 символов.' : 'Сократите пароль до 72 байт. Кириллица и эмодзи занимают больше одного байта.')
        setPasswordError(true)
        passwordInput.current?.focus()
        return
      }
    }

    const controller = new AbortController()
    const { signal } = controller
    pending.current = controller
    onDismissOAuthError()
    setEmail(address)
    setBusy(true)
    setError('')
    let created = false
    try {
      if (register) {
        await api.register(address, secret, signal)
        created = true
      }
      const session = await api.signIn(address, secret, signal)
      if (!signal.aborted) onSession(session)
    } catch (reason) {
      if (signal.aborted) return
      if (created) {
        changeMode('login')
        setError(`Аккаунт создан. Войдите с указанной почтой и паролем. ${errorText(reason)}`)
      } else if (reason instanceof ApiError && register && reason.status === 409) {
        setError('Аккаунт с этой почтой уже есть. Перейдите во «Вход».')
      } else {
        setError(errorText(reason))
      }
    } finally {
      if (!signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  return <main className="auth-screen">
    <AuthStory />
    <div className="auth-main">
      <header className="auth-toolbar">
        <div className="auth-mobile-brand"><AuthBrand /></div>
        <a className="auth-back button subtle" href={returnPath} onClick={(event) => navigate(event, onBack)}>
          <ArrowLeft size={17} aria-hidden />К демо
        </a>
        <button className="icon-button auth-theme" type="button" onClick={onTheme}
          aria-label={dark ? 'Включить светлую тему' : 'Включить тёмную тему'}>
          <span className="toggle-glyph theme-glyph" data-flipped={dark} aria-hidden="true">
            <Moon size={18} /><Sun size={19} />
          </span>
        </button>
      </header>
      <div className="auth-main-content">
        <div className="auth-flow">
          {recovery ? <PasswordRecovery key={mode} mode={mode} email={email}
            onLogin={() => changeMode('login')} onRequest={() => changeMode('forgot')} />
            : oauthCallback ? <div className="auth-intro auth-connecting" role="status">
            <h1 ref={heading} tabIndex={-1}>Вход через {oauthNames[oauthCallback]}</h1>
            <p><LoaderCircle size={18} className="spin" aria-hidden />Подтверждаю вход…</p>
          </div> : <>
            <nav className="auth-modes" aria-label="Вход и регистрация">
              {(['login', 'register'] as const).map((next) => <a key={next} href={authPaths[next]}
                aria-current={mode === next ? 'page' : undefined} aria-disabled={Boolean(busy || openingProvider) || undefined}
                onClick={(event) => {
                  if (busy || openingProvider) { event.preventDefault(); return }
                  navigate(event, () => { if (next !== mode) changeMode(next) })
                }}>{next === 'login' ? 'Вход' : 'Регистрация'}</a>)}
            </nav>
            <div className="auth-intro">
              <h1 ref={heading} tabIndex={-1}><span key={mode}>{register ? 'Создайте аккаунт' : 'Войдите в DocuMind'}</span></h1>
              <p>{reason || (register ? 'Загружайте документы и сохраняйте диалоги с источниками.'
                : expiredEmail ? 'Сессия истекла. Войдите снова, чтобы продолжить.'
                : 'Откройте свою библиотеку и продолжите диалоги.')}</p>
            </div>
            {oauthError && <p className="auth-error auth-return-error error-text" role="alert">
              <CircleAlert size={18} aria-hidden />{oauthError}
            </p>}
            <form onSubmit={submit} className="form-stack auth-form">
              <label className="field" htmlFor="auth-email">Электронная почта
                <input id="auth-email" type="email" name="email" required autoComplete="username" autoCapitalize="none"
                  placeholder="name@example.com" value={email} readOnly={busy}
                  onChange={(event) => { setEmail(event.target.value); if (!passwordError) setError('') }} />
              </label>
              <div className="field">
                <label htmlFor="auth-password">Пароль</label>
                <div className="auth-password">
                  <input ref={passwordInput} id="auth-password" type={visible ? 'text' : 'password'} name="password"
                    required autoComplete={register ? 'new-password' : 'current-password'} readOnly={busy} value={password}
                    aria-invalid={passwordError || undefined} aria-describedby={passwordError ? 'auth-error' : register ? 'auth-password-hint' : undefined}
                    onChange={(event) => { setPassword(event.target.value); setPasswordError(false); setError('') }} />
                  <button className="icon-button" type="button" onClick={() => setVisible(!visible)}
                    aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}>
                    <span className="toggle-glyph" data-flipped={visible} aria-hidden="true">
                      <Eye size={19} /><EyeOff size={19} />
                    </span>
                  </button>
                </div>
                {register && <small id="auth-password-hint">Не менее 8 символов</small>}
              </div>
              {error && <div className="auth-error error-text" id="auth-error" role="alert">
                <CircleAlert size={18} aria-hidden /><span>{error}</span>
              </div>}
              {!register && <a className="auth-forgot" href={authPaths.forgot} onClick={(event) => {
                if (busy) { event.preventDefault(); return }
                navigate(event, () => changeMode('forgot'))
              }}>Забыли пароль?</a>}
              <button type="submit" className="button primary wide auth-submit" disabled={busy || Boolean(openingProvider)}>
                {busy ? <LoaderCircle className="spin" size={18} aria-hidden /> : <ArrowRight size={18} aria-hidden />}
                {register ? 'Создать аккаунт' : 'Войти'}
              </button>
              {busy && <span className="sr-only" role="status">{register ? 'Создаю аккаунт…' : 'Выполняю вход…'}</span>}
            </form>
            <OAuthButtons available={providers} pending={openingProvider} disabled={busy || Boolean(openingProvider)}
              onSelect={(provider) => void connect(provider)} />
            {providerError && <p className="auth-error auth-provider-error error-text" role="alert">
              <CircleAlert size={18} aria-hidden />{providerError}
            </p>}
          </>}
        </div>
      </div>
    </div>
  </main>
}
