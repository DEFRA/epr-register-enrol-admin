import Joi from 'joi'

import { workItemHref } from '#/server/common/helpers/case-management.js'
import { idOf } from '#/server/common/helpers/document-lines.js'
import {
  OFFLINE_CHANNELS,
  PAYMENTS,
  REGULATORS,
  paymentHref,
  pounds
} from '#/server/common/helpers/payment-record-type.js'
import {
  operatorJourneyRecordHref,
  statusCell
} from '#/server/common/helpers/record-type-helpers.js'
import { ukDateTimeText } from '#/server/common/helpers/uk-date-time.js'

// What a payment ID in the URL may be: letters, digits and hyphens, as a
// payment's GUID is. Stricter than the backend, so anything else is not found
// without asking it, and the ID can never become a "." or ".." path segment.
export const paymentParams = Joi.object({
  paymentId: Joi.string()
    .trim()
    .max(100)
    .pattern(/^[A-Za-z0-9-]+$/)
    .required()
})

// The Operator journey record type an application's model link names.
const APPLICATIONS = { value: 'accreditation-applications' }

const METHODS = { GovUkPay: 'Card (GOV.PAY)', Offline: 'Offline' }

// RA-861: every value is shown as stored, and one the payment doesn't hold is
// left blank rather than hiding its row (Adam Slack, 2026-12-09).
const BLANK = ''

const text = (value) =>
  value === undefined || value === null || value === '' ? BLANK : String(value)

// A relaxed extended JSON date, or a plain ISO string, as UK date and time.
const when = (value) => {
  const instant = value?.$date ?? value
  return typeof instant === 'string' ? ukDateTimeText(instant) : BLANK
}

// An ISO instant as a number to sort by; one with no date sorts as oldest.
const sortTime = (value) => Date.parse(value) || 0

const money = (pence) => (typeof pence === 'number' ? pounds(pence) : BLANK)

const yesNo = (value) => {
  if (value === true) {
    return 'Yes'
  }
  return value === false ? 'No' : BLANK
}

// The payment read on its own, for the log line an unknown status writes.
const PAYMENT_READ = { ...PAYMENTS, path: '/admin/payments/{paymentId}' }

/**
 * A payment status's tag, as the search results show it: its own words and
 * colour, or for a status this page doesn't know, the value as stored in grey,
 * logged at Error with the call it came from so it is noticed.
 *
 * @param {{ value: string, path: string, statuses: object[] }} type where the payment came from
 * @param {{ paymentId: string, status: string }} payment
 * @param {import('pino').Logger} logger
 */
const statusTag = (type, payment, logger) =>
  statusCell(type, { id: payment.paymentId, status: payment.status }, logger)
    .tag

/**
 * The payment's heading: its payment reference, or its ID when it has none.
 *
 * @param {object} payment relaxed extended JSON, masked
 */
export const paymentTitle = (payment) =>
  text(payment.paymentReference) || payment.paymentId

/**
 * The caption above the heading: that it is a payment, how it was paid and
 * who for.
 *
 * @param {object} payment
 */
export const paymentCaption = (payment) =>
  [
    'Payment',
    METHODS[payment.method] ?? text(payment.method),
    REGULATORS[payment.regulator?.code] ?? text(payment.regulator?.code)
  ]
    .filter(Boolean)
    .join(' · ')

/**
 * The details in the header (AC02, AC03): every one, blank when not held.
 *
 * @param {object} payment relaxed extended JSON, masked
 * @param {import('pino').Logger} logger
 */
export function headerDetails(payment, logger) {
  const rows = [
    { key: 'Payment ID', value: text(payment.paymentId), reference: true },
    { key: 'Method', value: METHODS[payment.method] ?? text(payment.method) },
    { key: 'Paid', value: yesNo(payment.paid) },
    { key: 'Amount charged', value: money(payment.amountPence) },
    { key: 'Amount paid', value: money(payment.paidAmountPence) },
    {
      key: 'Regulator',
      value:
        REGULATORS[payment.regulator?.code] ?? text(payment.regulator?.code)
    },
    { key: 'Attempt', value: text(payment.attempt) },
    {
      key: 'Organisation ID',
      value: text(payment.organisationId),
      reference: true
    },
    {
      key: 'Submission reference',
      value: text(payment.submissionReference),
      reference: true
    },
    { key: 'Created', value: when(payment.createdAt) },
    { key: 'Paid at', value: when(payment.paidAt) },
    { key: 'Last updated', value: when(payment.updatedAt) }
  ]
  if (payment.method === 'Offline') {
    const offline = payment.offline ?? {}
    rows.push(
      {
        key: 'How it was paid',
        value: OFFLINE_CHANNELS[offline.channel] ?? text(offline.channel)
      },
      { key: 'Received', value: when(offline.receivedDate) },
      { key: 'Duly made', value: when(offline.dulyMadeAt) },
      { key: 'Recorded by', value: text(offline.recordedByName) },
      { key: 'Comments', value: text(offline.comments) }
    )
  }
  return { status: statusTag(PAYMENT_READ, payment, logger), rows }
}

/**
 * The Applications tab (AC06): each application, linked to its Operator
 * journey application and its Case Management work item where the payment
 * holds them.
 *
 * @param {object} payment relaxed extended JSON, masked
 */
export function applicationRows(payment) {
  return (payment.applications ?? []).map((application) => {
    const modelId = idOf(application.model?.entityId)
    const workItemId = idOf(application.workItemId)
    return {
      // A link's text is the record's reference, or its id (AGENTS.md).
      reference: text(application.applicationReference) || (modelId ?? BLANK),
      href: modelId && operatorJourneyRecordHref(APPLICATIONS, modelId),
      label: text(application.label),
      charge: money(application.chargePence),
      workItemId: workItemId ?? BLANK,
      workItemHref: workItemId && workItemHref(workItemId)
    }
  })
}

/**
 * The GOV.PAY tab (AC08): blank for an offline payment.
 *
 * @param {object} payment relaxed extended JSON, masked
 */
export function govPayRows(payment) {
  const govPay = payment.govUkPay ?? {}
  const card = govPay.lastResponse?.card_details ?? {}
  const state = govPay.state ?? {}
  return [
    { key: 'Service', value: text(govPay.service) },
    { key: 'Account', value: text(govPay.account) },
    {
      key: 'GOV.PAY payment ID',
      value: text(govPay.paymentId),
      reference: true
    },
    { key: 'Created at GOV.PAY', value: when(govPay.createdDate) },
    {
      key: 'State',
      value: [state.status, state.code, state.message]
        .filter((part) => text(part))
        .join(' · ')
    },
    { key: 'Wallet', value: text(govPay.walletType) },
    {
      key: 'Card',
      value: [card.card_brand, card.card_type]
        .filter((part) => text(part))
        .join(' ')
    },
    { key: 'Last checked', value: when(govPay.lastCheckedAt) }
  ]
}

// What one attempt shows under its heading: its GOV.PAY code, or how an
// offline payment was paid, as the search row holds them.
const attemptDetail = (item) => {
  if (item.method === 'Offline') {
    return OFFLINE_CHANNELS[item.offlineChannel] ?? text(item.offlineChannel)
  }
  return ['GOV.PAY', text(item.govUkPayService), text(item.govUkPayCode)]
    .filter(Boolean)
    .join(' · ')
}

// The payment shown, as a search row holds it, for one with no submission
// reference to list alongside.
const ownRow = (payment) => ({
  paymentId: payment.paymentId,
  attempt: payment.attempt,
  status: payment.status,
  method: payment.method,
  createdAt: payment.createdAt?.$date ?? payment.createdAt,
  amountPence: payment.amountPence,
  paidAmountPence: payment.paidAmountPence,
  paymentReference: payment.paymentReference,
  govUkPayService: payment.govUkPay?.service,
  govUkPayCode: payment.govUkPay?.state?.code,
  offlineChannel: payment.offline?.channel
})

/**
 * The Payment attempts tab (AC07): every payment with this payment's
 * submission reference, newest first, each linked to its page but this one.
 * The search matches part of a reference, so only exact matches are kept. A
 * payment with no submission reference has only itself.
 *
 * @param {object} payment the payment shown, relaxed extended JSON
 * @param {object[]} items payments search rows for its submission reference
 * @param {{ text: string, classes: string }} ownStatus the header's status tag,
 *   so an unknown status is logged once
 * @param {import('pino').Logger} logger
 */
export function attemptRows(payment, items, ownStatus, logger) {
  // The payment shown is always listed, even if the search's page of rows
  // left it out; its own stored values stand in for its search row.
  const others = payment.submissionReference
    ? items.filter(
        (item) =>
          item.submissionReference === payment.submissionReference &&
          item.paymentId !== payment.paymentId
      )
    : []
  const own = ownRow(payment)
  return [own, ...others]
    .toSorted((a, b) => sortTime(b.createdAt) - sortTime(a.createdAt))
    .map((item) => ({
      attempt: item.attempt,
      href:
        item.paymentId === payment.paymentId
          ? undefined
          : paymentHref(item.paymentId),
      status: item === own ? ownStatus : statusTag(PAYMENTS, item, logger),
      meta: [
        when(item.createdAt),
        money(item.paidAmountPence ?? item.amountPence),
        text(item.paymentReference)
      ]
        .filter(Boolean)
        .join(' · '),
      detail: attemptDetail(item)
    }))
}
