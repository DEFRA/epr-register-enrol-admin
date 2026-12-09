import * as cheerio from 'cheerio'
import { audit } from '@defra/cdp-auditing'
import { HttpResponse } from 'msw'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest'

import { createServer } from '#/server/server.js'
import { recordLogs } from '#/test-helpers/record-logs.js'
import { signIn, supportUser, useFakeEntra } from '#/test-helpers/fake-entra.js'
import {
  resultsPage,
  useFakeOperatorJourney
} from '#/test-helpers/fake-backend.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const API = '/admin/payments'

const payment = (overrides = {}) => ({
  paymentId: 'fab74f0c-1617-4c7d-8a5e-34599d617603',
  organisationId: '50025',
  method: 'GovUkPay',
  status: 'Succeeded',
  canonicalStatus: 'payment_succeeded',
  finished: true,
  paid: true,
  amountPence: 65600,
  paidAmountPence: 65600,
  paymentReference: 'PR/PK/EXP/50025',
  submissionReference: 'SUB-2026-0131',
  regulatorCode: 'EA',
  attempt: 4,
  govUkPayPaymentId: '9n7a1oge70ifgp7a8v1v4hspir',
  govUkPayService: 'EA',
  govUkPayCode: null,
  offlineChannel: null,
  paidAt: '2026-12-01T12:15:05Z',
  createdAt: '2026-12-01T12:14:40Z',
  updatedAt: '2026-12-01T12:15:05Z',
  applications: [
    {
      applicationReference: 'IYC-ORS-2026-00262',
      label: 'Ghent Recycling NV (004)',
      chargePence: 32800
    },
    {
      applicationReference: 'IYC-ORS-2026-00263',
      label: 'Vienna Recycling GmbH (005)',
      chargePence: 32800
    }
  ],
  ...overrides
})

const sentQuery = (request) => [...new URL(request.url).searchParams]
const text = ($, selector) => $(selector).text().replaceAll(/\s+/g, ' ').trim()
const tableRows = ($) =>
  $('[data-testid="results"] tbody tr')
    .map((_i, row) => [
      $(row)
        .find('td')
        .map((_j, cell) => $(cell).text().replaceAll(/\s+/g, ' ').trim())
        .get()
    ])
    .get()

describe('Searching payments', () => {
  let server
  let logs
  let cookie

  beforeAll(async () => {
    server = await createServer()
    logs = recordLogs(server)
    await server.initialize()
    ;({ cookie } = await signIn(server, useFakeEntra(), supportUser))
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    logs.length = 0
    vi.mocked(audit).mockClear()
  })

  const get = async (url) => {
    const response = await server.inject({ url, headers: { cookie } })
    return { response, $: cheerio.load(response.payload) }
  }

  test('Payments is its own item in the service navigation, marked as this page', async () => {
    useFakeOperatorJourney(API, () => resultsPage([]))

    const { $ } = await get('/search?type=payments')

    expect(
      $('.govuk-service-navigation__link[aria-current="page"]').text().trim()
    ).toBe('Payments')
    expect($('h1').text()).toBe('Search payments')
  })

  test("each payment's reference links to its page, or its ID when it has no reference (RA-861 AC01)", async () => {
    useFakeOperatorJourney(API, () =>
      resultsPage([
        payment(),
        payment({ paymentId: 'no-ref', paymentReference: null })
      ])
    )

    const { $ } = await get('/search?type=payments')

    expect(
      $('[data-testid="record-link"]')
        .map((_i, a) => [[$(a).text(), $(a).attr('href')]])
        .get()
    ).toEqual([
      ['PR/PK/EXP/50025', '/payments/fab74f0c-1617-4c7d-8a5e-34599d617603'],
      ['no-ref', '/payments/no-ref']
    ])
  })

  test('lists each payment with its status, amount, applications and organisation, with the most recent first hint', async () => {
    useFakeOperatorJourney(API, () =>
      resultsPage([
        payment(),
        payment({
          paymentId: 'a91e',
          method: 'Offline',
          status: 'Received',
          attempt: 1,
          amountPence: 32800,
          paidAmountPence: 32800,
          organisationId: '50019',
          paymentReference: 'PR/PK/EXP/50019',
          offlineChannel: 'BankTransfer',
          applications: [{ applicationReference: 'IYC-ORS-2026-00264' }]
        }),
        payment({
          paymentId: 'declined',
          status: 'Declined',
          govUkPayService: null,
          paid: false,
          paidAmountPence: null,
          attempt: 1,
          paymentReference: '',
          applications: [{ applicationReference: '', label: 'ORS update' }]
        })
      ])
    )

    const { response, $ } = await get('/search?type=payments')

    expect(response.statusCode).toBe(200)
    expect($('.app-results-heading .govuk-hint').text().trim()).toBe(
      'Most recent first'
    )
    expect(
      $('[data-testid="results"] thead th')
        .map((_i, cell) => $(cell).text().trim())
        .get()
    ).toEqual([
      'Payment',
      'Status',
      'Amount',
      'Applications',
      'Organisation',
      'Created'
    ])
    const rows = tableRows($)
    expect(rows[0]).toEqual([
      'PR/PK/EXP/50025 GOV.UK Pay · EA service · attempt 4',
      'Succeeded',
      '£656.00 EA',
      'IYC-ORS-2026-00262, IYC-ORS-2026-00263 SUB-2026-0131',
      '50025',
      '1 Dec 2026 12:14'
    ])
    expect(rows[1].slice(0, 3)).toEqual([
      'PR/PK/EXP/50019 Offline · Bank transfer',
      'Received',
      '£328.00 EA'
    ])
    expect(rows[2].slice(0, 2)).toEqual([
      'declined GOV.UK Pay · service not recorded · attempt 1',
      'Declined'
    ])
    expect(rows[2][3]).toMatch(/^ORS update/)
  })

  test('sends the search and every filter to the backend as the form has them', async () => {
    const requests = useFakeOperatorJourney(API, () => resultsPage([]))

    const { $ } = await get(
      '/search?type=payments&q=IYC-ORS&searchFields=applicationReference&method=GovUkPay&status=Declined&status=CancelledByUser&paid=false&regulator=EA'
    )

    expect(sentQuery(requests[0])).toEqual([
      ['q', 'IYC-ORS'],
      ['searchFields', 'applicationReference'],
      ['method', 'GovUkPay'],
      ['status', 'Declined'],
      ['status', 'CancelledByUser'],
      ['regulator', 'EA'],
      ['paid', 'false'],
      ['pageNumber', '1'],
      ['limit', '50']
    ])
    expect(
      $('input[name="status"]:checked')
        .map((_i, input) => $(input).val())
        .get()
    ).toEqual(['Declined', 'CancelledByUser'])
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ action: 'search-payments' })
      })
    )
  })

  test('a payment with nothing held for its optional fields still shows a row', async () => {
    useFakeOperatorJourney(API, () =>
      resultsPage([
        payment({
          method: 'Offline',
          offlineChannel: null,
          paymentReference: null,
          submissionReference: null,
          paidAmountPence: null,
          applications: [{ applicationReference: null, label: 'Site (001)' }]
        }),
        payment({
          paymentId: 'no-apps',
          applications: [{ applicationReference: null, label: null }]
        }),
        payment({ paymentId: 'empty', applications: [] })
      ])
    )

    const { $ } = await get('/search?type=payments')

    const rows = tableRows($)
    expect(rows[0].slice(0, 4)).toEqual([
      'fab74f0c-1617-4c7d-8a5e-34599d617603 Offline · Not held',
      'Succeeded',
      '£656.00 EA',
      'Site (001)'
    ])
    expect(rows[1][3]).toBe('Not held SUB-2026-0131')
    expect(rows[2][3]).toBe('Not held SUB-2026-0131')
  })

  test('a card payment Case Management refused says it is not recorded there', async () => {
    const [ghent, vienna] = payment().applications
    useFakeOperatorJourney(API, () =>
      resultsPage([
        payment({
          applications: [
            { ...ghent, caseManagementRejectedAt: '2026-12-01T12:15:06Z' },
            { ...vienna, caseManagementRejectedAt: null }
          ]
        }),
        payment({
          paymentId: 'refused-no-ref',
          submissionReference: null,
          applications: [
            { ...ghent, caseManagementRejectedAt: '2026-12-01T12:15:06Z' }
          ]
        })
      ])
    )

    const { $ } = await get('/search?type=payments')

    const rows = tableRows($)
    expect(rows[0][3]).toBe(
      'IYC-ORS-2026-00262, IYC-ORS-2026-00263 SUB-2026-0131 · Not recorded in Case Management'
    )
    expect(rows[1][3]).toBe(
      'IYC-ORS-2026-00262 Not recorded in Case Management'
    )
  })

  test('an offline channel the page does not know is shown as stored', async () => {
    useFakeOperatorJourney(API, () =>
      resultsPage([payment({ method: 'Offline', offlineChannel: 'Cheque' })])
    )

    const { $ } = await get('/search?type=payments')

    expect(tableRows($)[0][0]).toBe('PR/PK/EXP/50025 Offline · Cheque')
  })

  test('a status the page does not know is shown as stored and logged', async () => {
    useFakeOperatorJourney(API, () =>
      resultsPage([payment({ status: 'Refunded' })])
    )

    const { $ } = await get('/search?type=payments')

    expect(tableRows($)[0][1]).toBe('Refunded')
    expect(logs.some(({ level }) => level === 'error')).toBe(true)
  })

  test('when the backend is down, says payments are unavailable', async () => {
    useFakeOperatorJourney(API, () => new HttpResponse(null, { status: 503 }))

    const { response, $ } = await get('/search?type=payments')

    expect(response.statusCode).toBe(200)
    expect(text($, '[data-testid="unavailable"]')).toContain(
      'Payments are unavailable right now.'
    )
  })
})
