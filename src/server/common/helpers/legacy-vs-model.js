/**
 * RA-931: the Legacy vs model page, which compares Legacy accreditation
 * applications with the domain model, on request, through
 * epr-register-enrol-backend's
 * `GET /admin/operator-journey/model-comparisons`. What the record pages
 * that link to it share with it: where it is, and the identifiers it looks
 * up by.
 */

import { RECORD_PATH } from './legacy-application.js'
import { TAG_COLOURS } from './tag-colours.js'

export const LEGACY_VS_MODEL_PATH = '/legacy-vs-model'

/**
 * The identifiers the page looks up by, in the form's order, under the names
 * the backend takes as query parameters (and the page's own URLs use).
 */
export const LOOKUP_IDENTIFIERS = [
  { value: 'applicationId', text: 'Application ID' },
  { value: 'registrationNumber', text: 'Registration number' },
  { value: 'accreditationNumber', text: 'Accreditation number' },
  { value: 'organisationNumber', text: 'Organisation number' }
]

export const LOOKUP_NAMES = LOOKUP_IDENTIFIERS.map(({ value }) => value)

/**
 * A record's identifier as the page looks it up: its text, trimmed, or
 * nothing when the record holds none (absent, null or blank).
 *
 * @param {string | number | null | undefined} value
 * @returns {string | undefined}
 */
export const lookupValue = (value) => String(value ?? '').trim() || undefined

/**
 * The Legacy vs model page for one identifier.
 *
 * @param {'applicationId' | 'registrationNumber' | 'accreditationNumber' | 'organisationNumber'} by
 * @param {string} value as lookupValue gives it
 * @returns {string}
 */
export const legacyVsModelHref = (by, value) =>
  `${LEGACY_VS_MODEL_PATH}?${new URLSearchParams([[by, value]])}`

/** Each comparison outcome's words and GOV.UK tag colour. */
export const OUTCOMES = {
  matching: { text: 'Matching', classes: TAG_COLOURS.green },
  acceptedConflicts: { text: 'Accepted conflicts', classes: TAG_COLOURS.blue },
  withDifferences: { text: 'With differences', classes: TAG_COLOURS.red },
  notMigrated: { text: 'Not migrated', classes: TAG_COLOURS.grey },
  unreadable: { text: 'Unreadable', classes: TAG_COLOURS.orange }
}

/** A compared application's Legacy record page, by its `_id`. */
export const legacyApplicationHref = (applicationId) =>
  `${RECORD_PATH}/${encodeURIComponent(applicationId)}`
