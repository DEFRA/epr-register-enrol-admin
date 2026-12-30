/**
 * RA-931: the Legacy vs model page, which compares Legacy accreditation
 * applications with the domain model, on request, through
 * epr-register-enrol-backend's
 * `GET /admin/operator-journey/model-comparisons`. What the record pages
 * that link to it share with it: where it is, and the identifiers it looks
 * up by.
 */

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
 * The Legacy vs model page for one identifier, or nothing when there is no
 * value to look up: a record that holds no such number gets no link.
 *
 * @param {'applicationId' | 'registrationNumber' | 'accreditationNumber' | 'organisationNumber'} by
 * @param {string | number | null | undefined} value
 * @returns {string | undefined}
 */
export function legacyVsModelHref(by, value) {
  const text = value === undefined || value === null ? '' : String(value)
  return text.trim()
    ? `${LEGACY_VS_MODEL_PATH}?${new URLSearchParams([[by, text.trim()]])}`
    : undefined
}
