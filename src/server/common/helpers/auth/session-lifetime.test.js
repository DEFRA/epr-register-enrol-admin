import { audit } from '@defra/cdp-auditing'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest'

import * as cheerio from 'cheerio'

import { createServer } from '#/server/server.js'
import { recordLogs } from '#/test-helpers/record-logs.js'
import {
  sessionCookie,
  signIn,
  supportUser,
  useFakeEntra,
  userWithoutRole
} from '#/test-helpers/fake-entra.js'
import { resultsPage, useFakeBackend } from '#/test-helpers/fake-backend.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const minutes = (n) => n * 60 * 1000

// RA-857: these tests are about the four-hour lifetime and the token refresh,
// so they run with an idle timeout longer than either. The idle timeout has
// its own tests below.
const beyondTheseTests = String(minutes(300))

describe('A signed-in session', () => {
  let server
  let logs

  beforeAll(async () => {
    vi.resetModules()
    vi.stubEnv('SESSION_IDLE_TIMEOUT', beyondTheseTests)
    const { createServer: createFreshServer } =
      await import('#/server/server.js')
    server = await createFreshServer()
    logs = recordLogs(server)
    await server.initialize()
  })

  beforeEach(() => {
    logs.length = 0
    // /search, which these tests view, calls the backend.
    useFakeBackend(() => resultsPage([]))
  })

  const sessionEnded = () =>
    logs
      .filter(({ message }) => message.startsWith('Session ended'))
      .map(({ level, message }) => ({ level, message }))

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const signInAndWait = async (fakeEntra, user, wait) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { cookie } = await signIn(server, fakeEntra, user)
    vi.setSystemTime(Date.now() + wait)
    return cookie
  }

  const wait = (time) => vi.setSystemTime(Date.now() + time)

  const view = (cookie) =>
    server.inject({ url: '/search', headers: { cookie } })

  const refreshes = (fakeEntra) =>
    fakeEntra.tokenRequests.filter(
      (form) => form.get('grant_type') === 'refresh_token'
    )

  // The session lives in the server's cache, which expires entries by the
  // clock, so moving the clock is enough: no test waits four real hours.
  test('stays open for four hours after each page view, not after sign-in', async () => {
    const fakeEntra = useFakeEntra({ onRefresh: supportUser })
    const cookie = await signInAndWait(fakeEntra, supportUser, minutes(50))

    const atFiftyMinutes = await view(cookie)
    wait(minutes(239))
    const fourHoursFortyNineAfterSignIn = await view(cookie)

    expect(atFiftyMinutes.statusCode).toBe(200)
    expect(fourHoursFortyNineAfterSignIn.statusCode).toBe(200)
    expect(
      fourHoursFortyNineAfterSignIn.headers['set-cookie'].find((c) =>
        c.startsWith('session=')
      )
    ).toContain('Max-Age=14400')
  })

  test('ends four hours after the last page view', async () => {
    const fakeEntra = useFakeEntra({ onRefresh: supportUser })
    const cookie = await signInAndWait(fakeEntra, supportUser, minutes(180))

    await view(cookie)
    wait(minutes(241))

    expect((await view(cookie)).headers.location).toBe(
      '/auth/sign-in?returnTo=%2Fsearch'
    )
  })

  test('ends after four hours without a page view', async () => {
    const fakeEntra = useFakeEntra({ onRefresh: supportUser })
    const cookie = await signInAndWait(fakeEntra, supportUser, minutes(241))

    expect((await view(cookie)).headers.location).toBe(
      '/auth/sign-in?returnTo=%2Fsearch'
    )
  })

  test('refreshes the token near the end of its hour and carries on', async () => {
    const fakeEntra = useFakeEntra({ onRefresh: supportUser })
    const cookie = await signInAndWait(fakeEntra, supportUser, minutes(56))

    const first = await view(cookie)
    const second = await view(cookie)

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    expect(refreshes(fakeEntra)).toHaveLength(1)
  })

  test('loses access at the next refresh once removed from the group, with no deploy', async () => {
    const fakeEntra = useFakeEntra({ onRefresh: userWithoutRole })
    const cookie = await signInAndWait(fakeEntra, supportUser, minutes(56))

    const response = await view(cookie)

    expect(response.statusCode).toBe(403)
    expect(response.payload).toContain('You do not have access')
    expect(vi.mocked(audit).mock.calls.at(-1)[0].event.action).toBe('forbidden')
  })

  test('ends, and asks the user to sign in again, when the provider refuses to refresh', async () => {
    const fakeEntra = useFakeEntra({ onRefresh: null })
    const cookie = await signInAndWait(fakeEntra, supportUser, minutes(56))

    const first = await view(cookie)
    const second = await view(cookie)

    expect(first.headers.location).toBe('/auth/sign-in?returnTo=%2Fsearch')
    expect(second.headers.location).toBe('/auth/sign-in?returnTo=%2Fsearch')
    expect(refreshes(fakeEntra)).toHaveLength(1)
    expect(sessionEnded()).toEqual([
      {
        level: 'error',
        message: `Session ended for user ${supportUser.oid}, token not refreshed: invalid_grant`
      }
    ])
  })

  test('with the stub, which issues no refresh tokens, ends after about an hour', async () => {
    const fakeEntra = useFakeEntra({ issueRefreshTokens: false })
    const cookie = await signInAndWait(fakeEntra, supportUser, minutes(56))

    expect((await view(cookie)).statusCode).toBe(302)
    expect(refreshes(fakeEntra)).toHaveLength(0)
    expect(sessionEnded().map(({ level }) => level)).toEqual(['info'])
  })
})

describe('A signed-in session with Entra ID', () => {
  const tenantId = '00000000-0000-4000-8000-00000000d0d0'
  const tenant = `https://login.microsoftonline.com/${tenantId}/v2.0`
  let server
  let logs

  beforeAll(async () => {
    vi.resetModules()
    vi.stubEnv('AUTH_PROVIDER', 'defra-dev')
    vi.stubEnv('ENTRA_TENANT_ID', tenantId)
    vi.stubEnv('SESSION_IDLE_TIMEOUT', beyondTheseTests)
    const { createServer: createDevServer } = await import('#/server/server.js')
    server = await createDevServer()
    logs = recordLogs(server)
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  test('logs an error when a refresh token it asked for never came', async () => {
    const fakeEntra = useFakeEntra({
      issuer: tenant,
      issueRefreshTokens: false
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    const { cookie } = await signIn(server, fakeEntra, supportUser)
    vi.setSystemTime(Date.now() + minutes(56))

    const response = await server.inject({
      url: '/search',
      headers: { cookie }
    })

    expect(response.headers.location).toBe('/auth/sign-in?returnTo=%2Fsearch')
    expect(
      logs.filter(({ message }) => message.startsWith('Session ended'))
    ).toEqual([
      {
        level: 'error',
        message: `Session ended for user ${supportUser.oid}, token not refreshed: no refresh token`
      }
    ])
  })
})

describe('A signed-in session left idle (RA-857)', () => {
  let server
  let logs

  beforeAll(async () => {
    server = await createServer()
    logs = recordLogs(server)
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    logs.length = 0
    useFakeBackend(() => resultsPage([]))
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const wait = (time) => vi.setSystemTime(Date.now() + time)
  const nowInSeconds = () => Math.floor(Date.now() / 1000)

  const view = (cookie) =>
    server.inject({ url: '/search', headers: { cookie } })

  const messages = (level) =>
    logs.filter((log) => log.level === level).map(({ message }) => message)

  // Sign in, view a page, then leave the browser for twenty minutes.
  const signInAndGoIdle = async (fakeEntra, user) => {
    const signedIn = await signIn(server, fakeEntra, user)
    await view(signedIn.cookie)
    wait(minutes(20))
    const idle = await view(signedIn.cookie)
    return { signedIn, idle, cookie: sessionCookie(idle) }
  }

  test('stays open while the user makes a request at least every 20 minutes', async () => {
    const { cookie } = await signIn(
      server,
      useFakeEntra({ onRefresh: supportUser }),
      supportUser
    )

    const responses = []
    for (let i = 0; i < 4; i++) {
      responses.push(await view(cookie))
      wait(minutes(19))
    }

    expect(responses.map(({ statusCode }) => statusCode)).toEqual([
      200, 200, 200, 200
    ])
  })

  test('ends after 20 minutes without a request, and goes to sign-in', async () => {
    const { signedIn, idle } = await signInAndGoIdle(
      useFakeEntra(),
      supportUser
    )

    expect(idle.headers.location).toBe('/auth/sign-in?returnTo=%2Fsearch')
    expect((await view(signedIn.cookie)).headers.location).toBe(
      '/auth/sign-in?returnTo=%2Fsearch'
    )
    expect(messages('info')).toContain(
      `Session ended for user ${supportUser.oid}, idle for too long`
    )
  })

  test('the next sign-in asks the provider for credentials again', async () => {
    const fakeEntra = useFakeEntra()
    const { cookie } = await signInAndGoIdle(fakeEntra, supportUser)
    wait(minutes(1))

    const again = await signIn(
      server,
      fakeEntra,
      { ...supportUser, auth_time: nowInSeconds() },
      { cookie }
    )

    expect(again.authorizeUrl.searchParams.get('prompt')).toBe('login')
    expect(again.authorizeUrl.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/auth/callback'
    )
    expect(again.callback.headers.location).toBe('/search')
    expect((await view(again.cookie)).statusCode).toBe(200)
  })

  test('once signed in again, the next sign-in asks for nothing extra', async () => {
    const fakeEntra = useFakeEntra()
    const { cookie } = await signInAndGoIdle(fakeEntra, supportUser)
    wait(minutes(1))
    const again = await signIn(
      server,
      fakeEntra,
      { ...supportUser, auth_time: nowInSeconds() },
      { cookie }
    )

    const start = await server.inject({
      url: '/auth/sign-in/entra',
      headers: { cookie: again.cookie }
    })

    expect(new URL(start.headers.location).searchParams.has('prompt')).toBe(
      false
    )
  })

  test('refuses a sign-in the provider made before the session went idle', async () => {
    const fakeEntra = useFakeEntra()
    const signedInAt = nowInSeconds()
    const { cookie } = await signInAndGoIdle(fakeEntra, supportUser)
    vi.mocked(audit).mockClear()

    const again = await signIn(
      server,
      fakeEntra,
      { ...supportUser, auth_time: signedInAt },
      { cookie }
    )

    expect(again.callback.statusCode).toBe(401)
    expect(
      cheerio.load(again.callback.payload)('.govuk-error-summary').text()
    ).toContain('We could not sign you in. Try again.')
    expect(messages('warn')).toContain(
      `Sign-in failed: user ${supportUser.oid} did not sign in again after an idle timeout`
    )
    expect(vi.mocked(audit).mock.calls.map(([event]) => event)).toEqual([
      {
        event: {
          category: 'access',
          subCategory: 'sso',
          action: 'sign-in-failed'
        },
        context: { reason: 'not-reauthenticated' },
        user: { id: supportUser.oid, email: supportUser.preferred_username }
      }
    ])
    expect((await view(cookie)).statusCode).toBe(302)
  })

  test('still asks for credentials again after a refused sign-in', async () => {
    const fakeEntra = useFakeEntra()
    const signedInAt = nowInSeconds()
    const { cookie } = await signInAndGoIdle(fakeEntra, supportUser)
    await signIn(
      server,
      fakeEntra,
      { ...supportUser, auth_time: signedInAt },
      { cookie }
    )
    wait(minutes(1))

    const again = await signIn(
      server,
      fakeEntra,
      { ...supportUser, auth_time: nowInSeconds() },
      { cookie }
    )

    expect(again.authorizeUrl.searchParams.get('prompt')).toBe('login')
    expect(again.callback.headers.location).toBe('/search')
  })

  test('lets in a sign-in whose auth_time is a few seconds before the timeout (clock skew)', async () => {
    const fakeEntra = useFakeEntra()
    const { cookie } = await signInAndGoIdle(fakeEntra, supportUser)

    const again = await signIn(
      server,
      fakeEntra,
      { ...supportUser, auth_time: nowInSeconds() - 5 },
      { cookie }
    )

    expect(again.callback.headers.location).toBe('/search')
  })

  test('lets in, with a warning, a sign-in whose token does not say when the user signed in', async () => {
    const fakeEntra = useFakeEntra()
    const { cookie } = await signInAndGoIdle(fakeEntra, supportUser)

    const again = await signIn(server, fakeEntra, supportUser, { cookie })

    expect(again.callback.headers.location).toBe('/search')
    expect(messages('warn')).toContain(
      `Sign-in after an idle timeout for user ${supportUser.oid} has no auth_time, so re-authentication cannot be confirmed`
    )
  })
})
