import { QueryClient, useQuery } from '@tanstack/react-query'
import type { Deck, NoteType, Preset } from './models'

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 15000, refetchOnWindowFocus: false } },
})
export const base = (import.meta.env.VITE_API_BASE_URL || '/v1').replace(/\/$/, '')
export const tokenKey = 'flash-go.access'
export const deviceKey = 'flash-go.device'
export class APIError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
export function params(values: Record<string, string | number | undefined>) {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(values)) if (v !== undefined && v !== '') q.set(k, String(v))
  return q.size ? '?' + q : ''
}
export async function api<T = void>(
  path: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
  idempotencyKey?: string,
): Promise<T> {
  const token = sessionStorage.getItem(tokenKey),
    session = sessionStorage.getItem(deviceKey)
  const res = await fetch(base + path, {
    method,
    signal,
    headers: {
      ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(session && { 'X-Device-Session-Id': session }),
      ...(data !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  const body = await res.text()
  let json
  try {
    json = body ? JSON.parse(body) : undefined
  } catch {
    throw new APIError(
      res.status,
      'BAD_RESPONSE',
      'The API returned an unexpected response. Check your connection.',
    )
  }
  if (!res.ok) {
    if (
      res.status === 401 &&
      token &&
      path != '/auth/sessions/register' &&
      sessionStorage.getItem(tokenKey) === token
    )
      window.dispatchEvent(new Event('session-expired'))
    throw new APIError(
      res.status,
      json?.code ?? 'REQUEST_FAILED',
      json?.message || 'Could not complete the request (' + res.status + ').',
    )
  }
  return json
}
export function useApi<T>(path: string, enabled = true) {
  return useQuery({
    queryKey: [path],
    queryFn: ({ signal }) => api<T>(path, 'GET', undefined, signal),
    enabled,
  })
}
export const useTypes = () => useApi<{ noteTypes: NoteType[] }>('/note-types')
export const useDecks = (status = 'active') =>
  useApi<{ decks: Deck[]; totalCards: number; totalDecks: number }>('/decks?status=' + status)
export const usePresets = () => useApi<{ presets: Preset[] }>('/fsrs-presets')
export const refresh = () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] != '/me' })
export function mediaUrl(raw?: string | null) {
  if (!raw) return ''
  try {
    const u = new URL(raw, base.startsWith('http') ? base : location.origin)
    if (
      u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    )
      return u.href
  } catch {
    /* An invalid URL is not usable media. */
  }
  return ''
}
export function preload(urls: string[]) {
  const resources: Array<HTMLAudioElement | HTMLImageElement> = []
  for (const raw of new Set(urls)) {
    const url = mediaUrl(raw)
    if (!url) continue
    const resource = /\.(webm|ogg|wav|mp3|m4a)(?:$|\?)/i.test(url) ? new Audio() : new Image()
    resource.src = url
    resources.push(resource)
  }
  return resources
}
