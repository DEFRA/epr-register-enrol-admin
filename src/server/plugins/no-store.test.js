import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { createServer } from '#/server/server.js'

describe('Every page', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('tells the browser not to keep a copy', async () => {
    const response = await server.inject('/auth/sign-in')

    expect(response.headers['cache-control']).toBe('no-store')
  })

  test('leaves responses that are not pages alone', async () => {
    const response = await server.inject('/health')

    expect(response.headers['cache-control']).not.toBe('no-store')
  })
})
