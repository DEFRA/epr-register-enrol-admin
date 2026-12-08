import { TAG_COLOURS } from './tag-colours.js'

export const REGISTRATION_NUMBER = 'Registration number'

// What the record types share: the search fields and hint, the Status cell
// and how a value not held is shown.

// Shown for a value the backend holds none of: an organisation name or number
// ReEx left unset, or a payment's offline channel or its applications.
export const NOT_HELD = 'Not held'

export const option = (value, text = value) => ({ value, text })

// The fields a search box can search, as the form lists them and as its hint
// names them. On an Operator journey type `id` is matched exactly, the rest as
// contains.
const SEARCH_FIELDS = Object.fromEntries(
  [
    ['id', 'ID'],
    ['accreditationNumber', 'Accreditation number'],
    ['applicationReference', 'Application reference'],
    ['registrationNumber', REGISTRATION_NUMBER],
    ['orsId', 'ORS ID', 'ORS ID'],
    // RA-823: the ids a migration conflict names.
    ['reExRegistrationId', 'ReEx registration ID', 'ReEx registration ID'],
    ['registrationId', 'Registration ID', 'registration ID'],
    ['applicationId', 'Application ID', 'application ID'],
    ['organisationNumber', 'Organisation number'],
    ['organisationName', 'Organisation name'],
    ['paymentReference', 'Payment reference'],
    ['submissionReference', 'Submission reference'],
    ['organisation', 'Organisation ID'],
    ['govUkPayPaymentId', 'GOV.UK Pay payment ID', 'GOV.UK Pay payment ID']
  ].map(([value, text, hint = text.toLowerCase()]) => [
    value,
    { value, text, hint }
  ])
)

export const searchFields = (...names) =>
  names.map((name) => SEARCH_FIELDS[name])

// The hint under an Operator journey search box, from the fields it searches:
// "The exact ID, or all or part of accreditation number, ... or organisation
// name". Every such type searches its ID and at least two other fields.
export function searchHint(fields) {
  const parts = fields
    .filter(({ value }) => value !== 'id')
    .map(({ hint }) => hint)
  const last = parts.pop()
  return `The exact ID, or all or part of ${parts.join(', ')} or ${last}`
}

export const STATUS = { name: 'status', heading: 'Status' }

/**
 * A row's Status cell: the status's own words and colour, or, for one the
 * record type doesn't know, the value as stored in grey, as Legacy's
 * statusTag does, logged at Error with the record type and ID so it is
 * noticed. The search carries on (Tom's decision, RA-753: "Show as stored +
 * log").
 */
export function statusCell(type, item, logger) {
  const known = type.statuses.find(({ value }) => value === item.status)
  if (known) {
    return { tag: { text: known.text, classes: known.classes } }
  }
  logger.error(
    { record: { type: type.value, id: item.id }, status: item.status },
    `epr-register-enrol-backend GET ${type.path} returned a status this page does not know`
  )
  return { tag: { text: item.status, classes: TAG_COLOURS.grey } }
}

// A value as held: null for null, or for a string that is blank.
export const held = (value) =>
  typeof value === 'string' && value.trim() === '' ? null : value

/**
 * Where an Operator journey record's page is: `/operator-journey/{type}/{id}`
 * (RA-754). The namespace keeps these apart from the Legacy record pages at
 * `/accreditation-applications/{reference}`, whose segment an Operator
 * journey type shares.
 *
 * @param {{ value: string }} type its record type
 * @param {string} id the record's `id` in a search row
 * @param {number} [version] one version of it, when not the current one
 * @returns {string}
 */
export const operatorJourneyRecordHref = (type, id, version) =>
  `/operator-journey/${type.value}/${encodeURIComponent(id)}${
    version === undefined ? '' : `?version=${version}`
  }`
