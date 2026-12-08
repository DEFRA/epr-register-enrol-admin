import Joi from 'joi'

import {
  NOT_HELD,
  held,
  operatorJourneyRecordHref,
  option,
  searchFields
} from './record-type-helpers.js'
import { ukDateTime } from './uk-date-time.js'

// The migration conflicts record type's value, in /search?type= and in its
// conflict pages' URLs.
export const MIGRATION_CONFLICTS_TYPE = 'migration-conflicts'

const PATH = `/admin/operator-journey/${MIGRATION_CONFLICTS_TYPE}`

// What the kind is called: the column, the filter and the conflict page's
// first core detail.
const CONFLICT_KIND = 'Conflict kind'
const SEARCH_TITLE = 'Search migration conflicts'

/**
 * Each kind of conflict the Operator journey migration records
 * (MigrationConflictKind in epr-register-enrol-backend's
 * DomainModel/Migration/MigrationConflict.cs), in the enum's order, in words
 * drawn from its doc comments (RA-823: "The Admin UI needs a plain-English
 * label for each").
 */
export const CONFLICT_KINDS = [
  option('OrsDetailsDiffer', 'Overseas site details differ'),
  option('InterimSiteDetailsDiffer', 'Interim site details differ'),
  option('OrsIdMissing', 'ORS ID missing'),
  option('InterimSiteRenumbered', 'Interim site renumbered'),
  option('DuplicateLiveApplications', 'Duplicate live applications'),
  option('RegistrationNumberDiffers', 'Registration number differs'),
  option('AccreditationNumberMissing', 'Accreditation number missing'),
  option('AccreditationAlreadyExists', 'Accreditation already exists'),
  option('ReExDetailsDiffer', 'ReEx details differ from accredited site'),
  option('SeededDetailsDiffer', 'Organisation or registration details differ'),
  option('SiteApprovalDatesDiffer', 'Site approval dates differ'),
  option('AccreditationNumberDiffers', 'Accreditation number differs')
]

/**
 * A conflict's kind in words. A kind this page doesn't know is shown as
 * stored and logged at Error with the conflict's id and the backend call it
 * came from, so it is noticed, as an unknown status is (Tom's decision,
 * RA-753: "Show as stored + log"). The page carries on.
 *
 * @param {string} kind as stored
 * @param {string} id the conflict's id
 * @param {import('pino').Logger} logger
 * @param {string} endpoint the backend path the conflict came from, as logged: the search's, or the conflict page's `…/{id}`
 * @returns {string}
 */
export function kindText(kind, id, logger, endpoint) {
  const known = CONFLICT_KINDS.find(({ value }) => value === kind)
  if (known) {
    return known.text
  }
  logger.error(
    { record: { type: MIGRATION_CONFLICTS_TYPE, id }, kind },
    `epr-register-enrol-backend GET ${endpoint} returned a conflict kind this page does not know`
  )
  return kind
}

// An identifier as the search row has it: blank or null is not held. The
// migration stores a blank ReEx registration ID when the Legacy application
// had none (the backend's contract, RA-823), which is a value not held.
const heldOrNot = (value) => held(value) ?? NOT_HELD

/**
 * RA-823: the conflicts the Operator journey migration recorded, from
 * epr-register-enrol-backend's `migrationConflicts` collection. One row is
 * the conflict's kind (linking to its conflict page), the ReEx registration
 * ID, ORS ID and site number it names, how many applications it concerns
 * and when it was recorded, most recent first. Nothing is masked: the
 * collection holds ids, ORS ids, site numbers, its kind and a date, never
 * names, addresses or contact details (MigrationConflict.cs's own doc
 * comment), so there is no personal data to mask.
 *
 * @type {import('./record-types.js').RecordType}
 */
export const MIGRATION_CONFLICTS = {
  value: MIGRATION_CONFLICTS_TYPE,
  text: 'Migration conflicts',
  inUrl: true,
  // The conflict page's first core detail, and its heading.
  reference: { heading: CONFLICT_KIND },
  title: SEARCH_TITLE,
  noun: { one: 'migration conflict', many: 'migration conflicts' },
  counted: { one: 'conflict', many: 'conflicts' },
  path: PATH,
  auditAction: `search-operator-journey-${MIGRATION_CONFLICTS_TYPE}`,
  unavailable: 'Migration conflicts are unavailable right now.',
  noResults: 'No records found',
  orderHint: 'Most recently recorded first',
  searchLabel: SEARCH_TITLE,
  // The backend matches each field's whole value: an ObjectId field (the
  // conflict, registration or application ID) whatever its hex case, a ReEx
  // registration ID or ORS ID case and all.
  searchHint:
    'The exact conflict ID, ReEx registration ID, registration ID, application ID or ORS ID',
  searchFieldsHint: 'Leave them all unticked to search them all.',
  searchFields: searchFields(
    'id',
    'reExRegistrationId',
    'registrationId',
    'applicationId',
    'orsId'
  ),
  filters: [{ name: 'kind', heading: CONFLICT_KIND, options: CONFLICT_KINDS }],
  columns: [
    CONFLICT_KIND,
    'ReEx registration ID',
    'ORS ID',
    'Site number',
    'Applications',
    'Recorded'
  ],
  row(item, logger) {
    const recorded = ukDateTime(item.recordedAt)
    return [
      {
        text: kindText(item.kind, item.id, logger, PATH),
        href: operatorJourneyRecordHref(MIGRATION_CONFLICTS, item.id),
        classes: 'app-results__ref-cell'
      },
      {
        text: heldOrNot(item.reExRegistrationId),
        classes: 'app-results__reference'
      },
      { text: heldOrNot(item.orsId), classes: 'app-results__reference' },
      { text: heldOrNot(item.siteNumber) },
      { text: String(item.applicationCount) },
      {
        text: recorded.date,
        hint: recorded.time,
        classes: 'app-results__updated'
      }
    ]
  },
  // What the backend always sends with a conflict (its RA-823 contract). A
  // row without them is a response this page can't show, so the search
  // fails rather than showing a made-up row.
  itemSchema: Joi.object({
    id: Joi.string().required(),
    kind: Joi.string().required(),
    reExRegistrationId: Joi.string().allow('').required(),
    orsId: Joi.string().allow(null, '').required(),
    siteNumber: Joi.string().allow(null, '').required(),
    applicationCount: Joi.number().integer().min(0).required(),
    recordedAt: Joi.string().isoDate().required()
  }).unknown(true)
}
