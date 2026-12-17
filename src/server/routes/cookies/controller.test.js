import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import * as cheerio from 'cheerio'

import { createServer } from '#/server/server.js'
import { config } from '#/config/config.js'

describe('The cookies page', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  const cookiesPage = async () => {
    const response = await server.inject({ method: 'GET', url: '/cookies' })
    return { response, $: cheerio.load(response.payload) }
  }

  test('shows without signing in', async () => {
    const { response, $ } = await cookiesPage()

    expect(response.statusCode).toBe(200)
    expect($('h1').text()).toBe('Cookies')
    expect($('title').text()).toContain(config.get('serviceName'))
  })

  test('lists only the session and CSRF cookies, with when each expires', async () => {
    const { $ } = await cookiesPage()
    const rows = $('.govuk-table__body .govuk-table__row')
      .map((_, row) =>
        $(row)
          .find('td')
          .map((_, cell) => $(cell).text().trim())
          .get()
          .join(' | ')
      )
      .get()

    expect($('.govuk-table')).toHaveLength(1)
    expect(rows).toEqual([
      'session | Keeps you signed in | 4 hours',
      'crumb | Stops other websites sending requests to this service as you | When you close your browser'
    ])
  })

  test('says there are no analytics cookies and offers no choice', async () => {
    const { $ } = await cookiesPage()

    expect($('main').text()).toContain('We do not use analytics cookies')
    expect($('form')).toHaveLength(0)
  })

  test('takes no cookie choice', async () => {
    const response = await server.inject({ method: 'POST', url: '/cookies' })

    expect(response.statusCode).toBe(404)
  })
})
