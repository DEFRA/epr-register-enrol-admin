import { getModelComparison } from './backend-api/backend-api.js'
import {
  OUTCOMES,
  legacyApplicationHref,
  legacyVsModelHref,
  lookupValue
} from './legacy-vs-model.js'

/**
 * RA-931: the Legacy vs model tab on a record page (the Legacy accreditation
 * application's, and the Operator journey application's, registration's and
 * organisation's): a short summary of the comparison by the record's own
 * identifier, linking to the full Legacy vs model page. A comparison that
 * can't be had is said in the tab alone; the rest of the record page carries
 * on.
 */

export const TAB_UNAVAILABLE =
  'The comparison with the domain model is unavailable right now. Try again later.'
export const TAB_DOMAIN_MODEL_OFF =
  'The domain model is not switched on in this environment, so there is nothing to compare with.'

// A model-only value nothing accounts for: the classifier found no source.
const UNEXPLAINED_REASON = 'NoSource'

const summaryRow = (application) => ({
  applicationId: application.applicationId,
  href: legacyApplicationHref(application.applicationId),
  outcome: OUTCOMES[application.outcome],
  matching: application.outcome === 'matching',
  unexplained: application.modelOnly.filter(
    ({ reason }) => reason === UNEXPLAINED_REASON
  ).length
})

/**
 * The tab for a record, or nothing, and no call, when the record holds no
 * such identifier.
 *
 * @param {'applicationId' | 'registrationNumber' | 'organisationNumber'} by
 * @param {string | number | null | undefined} value the record's identifier
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<undefined | { fullHref: string, message?: string, applications?: object[], allAsExpected?: boolean, leftOut?: number }>}
 */
export async function legacyVsModelTab(by, value, logger) {
  const text = lookupValue(value)
  if (!text) {
    return undefined
  }
  const fullHref = legacyVsModelHref(by, text)
  const result = await getModelComparison({ by, value: text }, logger)
  if (result.notFound) {
    return { fullHref, message: TAB_DOMAIN_MODEL_OFF }
  }
  if (!result.ok) {
    return { fullHref, message: TAB_UNAVAILABLE }
  }
  const applications = result.comparison.groups
    .flatMap((group) => group.applications)
    .map(summaryRow)
  return {
    fullHref,
    applications,
    allAsExpected:
      applications.length > 0 && applications.every(({ matching }) => matching),
    leftOut: result.comparison.applicationsLeftOut
  }
}
