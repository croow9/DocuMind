import { LoaderCircle } from 'lucide-react'
import type { OAuthProvider } from './api'
import { oauthNames } from './oauth'

const providerOrder = ['google', 'github'] as const

function ProviderMark({ provider }: { provider: OAuthProvider }) {
  if (provider === 'github') return <svg viewBox="0 0 16 16" width="19" height="19" fill="currentColor" aria-hidden="true">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.65 7.65 0 0 1 8 3.86c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>

  return <svg viewBox="0 0 48 48" width="21" height="21" aria-hidden="true">
    <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h12.4c-.5 2.8-2.1 5.2-4.5 6.8v5.6h7.3c4.3-3.9 6.9-9.7 6.9-16.4z" />
    <path fill="#34A853" d="M24 47c6.2 0 11.4-2 15.2-6.1l-7.3-5.6c-2 1.4-4.7 2.3-7.9 2.3-6 0-11.1-4-12.9-9.4H3.5v5.8C7.2 41.7 15 47 24 47z" />
    <path fill="#FBBC05" d="M11.1 28.2c-.5-1.4-.7-2.8-.7-4.2s.2-2.9.7-4.2V14H3.5a23 23 0 0 0 0 20z" />
    <path fill="#EA4335" d="M24 10.4c3.4 0 6.4 1.2 8.8 3.4l6.6-6.6A22 22 0 0 0 24 1C15 1 7.2 6.3 3.5 14l7.6 5.8c1.8-5.4 6.9-9.4 12.9-9.4z" />
  </svg>
}

export function OAuthButtons({ available, pending, disabled, onSelect }: {
  available: OAuthProvider[] | null; pending: OAuthProvider | null; disabled: boolean
  onSelect: (provider: OAuthProvider) => void
}) {
  const missing = available ? providerOrder.filter((provider) => !available.includes(provider)) : []
  return <div className="auth-external" role="group" aria-label="Вход через другой аккаунт">
    <div className="auth-divider" aria-hidden="true">или</div>
    <div className="auth-providers">
      {providerOrder.map((provider) => <button key={provider} type="button" className="button secondary auth-provider"
        disabled={disabled || !available?.includes(provider)} onClick={() => onSelect(provider)}>
        {pending === provider ? <LoaderCircle size={19} className="spin" aria-hidden /> : <ProviderMark provider={provider} />}
        Продолжить с {oauthNames[provider]}
      </button>)}
    </div>
    {missing.length > 0 && <p className="auth-provider-note" role="status">Вход через {missing.map((provider) => oauthNames[provider]).join(' и ')} пока недоступен.</p>}
  </div>
}
