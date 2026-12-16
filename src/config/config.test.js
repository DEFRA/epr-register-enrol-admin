import { afterEach, describe, expect, test, vi } from 'vitest'

async function loadConfig(nodeEnv) {
  vi.resetModules()
  vi.stubEnv('NODE_ENV', nodeEnv)
  return (await import('./config.js')).config
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('Config defaults in production', () => {
  test('logs in ECS format for the CDP log pipeline', async () => {
    const config = await loadConfig('production')

    expect(config.get('log.format')).toBe('ecs')
    expect(config.get('log.enabled')).toBe(true)
  })

  test('removes credentials, cookies and search terms from request logs', async () => {
    const config = await loadConfig('production')

    expect(config.get('log.redact')).toEqual([
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers',
      'req.query.q',
      'req.query.returnTo',
      'req.headers.referer'
    ])
  })

  test('uses Redis for sessions and secure cookies', async () => {
    const config = await loadConfig('production')

    expect(config.get('session.cache.engine')).toBe('redis')
    expect(config.get('session.cookie.secure')).toBe(true)
    expect(config.get('cookieConsent.policy.isSecure')).toBe(true)
  })
})

describe('Config defaults in local development', () => {
  test('logs readably, keeps sessions in memory and allows plain HTTP cookies', async () => {
    const config = await loadConfig('development')

    expect(config.get('isDevelopment')).toBe(true)
    expect(config.get('log.format')).toBe('pino-pretty')
    expect(config.get('log.redact')).toEqual([
      'req.query.q',
      'req.query.returnTo',
      'req.headers.referer',
      'res.headers.location'
    ])
    expect(config.get('session.cache.engine')).toBe('memory')
    expect(config.get('session.cookie.secure')).toBe(false)
    expect(config.get('cookieConsent.policy.isSecure')).toBe(false)
  })
})

describe('The cookie consent Secure flag', () => {
  test('can be turned off for a production build served over plain HTTP', async () => {
    vi.stubEnv('COOKIE_CONSENT_SECURE', 'false')

    const config = await loadConfig('production')

    expect(config.get('cookieConsent.policy.isSecure')).toBe(false)
  })

  test('can be turned on for a development build', async () => {
    vi.stubEnv('COOKIE_CONSENT_SECURE', 'true')

    const config = await loadConfig('development')

    expect(config.get('cookieConsent.policy.isSecure')).toBe(true)
  })
})

describe('The backend URL', () => {
  test('without a scheme stops the service starting, not the first search', async () => {
    vi.stubEnv('BACKEND_URL', 'backend.example.com')

    await expect(loadConfig('development')).rejects.toThrow(
      'must be an http or https URL'
    )
  })

  test('with an http or https scheme is accepted', async () => {
    vi.stubEnv('BACKEND_URL', 'https://backend.example.com')

    const config = await loadConfig('development')

    expect(config.get('backendApi.url')).toBe('https://backend.example.com')
  })
})

describe('The management-be URL', () => {
  test('without a scheme stops the service starting, not the first search', async () => {
    vi.stubEnv('MANAGEMENT_API_URL', 'management-be.example.com')

    await expect(loadConfig('development')).rejects.toThrow(
      'must be an http or https URL'
    )
  })
})
