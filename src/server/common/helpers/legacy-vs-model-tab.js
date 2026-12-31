import { config } from '#/config/config.js'
import { getModelComparison } from './backend-api/backend-api.js'
import { conflictLinks } from './legacy-vs-model-conflicts.js'
import {
  NEWEST_TAG,
  OUTCOMES,
  legacyApplicationHref,
  legacyStateNotice,
  legacyVsModelHref,
  lookupValue
} from './legacy-vs-model.js'

/**
 * RA-931: the Legacy vs model tab on a record page (the Legacy accreditation
 * application's, and the Operator journey application's, accreditation's,
 * registration's and organisation's): a short summary of the comparison by
 * the record's own identifier, linking to the full Legacy vs model page. A
 * comparison that can't be had, or isn't had quickly, is said in the tab
 * alone; the rest of the record page carries on.
 */

export const TAB_UNAVAILABLE =
  'The comparison with the domain model is unavailable right now. Try again later.'
export const TAB_DOMAIN_MODEL_OFF =
  'The domain model is not switched on in this environment, so there is nothing to compare with.'

// These outcomes have nothing to compare: the backend sends no model-only
// values for them.
const NOT_COMPARED = new Set(['notMigrated', 'unreadable'])

const summaryRow = (application, index, logger) => ({
  applicationId: application.applicationId,
  href: legacyApplicationHref(application.applicationId),
  outcome: OUTCOMES[application.outcome],
  matching: application.outcome === 'matching',
  // The first of a group is the one the migration treats as newest.
  newest: index === 0 && NEWEST_TAG,
  notCompared: NOT_COMPARED.has(application.outcome),
  unexplained: application.modelOnly.filter(({ explained }) => !explained)
    .length,
  conflicts: conflictLinks(application.conflicts, logger),
  conflictsUnknown: Boolean(application.conflictsUnreadableKind)
})

/**
 * The tab for a record, or nothing, and no call, when the record holds no
 * such identifier.
 *
 * @param {'applicationId' | 'registrationNumber' | 'accreditationNumber' | 'organisationNumber'} by
 * @param {string | number | null | undefined} value the record's identifier
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<undefined | { fullHref: string, message?: string, notice?: string, applications?: object[], allAsExpected?: boolean, leftOut?: number }>}
 */
export async function legacyVsModelTab(by, value, logger) {
  const text = lookupValue(value)
  if (!text) {
    return undefined
  }
  const fullHref = legacyVsModelHref(by, text)
  const result = await getModelComparison({ by, value: text }, logger, {
    timeoutMs: config.get('backendApi.comparisonTabTimeoutMs')
  })
  if (result.notFound) {
    return { fullHref, message: TAB_DOMAIN_MODEL_OFF }
  }
  if (!result.ok) {
    return { fullHref, message: TAB_UNAVAILABLE }
  }
  const { comparison } = result
  const applications = comparison.groups.flatMap((group) =>
    group.applications.map((application, index) =>
      summaryRow(application, index, logger)
    )
  )
  return {
    fullHref,
    notice: legacyStateNotice(comparison.legacyState),
    applications,
    // Not all as expected while applications were left out (they weren't
    // compared) or their conflicts couldn't be read.
    allAsExpected:
      applications.length > 0 &&
      comparison.applicationsLeftOut === 0 &&
      applications.every(
        ({ matching, conflictsUnknown }) => matching && !conflictsUnknown
      ),
    leftOut: comparison.applicationsLeftOut
  }
}
