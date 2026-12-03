import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  endIdleSession,
  isSessionIdle,
  reauthRequiredAt,
  touchLastActivity
} from './session-idle-timeout.js'

// A stand-in for yar's session store: get, set and reset are all these use.
const fakeYar = (store = {}) => ({
  store,
  get: (key) => store[key],
  set: (key, value) => {
    store[key] = value
  },
  reset() {
    for (const key of Object.keys(store)) {
      delete store[key]
    }
  }
})

const TIMEOUT = 20 * 60 * 1000
const NOW = new Date('2026-12-03T10:00:00Z').getTime()

describe('The session idle timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  test('a session with no request recorded yet is not idle', () => {
    expect(isSessionIdle(fakeYar(), TIMEOUT)).toBe(false)
  })

  test('a session used within the timeout is not idle', () => {
    const yar = fakeYar({ lastActivityAt: NOW - TIMEOUT + 1 })

    expect(isSessionIdle(yar, TIMEOUT)).toBe(false)
  })

  test('a session unused for exactly the timeout is idle', () => {
    const yar = fakeYar({ lastActivityAt: NOW - TIMEOUT })

    expect(isSessionIdle(yar, TIMEOUT)).toBe(true)
  })

  test('recording a request stamps the time now', () => {
    const yar = fakeYar({ lastActivityAt: NOW - TIMEOUT })

    touchLastActivity(yar)

    expect(yar.store.lastActivityAt).toBe(NOW)
    expect(isSessionIdle(yar, TIMEOUT)).toBe(false)
  })

  test('ending an idle session empties it and records when it ended', () => {
    const yar = fakeYar({ auth: { user: {} }, lastActivityAt: NOW - TIMEOUT })

    endIdleSession(yar)

    expect(yar.store).toEqual({ reauthRequiredAt: NOW })
    expect(reauthRequiredAt(yar)).toBe(NOW)
  })

  test('a session that never went idle asks for no re-authentication', () => {
    expect(reauthRequiredAt(fakeYar())).toBeUndefined()
  })
})
