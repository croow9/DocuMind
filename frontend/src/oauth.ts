import type { OAuthProvider } from './api'
import type { AuthMode } from './AuthPage'

export const oauthNames = { google: 'Google', github: 'GitHub' } satisfies Record<OAuthProvider, string>

export function saveOAuthDestination(provider: OAuthProvider, mode: AuthMode, returnPath: string) {
  sessionStorage.setItem(`documind-oauth:${provider}`, JSON.stringify({ mode, returnPath }))
}

export function clearOAuthDestination(provider: OAuthProvider) {
  sessionStorage.removeItem(`documind-oauth:${provider}`)
}

export function readOAuthReturn() {
  const provider = location.pathname.split('/')[3]
  if ((provider !== 'google' && provider !== 'github') || location.pathname !== `/auth/callback/${provider}`) return null
  const params = new URLSearchParams(location.search)
  let mode: AuthMode = 'login'
  let returnPath = '/'
  try {
    const saved = JSON.parse(sessionStorage.getItem(`documind-oauth:${provider}`) ?? 'null')
    if (saved?.mode === 'register') mode = 'register'
    if (typeof saved?.returnPath === 'string') returnPath = saved.returnPath
  } catch { /* use the default destination */ }
  return { provider, mode, returnPath, code: params.get('code'), state: params.get('state'), error: params.get('error') } as const
}
