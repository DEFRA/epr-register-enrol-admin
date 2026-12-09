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

const VIEW_AUDIT = 'view-payment'
const PAYMENT_ID = '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f'
const PAGE = `/payments/${PAYMENT_ID}`
const SUBMISSION = 'SUB-2026-000318'
const ENTITY_ID = '6650f1c2a1b2c3d4e5f60901'
// e04b9a32-6f1d-4c2b-a8e7-5d3c9b0f1a24, as relaxed extended JSON stores a
// standard UUID.
const WORK_ITEM = 'e04b9a32-6f1d-4c2b-a8e7-5d3c9b0f1a24'
const WORK_ITEM_BINARY = {
  $binary: {
    base64: Buffer.from(WORK_ITEM.replaceAll('-', ''), 'hex').toString(
      'base64'
    ),
    subType: '04'
  }
}

/** A card payment as GET /admin/payments/{paymentId} returns it. */
const storedCardPayment = (overrides = {}) => ({
  _id: { $oid: '6757a1c09e4b2d1f8a5c7e33' },
  paymentId: PAYMENT_ID,
  schemaVersion: 1,
  version: 4,
  organisationId: '8f3b2c1a-6d4e-4f5a-9b7c-2e1d0a9f8c76',
  purpose: 'OrsChange',
  regulator: { code: 'NRW', nation: 'Wales' },
  submissionReference: SUBMISSION,
  attempt: 3,
  applications: [
    {
      legacy: { requestId: 'r-1', itemId: WORK_ITEM_BINARY, requestVersion: 2 },
      model: { entityId: { $oid: ENTITY_ID }, version: 1 },
      applicationReference: 'RA-000004561',
      workItemId: WORK_ITEM_BINARY,
      label: 'Hafen Fibre GmbH (001)',
      chargePence: 110000,
      caseManagementNotifiedAt: { $date: '2026-12-09T09:34:02Z' }
    },
    {
      legacy: { requestId: 'r-1', itemId: WORK_ITEM_BINARY, requestVersion: 2 },
      model: null,
      applicationReference: null,
      workItemId: null,
      label: null,
      chargePence: 110000
    }
  ],
  amountPence: 220000,
  currency: 'GBP',
  paymentReference: 'RA-PAY-000318-3',
  method: 'GovUkPay',
  status: 'Succeeded',
  finished: true,
  paid: true,
  paidAmountPence: 220000,
  paidAt: { $date: '2026-12-09T09:33:18Z' },
  govUkPay: {
    paymentId: 'b7e2pq9c1v0hs4kt3m8l6d5rna',
    service: 'NRW',
    account: 'test',
    returnTokenHash: 'hash',
    createdDate: { $date: '2026-12-09T09:31:41Z' },
    state: { status: 'success', finished: true, code: null, message: null },
    walletType: 'APPLE_PAY',
    lastResponse: { card_details: { card_brand: 'Visa', card_type: 'debit' } },
    lastCheckedAt: { $date: '2026-12-09T09:34:00Z' }
  },
  history: [
    {
      at: { $date: '2026-12-09T09:31:40Z' },
      source: 'Create',
      status: 'Created'
    }
  ],
  createdAt: { $date: '2026-12-09T09:31:40Z' },
  updatedAt: { $date: '2026-12-09T09:34:02Z' },
  ...overrides
})

/** A bank transfer, recorded when its application was duly made. */
const storedOfflinePayment = (overrides = {}) =>
  storedCardPayment({
    method: 'Offline',
    status: 'Received',
    regulator: { code: 'EA', nation: 'England' },
    submissionReference: null,
    attempt: 1,
    paymentReference: null,
    govUkPay: null,
    offline: {
      channel: 'BankTransfer',
      receivedDate: { $date: '2026-12-12T00:00:00Z' },
      comments: 'Matched against the remittance advice',
      recordedBy: 'u-1',
      recordedByName: 'Priya Natarajan',
      recordedVia: 'RegulatorFrontend',
      dulyMadeAt: { $date: '2026-12-15T11:20:00Z' }
    },
    ...overrides
  })

/** A payments search row, as GET /admin/payments returns it. */
const row = (overrides = {}) => ({
  paymentId: PAYMENT_ID,
  organisationId: '8f3b2c1a-6d4e-4f5a-9b7c-2e1d0a9f8c76',
  method: 'GovUkPay',
  status: 'Succeeded',
  amountPence: 220000,
  paidAmountPence: 220000,
  paymentReference: 'RA-PAY-000318-3',
  submissionReference: SUBMISSION,
  regulatorCode: 'NRW',
  attempt: 3,
  govUkPayService: 'NRW',
  govUkPayCode: null,
  offlineChannel: null,
  createdAt: '2026-12-09T09:31:40Z',
  applications: [],
  ...overrides
})

const attemptRows = [
  row({
    paymentId: 'a1',
    attempt: 1,
    status: 'Declined',
    paidAmountPence: null,
    paymentReference: 'RA-PAY-000318-1',
    govUkPayService: null,
    govUkPayCode: 'P0010',
    createdAt: '2026-12-08T14:02:11Z'
  }),
  row(),
  row({
    paymentId: 'a2',
    attempt: 2,
    status: 'CancelledByUser',
    paidAmountPence: null,
    paymentReference: 'RA-PAY-000318-2',
    govUkPayCode: 'P0030',
    createdAt: '2026-12-08T14:09:30Z'
  }),
  // Matches the search's contains-match, but is another submission.
  row({
    paymentId: 'other',
    submissionReference: `${SUBMISSION}9`,
    createdAt: '2026-12-10T10:00:00Z'
  })
]

const viewAudits = () =>
  vi
    .mocked(audit)
    .mock.calls.map(([event]) => event)
    .filter((event) => event.event.action === VIEW_AUDIT)

const text = ($, selector) => $(selector).text().replaceAll(/\s+/g, ' ').trim()

// A details list as [label, value] pairs, as a user reads them.
const details = ($, selector) =>
  $(`${selector} dt`)
    .map((_i, dt) => {
      const dd = $(dt).next('dd').clone()
      dd.find('button').remove()
      return [[$(dt).text().trim(), dd.text().replaceAll(/\s+/g, ' ').trim()]]
    })
    .get()

describe('Viewing a payment (RA-861)', () => {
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

  const get = async (url = PAGE) => {
    const response = await server.inject({ url, headers: { cookie } })
    return { response, $: cheerio.load(response.payload) }
  }

  const serve = (payment, attempts = resultsPage(attemptRows)) => ({
    record: useFakeOperatorJourney('/admin/payments/:paymentId', () =>
      typeof payment === 'function' ? payment() : HttpResponse.json(payment)
    ),
    search: useFakeOperatorJourney('/admin/payments', () => attempts)
  })

  describe('a card payment', () => {
    test('the header shows its reference, caption, status and every detail, with a copy link (AC02, AC03, AC09)', async () => {
      serve(storedCardPayment())
      const { response, $ } = await get()

      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(text($, 'h1')).toBe('RA-PAY-000318-3')
      expect(text($, '[data-testid="record-caption"]')).toBe(
        'Payment · Card (GOV.PAY) · Natural Resources Wales'
      )
      expect($('[data-testid="copy-link"]')).toHaveLength(1)
      expect(details($, '[data-testid="payment-details"]')).toEqual([
        ['Status', 'Succeeded'],
        ['Payment ID', PAYMENT_ID],
        ['Method', 'Card (GOV.PAY)'],
        ['Paid', 'Yes'],
        ['Amount charged', '£2,200.00'],
        ['Amount paid', '£2,200.00'],
        ['Regulator', 'Natural Resources Wales'],
        ['Attempt', '3'],
        ['Organisation ID', '8f3b2c1a-6d4e-4f5a-9b7c-2e1d0a9f8c76'],
        ['Submission reference', SUBMISSION],
        ['Created', '9 Dec 2026, 09:31'],
        ['Paid at', '9 Dec 2026, 09:33'],
        ['Last updated', '9 Dec 2026, 09:34']
      ])
    })

    test('the tabs are Stored document, Applications, Payment attempts and GOV.PAY, and the document is shown as stored (AC04, AC05)', async () => {
      serve(storedCardPayment())
      const { $ } = await get()

      expect(
        $('[data-testid="payment-tabs"] .govuk-tabs__tab')
          .map((_i, a) => $(a).text().trim())
          .get()
      ).toEqual([
        'Stored document',
        'Applications (2)',
        'Payment attempts (3)',
        'GOV.PAY'
      ])
      expect(text($, '[data-testid="document"]')).toContain(
        `"paymentId": "${PAYMENT_ID}"`
      )
      expect(text($, '[data-testid="document"]')).toContain(
        `"workItemId": UUID("${WORK_ITEM}")`
      )
    })

    test('each application links to its application and its case where the payment holds them (AC06)', async () => {
      serve(storedCardPayment())
      const { $ } = await get()

      const rows = $('[data-testid="applications"] tbody tr')
      expect(rows).toHaveLength(2)
      expect(
        $(rows[0]).find('[data-testid="application-link"]').attr('href')
      ).toBe(`/operator-journey/accreditation-applications/${ENTITY_ID}`)
      expect(text($, rows[0])).toBe(
        `RA-000004561 Hafen Fibre GmbH (001) £1,100.00 ${WORK_ITEM}`
      )
      expect($(rows[0]).find('[data-testid="case-link"]').attr('href')).toBe(
        `/work-items/${WORK_ITEM}`
      )
      expect($(rows[1]).find('a')).toHaveLength(0)
      expect(text($, rows[1])).toBe('£1,100.00')
    })

    test('an application linked without a reference is linked by its ID', async () => {
      serve(
        storedCardPayment({
          applications: [
            {
              model: { entityId: { $oid: ENTITY_ID }, version: 1 },
              chargePence: 110000
            }
          ]
        })
      )
      const { $ } = await get()

      expect(text($, '[data-testid="application-link"]')).toBe(ENTITY_ID)
    })

    test("the attempts are the submission's payments, newest first, each linked but this one (AC07)", async () => {
      const { search } = serve(storedCardPayment())
      const { $ } = await get()

      const params = new URL(search[0].url).searchParams
      expect(params.get('q')).toBe(SUBMISSION)
      expect(params.getAll('searchFields')).toEqual(['submissionReference'])
      expect(params.get('limit')).toBe('100')

      const items = $('[data-testid="attempts"] li')
        .map((_i, li) => text($, li))
        .get()
      expect(items).toEqual([
        'Attempt 3 Succeeded 9 Dec 2026, 09:31 · £2,200.00 · RA-PAY-000318-3 GOV.PAY · NRW',
        'Attempt 2 Cancelled by user 8 Dec 2026, 14:09 · £2,200.00 · RA-PAY-000318-2 GOV.PAY · NRW · P0030',
        'Attempt 1 Declined 8 Dec 2026, 14:02 · £2,200.00 · RA-PAY-000318-1 GOV.PAY · P0010'
      ])
      expect(
        $('[data-testid="attempt-link"]')
          .map((_i, a) => $(a).attr('href'))
          .get()
      ).toEqual(['/payments/a2', '/payments/a1'])
    })

    test("the payment shown is listed even when the search's page of rows leaves it out, and an attempt with no date sorts last", async () => {
      serve(
        storedCardPayment({ createdAt: undefined }),
        resultsPage(attemptRows.filter((r) => r.paymentId !== PAYMENT_ID))
      )
      const { $ } = await get()

      const items = $('[data-testid="attempts"] li')
        .map((_i, li) => text($, li))
        .get()
      expect(items).toHaveLength(3)
      expect(items[2]).toBe(
        'Attempt 3 Succeeded £2,200.00 · RA-PAY-000318-3 GOV.PAY · NRW'
      )
      expect(text($, 'a[href="#payment-attempts"]')).toBe(
        'Payment attempts (3)'
      )
    })

    test('the GOV.PAY tab shows the service, account, ids, state, wallet, card and last check (AC08)', async () => {
      serve(
        storedCardPayment({
          paid: false,
          govUkPay: {
            ...storedCardPayment().govUkPay,
            state: {
              status: 'failed',
              code: 'P0010',
              message: 'Payment method rejected'
            }
          }
        })
      )
      const { $ } = await get()

      expect(details($, '[data-testid="gov-pay"]')).toEqual([
        ['Service', 'NRW'],
        ['Account', 'test'],
        ['GOV.PAY payment ID', 'b7e2pq9c1v0hs4kt3m8l6d5rna'],
        ['Created at GOV.PAY', '9 Dec 2026, 09:31'],
        ['State', 'failed · P0010 · Payment method rejected'],
        ['Wallet', 'APPLE_PAY'],
        ['Card', 'Visa debit'],
        ['Last checked', '9 Dec 2026, 09:34']
      ])
      expect(text($, '[data-testid="gov-pay"] [data-testid="copy"]')).toBe(
        'Copy GOV.PAY payment ID'
      )
      expect(
        Object.fromEntries(details($, '[data-testid="payment-details"]')).Paid
      ).toBe('No')
    })

    test('a value the payment does not hold is left blank, and the rest still shows', async () => {
      serve(
        storedCardPayment({
          paymentReference: '',
          paid: undefined,
          paidAmountPence: null,
          paidAt: null,
          status: 'Mystery',
          method: 'Cheque',
          regulator: { code: 'Other', nation: 'Unknown' },
          govUkPay: { account: 'test' }
        })
      )
      const { $ } = await get()

      expect(text($, 'h1')).toBe(PAYMENT_ID)
      expect(text($, '[data-testid="record-caption"]')).toBe(
        'Payment · Cheque · Other'
      )
      const header = Object.fromEntries(
        details($, '[data-testid="payment-details"]')
      )
      expect(header).toMatchObject({
        Status: 'Mystery',
        Method: 'Cheque',
        Paid: 'Not held',
        'Amount paid': 'Not held',
        'Paid at': 'Not held',
        Regulator: 'Other'
      })
      expect(
        $('[data-testid="payment-details"] .govuk-tag').attr('class')
      ).toContain('govuk-tag--grey')
      // As the search does (RA-753): shown as stored, and logged to be noticed.
      expect(
        logs
          .filter(({ level }) => level === 'error')
          .map(({ message }) => message)
      ).toEqual([
        'epr-register-enrol-backend GET /admin/payments/{paymentId} returned a status this page does not know'
      ])
      expect(details($, '[data-testid="gov-pay"]')).toEqual([
        ['Service', 'Not held'],
        ['Account', 'test'],
        ['GOV.PAY payment ID', 'Not held'],
        ['Created at GOV.PAY', 'Not held'],
        ['State', 'Not held'],
        ['Wallet', 'Not held'],
        ['Card', 'Not held'],
        ['Last checked', 'Not held']
      ])
    })

    test('when its other attempts cannot be read, the page says so and shows the rest', async () => {
      serve(
        storedCardPayment(),
        HttpResponse.json({ error: 'boom' }, { status: 500 })
      )
      const { response, $ } = await get()

      expect(response.statusCode).toBe(200)
      expect(text($, '.govuk-notification-banner')).toContain(
        "This payment's other attempts are unavailable right now. Try again later."
      )
      expect(text($, 'h1')).toBe('RA-PAY-000318-3')
      expect($('[data-testid="attempts"]')).toHaveLength(0)
      expect(text($, 'a[href="#payment-attempts"]')).toBe('Payment attempts')
      expect(text($, '[data-testid="attempts-unavailable"]')).toBe(
        "This payment's other attempts are unavailable right now."
      )
    })
  })

  describe('an offline payment', () => {
    test('the header adds how it was paid, when it was received and duly made, who recorded it (masked) and the comments (AC03, AC05)', async () => {
      const { search } = serve(storedOfflinePayment())
      const { $ } = await get()

      expect(text($, '[data-testid="record-caption"]')).toBe(
        'Payment · Offline · Environment Agency'
      )
      expect(details($, '[data-testid="payment-details"]').slice(-5)).toEqual([
        ['How it was paid', 'Bank transfer'],
        ['Received', '12 Dec 2026, 00:00'],
        ['Duly made', '15 Dec 2026, 11:20'],
        ['Recorded by', 'P**** N********'],
        ['Comments', 'Matched against the remittance advice']
      ])
      expect(text($, '[data-testid="document"]')).not.toContain('Priya')
      // No submission reference: it is its own only attempt.
      expect(search).toHaveLength(0)
      expect(text($, '[data-testid="attempts"]')).toBe(
        'Attempt 1 Received 9 Dec 2026, 09:31 · £2,200.00 Bank transfer'
      )
      expect($('[data-testid="attempt-link"]')).toHaveLength(0)
    })

    test('an offline payment without its offline details shows them blank', async () => {
      serve(
        storedOfflinePayment({
          offline: null,
          createdAt: undefined,
          amountPence: undefined,
          paidAmountPence: undefined,
          applications: undefined
        })
      )
      const { $ } = await get()

      const header = Object.fromEntries(
        details($, '[data-testid="payment-details"]')
      )
      expect(header).toMatchObject({
        'How it was paid': 'Not held',
        Received: 'Not held',
        'Recorded by': 'Not held',
        Created: 'Not held',
        'Amount charged': 'Not held'
      })
      expect(text($, '[data-testid="attempts"]')).toBe('Attempt 1 Received')
      expect($('[data-testid="applications"] tbody tr')).toHaveLength(0)
    })

    test('an offline channel this page does not know is shown as stored', async () => {
      serve(
        storedOfflinePayment({
          offline: { ...storedOfflinePayment().offline, channel: 'Cheque' }
        })
      )
      const { $ } = await get()

      expect(
        Object.fromEntries(details($, '[data-testid="payment-details"]'))[
          'How it was paid'
        ]
      ).toBe('Cheque')
      expect(text($, '[data-testid="attempts"]')).toContain('Cheque')
    })
  })

  describe('links, errors and auditing', () => {
    test('a payment no one has shows the not-found page, linked to the payments search, and is audited (AC10, AC12)', async () => {
      serve(() =>
        HttpResponse.json(
          { code: 'payment_not_found', detail: 'No payment has that id.' },
          { status: 404 }
        )
      )
      const { response, $ } = await get()

      expect(response.statusCode).toBe(404)
      expect(text($, 'h1')).toBe('Payment not found')
      expect(text($, '[data-testid="not-found"]')).toBe(
        `No payment has the ID ${PAYMENT_ID}.`
      )
      expect($('main a[href="/search?type=payments"]').text()).toBe(
        'search for the payment'
      )
      expect(logs.filter(({ level }) => level === 'error')).toEqual([])
      expect(viewAudits()).toEqual([
        expect.objectContaining({
          context: { paymentId: PAYMENT_ID, outcome: 'not-found' },
          user: {
            id: supportUser.oid,
            email: supportUser.preferred_username
          }
        })
      ])
    })

    test('an ID that could not be a payment is not found without asking the backend', async () => {
      const { record } = serve(storedCardPayment())
      const { response } = await get('/payments/not..an-id%2F')

      expect(response.statusCode).toBe(404)
      expect(record).toHaveLength(0)
      expect(viewAudits()).toEqual([
        expect.objectContaining({
          context: { paymentId: 'not..an-id/', outcome: 'not-found' }
        })
      ])
    })

    test('when the backend cannot be reached the page says payments are unavailable, and the view is audited (AC11, AC12)', async () => {
      serve(() => HttpResponse.json({ error: 'boom' }, { status: 500 }))
      const { response, $ } = await get()

      expect(response.statusCode).toBe(200)
      expect(text($, '.govuk-notification-banner')).toContain(
        'Payments are unavailable right now. Try again later.'
      )
      expect(text($, 'h1')).toBe(PAYMENT_ID)
      expect($('[data-testid="payment-tabs"]')).toHaveLength(0)
      expect(viewAudits()).toEqual([
        expect.objectContaining({
          context: { paymentId: PAYMENT_ID, outcome: 'unavailable' }
        })
      ])
      expect(
        logs
          .filter(({ level }) => level === 'error')
          .map(({ message }) => message)
      ).toEqual([
        'epr-register-enrol-backend GET /admin/payments/{paymentId} returned 500'
      ])
    })

    test('a payment that is found is audited by its ID only (AC12)', async () => {
      serve(storedCardPayment())
      await get()

      expect(viewAudits()).toEqual([
        expect.objectContaining({
          context: { paymentId: PAYMENT_ID, outcome: 'found' }
        })
      ])
    })
  })
})
