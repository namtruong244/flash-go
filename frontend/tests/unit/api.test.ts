import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APIError, api, deviceKey, mediaUrl, params, tokenKey } from '../../src/api/client'

describe('Flash Go REST transport', () => {
  const request = vi.fn<typeof fetch>()
  beforeEach(() => {
    sessionStorage.clear()
    request.mockReset()
    vi.stubGlobal('fetch', request)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('sends bearer and device session headers for a scoped request', async () => {
    sessionStorage.setItem(tokenKey, 'fixture-access')
    sessionStorage.setItem(deviceKey, 'fixture-device')
    request.mockResolvedValue(new Response('{"displayName":"Learner"}'))
    const controller = new AbortController()
    await expect(api('/me', 'PATCH', { displayName: 'Learner' }, controller.signal))
      .resolves.toEqual({ displayName: 'Learner' })
    expect(request).toHaveBeenCalledWith('/v1/me', {
      method: 'PATCH', signal: controller.signal,
      headers: {
        Authorization: 'Bearer fixture-access',
        'X-Device-Session-Id': 'fixture-device',
        'Content-Type': 'application/json',
      },
      body: '{"displayName":"Learner"}',
    })
  })

  it('surfaces a device revocation to the active session once', async () => {
    const listener = vi.fn()
    window.addEventListener('session-expired', listener)
    sessionStorage.setItem(tokenKey, 'fixture-access')
    request.mockResolvedValue(new Response('{"code":"device_session_invalid","message":"Sign in again."}', { status: 401 }))
    try {
      await expect(api('/me')).rejects.toMatchObject({ status: 401, code: 'device_session_invalid' })
      expect(listener).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('session-expired', listener)
    }
  })

  it('does not treat an HTML failure or 204 as JSON', async () => {
    request.mockResolvedValueOnce(new Response('<html>edge error</html>', { status: 502 }))
    request.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await expect(api('/me')).rejects.toBeInstanceOf(APIError)
    await expect(api('/study/sessions/s/pause', 'POST')).resolves.toBeUndefined()
  })

  it('escapes cursor and query strings and rejects unsafe media protocols', () => {
    const value = '日本語 & notes'
    expect(new URLSearchParams(params({ q: value, limit: 0, empty: '', extra: undefined })).get('q')).toBe(value)
    expect(params({ limit: 0 })).toBe('?limit=0')
    expect(mediaUrl('javascript:alert(1)')).toBe('')
    expect(mediaUrl('http://public-cache.example.test/file.mp3')).toBe('')
    expect(mediaUrl('https://cdn.example.test/audio.mp3')).toBe('https://cdn.example.test/audio.mp3')
  })
})
