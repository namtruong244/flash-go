import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, queryClient, tokenKey, deviceKey, useApi, base } from '../api/client'
import type { User } from '../api/models'
import { Loading, Problem, Logo } from '../design-system'
import { Onboarding, Welcome } from '../features/onboarding/Onboarding'

const domain = import.meta.env.VITE_COGNITO_DOMAIN?.replace(/\/$/, '')
const client = import.meta.env.VITE_COGNITO_CLIENT_ID
const redirect = import.meta.env.VITE_COGNITO_REDIRECT_URI || location.origin + '/auth/callback'
export const local =
  import.meta.env.DEV &&
  !domain &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) &&
  base === '/v1'
const demo = local && import.meta.env.VITE_DEMO_MODE === '1'
const Session = createContext<User | null>(null)
export const useUser = () => useContext(Session)!
export function signOut(expired = false) {
  const hosted = sessionStorage.getItem('flash-go.hosted')
  for (const k of [tokenKey, deviceKey, 'flash-go.pkce', 'flash-go.hosted']) sessionStorage.removeItem(k)
  queryClient.clear()
  if (expired) sessionStorage.setItem('flash-go.expired', 'Your session expired. Please sign in again.')
  location.replace(
    hosted && domain && !expired
      ? domain +
          '/logout?' +
          new URLSearchParams({ client_id: client, logout_uri: location.origin + '/' })
      : '/',
  )
}
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
export async function google() {
  if (!client || !domain || !domain.startsWith('https://'))
    throw Error('Google sign-in has not been configured for this site.')
  const verifier = encode(crypto.getRandomValues(new Uint8Array(48))),
    state = crypto.randomUUID()
  const challenge = encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  )
  sessionStorage.setItem('flash-go.pkce', JSON.stringify({ verifier, state }))
  location.assign(
    domain +
      '/oauth2/authorize?' +
      new URLSearchParams({
        response_type: 'code',
        client_id: client,
        redirect_uri: redirect,
        scope: 'openid email profile',
        state,
        identity_provider: 'Google',
        code_challenge_method: 'S256',
        code_challenge: challenge,
      }),
  )
}
async function callback() {
  const p = new URLSearchParams(location.search)
  const { state, verifier } = JSON.parse(sessionStorage.getItem('flash-go.pkce') || '{}')
  sessionStorage.removeItem('flash-go.pkce')
  if (!state || p.get('state') !== state || !verifier || !p.has('code') || !domain)
    throw Error('This sign-in link is invalid. Please try again.')
  const res = await fetch(domain + '/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: client,
      code: p.get('code')!,
      redirect_uri: redirect,
      code_verifier: verifier,
    }),
  })
  if (!res.ok) throw Error('Google sign-in failed. Please try again.')
  return (await res.json()).access_token
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(!demo && Boolean(sessionStorage.getItem(tokenKey)))
  const [error, setError] = useState(sessionStorage.getItem('flash-go.expired') || '')
  const [loading, setLoading] = useState(demo || location.pathname === '/auth/callback')
  const startedDemo = useRef(false)
  const user = useApi<User>('/me', active)
  async function login(token: string, hosted = false) {
    if (!token || (!local && token === 'dev')) throw Error('Invalid sign-in response.')
    sessionStorage.removeItem(deviceKey)
    sessionStorage.setItem(tokenKey, token)
    if (hosted) sessionStorage.setItem('flash-go.hosted', 'yes')
    try {
      const session = await api<{ deviceSessionId: string }>('/auth/sessions/register', 'POST', {
        clientType: 'web',
      })
      if (!session?.deviceSessionId) throw Error('Could not register this browser.')
      sessionStorage.setItem(deviceKey, session.deviceSessionId)
      setActive(true)
    } catch (e) {
      sessionStorage.removeItem(tokenKey)
      throw e
    }
  }
  useEffect(() => {
    sessionStorage.removeItem('flash-go.expired')
    const expire = () => signOut(true)
    window.addEventListener('session-expired', expire)
    if (demo && !startedDemo.current) {
      startedDemo.current = true
      void api<{ seeded: boolean; browserKey: string }>('/demo/status')
        .then((payload) => {
          if (!payload.seeded || !payload.browserKey) throw Error('Demo data is unavailable.')
          sessionStorage.setItem('flash-go.demo-key', payload.browserKey)
          return login('dev')
        })
        .catch(() => setError('The local demo API is unavailable. Start Flash Go with scripts/demo.sh.'))
        .finally(() => setLoading(false))
    } else if (!demo && location.pathname === '/auth/callback') {
      const token = callback()
      window.history.replaceState(null, '', '/')
      void token
        .then((t) => login(t, true))
        .catch((err) => setError(err.message))
        .finally(() => setLoading(false))
    }
    return () => window.removeEventListener('session-expired', expire)
  }, [])
  if (loading || (active && user.isPending)) return <Loading boot />
  if (!active && demo)
    return (
      <>
        <Logo />
        <Problem
          error={new Error(error || 'Demo data is unavailable.')}
          retry={() => location.reload()}
        />
      </>
    )
  if (!active) return <Welcome error={error} login={login} />
  if (!user.data)
    return (
      <>
        <Logo />
        <Problem error={user.error} retry={user.refetch} />
        <button onClick={() => signOut()}>Sign out</button>
      </>
    )
  return (
    <Session.Provider value={user.data}>
      {demo && (
        <div className="local-demo-banner" role="status">
          Local demo · sample data · AI and media use fixtures
        </div>
      )}
      {user.data.onboardingCompleted ? children : <Onboarding />}
    </Session.Provider>
  )
}
