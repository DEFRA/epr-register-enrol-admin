import { auditRecordView } from '#/server/common/helpers/audit.js'
import {
  getPayment,
  searchRecords
} from '#/server/common/helpers/backend-api/backend-api.js'
import { documentLines } from '#/server/common/helpers/document-lines.js'
import { maskPersonalData } from '#/server/common/helpers/mask-personal-data.js'
import {
  PAYMENTS,
  PAYMENTS_PATH,
  PAYMENTS_TYPE
} from '#/server/common/helpers/payment-record-type.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  applicationRows,
  attemptRows,
  govPayRows,
  headerDetails,
  paymentCaption,
  paymentParams,
  paymentTitle
} from './payment.js'

const VIEW_AUDIT = 'view-payment'
const SEARCH_HREF = `/search?type=${PAYMENTS_TYPE}`
const searchCrumb = { text: 'Search', href: '/search' }
const paymentsCrumb = { text: 'Payments', href: SEARCH_HREF }

const UNAVAILABLE = 'Payments are unavailable right now. Try again later.'
const ATTEMPTS_UNAVAILABLE =
  "This payment's other attempts are unavailable right now. Try again later."

// The most attempts one submission's payments are read in: the backend's
// largest page.
const ATTEMPTS_LIMIT = 100

// Every response this page gives names a payment, so none is kept.
const noStore = (response) => response.header('cache-control', 'no-store')

// AC10: no payment has the ID, or it couldn't be one.
const notFound = (h, paymentId) =>
  noStore(
    h
      .view('error/record-not-found', {
        pageTitle: 'Payment not found',
        heading: 'Payment not found',
        message: 'No payment has the ID',
        id: paymentId,
        check: 'the payment ID',
        searchFor: 'the payment',
        searchHref: SEARCH_HREF,
        breadcrumbs: [searchCrumb, paymentsCrumb, { text: 'Not found' }]
      })
      .code(statusCodes.notFound)
  )

// AC07: the payments that share this one's submission reference. One with
// none has only itself, so nothing is asked.
async function attemptsFor(payment, logger) {
  if (!payment.submissionReference) {
    return { ok: true, items: [] }
  }
  const result = await searchRecords(
    PAYMENTS,
    {
      q: payment.submissionReference,
      searchFields: ['submissionReference'],
      page: 1,
      limit: ATTEMPTS_LIMIT
    },
    logger
  )
  return result.ok ? { ok: true, items: result.page.items } : result
}

async function handler(request, h) {
  const { paymentId } = request.params
  const user = request.auth.credentials.user
  const result = await getPayment(paymentId, request.logger)

  if (result.notFound) {
    auditRecordView(VIEW_AUDIT, user, { paymentId }, 'not-found')
    return notFound(h, paymentId)
  }
  auditRecordView(
    VIEW_AUDIT,
    user,
    { paymentId },
    result.ok ? 'found' : 'unavailable'
  )

  if (!result.ok) {
    return noStore(
      h.view('payments/payment', {
        pageTitle: paymentId,
        heading: paymentId,
        breadcrumbs: [searchCrumb, paymentsCrumb, { text: paymentId }],
        unavailable: [UNAVAILABLE]
      })
    )
  }

  // Masked here, before anything reaches the view (AGENTS.md).
  const payment = maskPersonalData(result.payment)
  const attempts = await attemptsFor(payment, request.logger)
  const title = paymentTitle(payment)
  const details = headerDetails(payment, request.logger)
  return noStore(
    h.view('payments/payment', {
      pageTitle: title,
      heading: title,
      caption: paymentCaption(payment),
      breadcrumbs: [searchCrumb, paymentsCrumb, { text: title }],
      unavailable: attempts.ok ? [] : [ATTEMPTS_UNAVAILABLE],
      details,
      applications: applicationRows(payment),
      attempts: attempts.ok
        ? attemptRows(payment, attempts.items, details.status, request.logger)
        : undefined,
      govPay: govPayRows(payment),
      lines: documentLines(payment)
    })
  )
}

/**
 * RA-861: a payment's page, `/payments/{paymentId}`, opened from the payments
 * search. A header with the payment's details, then its stored document, the
 * applications it covers, its submission's other attempts and its GOV.PAY
 * details in tabs.
 */
export const payments = {
  plugin: {
    name: 'payments',
    register(server) {
      server.route({
        method: 'GET',
        path: `${PAYMENTS_PATH}/{paymentId}`,
        options: {
          validate: {
            params: paymentParams,
            failAction(request, h) {
              const { paymentId } = request.params
              // AC12: audited like any other payment not found. The ID failed
              // validation, so only its first 100 characters are kept.
              auditRecordView(
                VIEW_AUDIT,
                request.auth.credentials.user,
                { paymentId: String(paymentId).slice(0, 100) },
                'not-found'
              )
              return notFound(h, paymentId).takeover()
            }
          }
        },
        handler
      })
    }
  }
}
