import Joi from 'joi'

import {
  NOT_HELD,
  STATUS,
  held,
  option,
  searchFields,
  statusCell
} from './record-type-helpers.js'
import { ukDateTime } from './uk-date-time.js'

// RA-600: a payment's status words and colours, as the backend stores them.
export const PAYMENT_STATUSES = [
  { value: 'Created', text: 'Created', classes: 'govuk-tag--blue' },
  { value: 'InProgress', text: 'In progress', classes: 'govuk-tag--blue' },
  { value: 'Succeeded', text: 'Succeeded', classes: 'govuk-tag--green' },
  { value: 'Received', text: 'Received', classes: 'govuk-tag--green' },
  { value: 'Declined', text: 'Declined', classes: 'govuk-tag--red' },
  { value: 'Expired', text: 'Expired', classes: 'govuk-tag--orange' },
  {
    value: 'CancelledByUser',
    text: 'Cancelled by user',
    classes: 'govuk-tag--grey'
  },
  {
    value: 'CancelledByService',
    text: 'Cancelled by service',
    classes: 'govuk-tag--grey'
  },
  { value: 'Error', text: 'Error', classes: 'govuk-tag--red' },
  { value: 'Unknown', text: 'Unknown', classes: 'govuk-tag--yellow' }
]

export const pounds = (pence) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(
    pence / 100
  )

// How an offline payment was made, in words, for each channel the backend
// stores. A channel not listed here is shown as stored.
export const OFFLINE_CHANNELS = { BankTransfer: 'Bank transfer' }

// The regulators a payment can be for, by the code the backend stores.
export const REGULATORS = {
  EA: 'Environment Agency',
  NRW: 'Natural Resources Wales'
}

const offlineChannel = (channel) =>
  channel ? (OFFLINE_CHANNELS[channel] ?? channel) : NOT_HELD

// RA-860: the agency's GOV.UK Pay service that took a card payment. Card
// payments made before it was recorded have none.
const govUkPayService = (service) =>
  service ? `${service} service` : 'service not recorded'

// The submission reference, and a warning when Case Management refused the
// card payment for any of the applications: its work item is still unpaid
// there and someone must mark it paid by hand.
const applicationsHint = (item) =>
  [
    item.submissionReference,
    item.applications.some((a) => a.caseManagementRejectedAt)
      ? 'Not recorded in Case Management'
      : null
  ]
    .filter(Boolean)
    .join(' · ') || undefined

// The payments record type's value, as /search?type= and the navigation have it.
export const PAYMENTS_TYPE = 'payments'

// RA-861: where a payment's page is.
export const PAYMENTS_PATH = '/payments'
export const paymentHref = (paymentId) =>
  `${PAYMENTS_PATH}/${encodeURIComponent(paymentId)}`

/**
 * RA-600: the payments epr-register-enrol-backend has recorded: GOV.UK Pay
 * card attempts and offline payments recorded when an application was duly
 * made. One row is the payment, its method, status, amount, the applications
 * it covers and when it was made. No card or personal data reaches the page:
 * the backend's rows carry none.
 *
 * @type {RecordType}
 */
export const PAYMENTS = {
  value: PAYMENTS_TYPE,
  text: 'Payments',
  inUrl: true,
  title: 'Search payments',
  noun: { one: 'payment', many: 'payments' },
  counted: { one: 'payment', many: 'payments' },
  path: '/admin/payments',
  auditAction: 'search-payments',
  unavailable: 'Payments are unavailable right now.',
  noResults: 'No payments found',
  orderHint: 'Most recent first',
  searchLabel: 'Search payments',
  searchHint:
    'The exact payment ID, organisation ID or GOV.UK Pay payment ID, or all or part of a payment, application or submission reference',
  searchFieldsHint: 'Leave them all unticked to search them all.',
  searchFields: searchFields(
    'id',
    'paymentReference',
    'applicationReference',
    'submissionReference',
    'organisation',
    'govUkPayPaymentId'
  ),
  statuses: PAYMENT_STATUSES,
  filters: [
    {
      name: 'method',
      heading: 'Method',
      options: [option('GovUkPay', 'GOV.UK Pay'), option('Offline', 'Offline')]
    },
    { ...STATUS, options: PAYMENT_STATUSES },
    {
      name: 'regulator',
      heading: 'Regulator',
      options: [
        ...Object.entries(REGULATORS).map(([code, name]) => option(code, name)),
        option('Other')
      ]
    },
    {
      name: 'paid',
      heading: 'Paid',
      options: [option('true', 'Paid'), option('false', 'Not paid')]
    }
  ],
  columns: [
    'Payment',
    'Status',
    'Amount',
    'Applications',
    'Organisation',
    'Created'
  ],
  row(item, logger) {
    const created = ukDateTime(item.createdAt)
    const method =
      item.method === 'GovUkPay'
        ? `GOV.UK Pay · ${govUkPayService(item.govUkPayService)} · attempt ${item.attempt}`
        : `Offline · ${offlineChannel(item.offlineChannel)}`
    return [
      {
        text: held(item.paymentReference) ?? item.paymentId,
        href: paymentHref(item.paymentId),
        hint: method,
        classes: 'app-results__ref-cell'
      },
      statusCell(PAYMENTS, { ...item, id: item.paymentId }, logger),
      {
        text: pounds(item.paidAmountPence ?? item.amountPence),
        hint: item.regulatorCode
      },
      {
        text:
          item.applications
            .map(
              (a) => held(a.applicationReference) ?? held(a.label) ?? NOT_HELD
            )
            .join(', ') || NOT_HELD,
        hint: applicationsHint(item)
      },
      { text: item.organisationId },
      {
        text: created.date,
        hint: created.time,
        classes: 'app-results__updated'
      }
    ]
  },
  itemSchema: Joi.object({
    paymentId: Joi.string().required(),
    organisationId: Joi.string().required(),
    method: Joi.string().required(),
    status: Joi.string().required(),
    amountPence: Joi.number().integer().required(),
    paidAmountPence: Joi.number().integer().allow(null),
    paymentReference: Joi.string().allow(null, ''),
    submissionReference: Joi.string().allow(null, ''),
    regulatorCode: Joi.string().required(),
    attempt: Joi.number().integer().required(),
    govUkPayService: Joi.string().allow(null),
    offlineChannel: Joi.string().allow(null),
    createdAt: Joi.string().isoDate().required(),
    applications: Joi.array()
      .items(
        Joi.object({
          applicationReference: Joi.string().allow(null, ''),
          label: Joi.string().allow(null, ''),
          caseManagementRejectedAt: Joi.string().isoDate().allow(null)
        }).unknown(true)
      )
      .required()
  }).unknown(true)
}
