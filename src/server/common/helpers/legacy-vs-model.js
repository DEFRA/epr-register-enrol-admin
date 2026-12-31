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
  { value: 'organisationNumber', text: 'Organisation number' },
  { value: 'organisationId', text: 'Organisation ID (ReEx)' }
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

/** How each group's applications are ordered, in words. */
export const ORDER_WORDS = 'approved first, then most recently updated'

/** The tag on the first application of a group: the one the migration treats as newest. */
export const NEWEST_TAG = 'Treated as newest'

// Said when Legacy is not what the model is expected to match, so a
// difference may be an edit made since, not a migration problem.
const LEGACY_STATE_NOTICES = {
  frozen:
    'Legacy writes are switched off in this environment, so Legacy no longer changes. Differences may be expected edits made to the model since, not migration problems.',
  notDualWritten:
    'Dual write is switched off in this environment, so Legacy and the model are expected to drift. Differences may be expected edits, not migration problems.'
}

/**
 * What to say about the state Legacy is in, when it is not `current`.
 *
 * @param {'current' | 'frozen' | 'notDualWritten'} legacyState
 * @returns {string | undefined}
 */
export const legacyStateNotice = (legacyState) =>
  LEGACY_STATE_NOTICES[legacyState]

/** A compared application's Legacy record page, by its `_id`. */
export const legacyApplicationHref = (applicationId) =>
  `${RECORD_PATH}/${encodeURIComponent(applicationId)}`
