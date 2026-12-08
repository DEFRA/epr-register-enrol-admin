import {
  APPLICATIONS,
  accreditationsWhere,
  applicationsForWorkItem,
  applicationsWhere,
  legacyApplication,
  operatorJourneyRecord,
  operatorJourneyRecordByNumber,
  organisationByReExId,
  overseasSitesWhere,
  registrationsWhere,
  workItem,
  workItemsWhere
} from './linked-records.js'

/**
 * What each record page links to (RA-755): one table per page, read by
 * linked-records.js's linkedRecordsPanel and documentLinks.
 */

const OPERATOR_APPLICATION = 'Operator application'
const LEGACY_APPLICATION = 'Legacy application'
const REGISTRATION = 'Registration'
const ORGANISATION = 'Organisation'
const WORK_ITEM = 'Case management work item'
const ACCREDITATION = 'Accreditation'
const WORK_ITEMS = 'Case management work items'
const OVERSEAS_SITES = 'Overseas reprocessing sites'
const OPERATOR_APPLICATIONS = 'Operator applications'
const LEGACY_APPLICATIONS = 'Legacy applications'
const KEPT_APPLICATION = 'Kept application'
// A conflict's applicationIds: for a details conflict, the ones whose values
// were not kept; for one with no winner, all of them (MigrationConflict.cs).
const APPLICATIONS_CONCERNED = 'Applications concerned'

const registration = operatorJourneyRecord('registrations')
const application = operatorJourneyRecord(APPLICATIONS)

// RA-755: an operator application links to its Operator journey page and,
// beside it, its Legacy Record page, which has the same id. For a list of
// applications found, the Legacy Record pages are a row of their own, one
// per application, under the applications.
const legacyApplicationsOf = (applications) => ({
  key: LEGACY_APPLICATIONS,
  via: applications,
  lookup: legacyApplication,
  panelOnly: true
})

const registrationApplications = {
  key: OPERATOR_APPLICATIONS,
  lookup: applicationsWhere('registrationId'),
  panelOnly: true
}
// RA-755: the applications that proposed an overseas site's interim sites.
const interimSiteProposers = {
  key: 'Interim sites proposed by',
  path: 'interimSites[].proposedByApplicationId',
  lookup: application
}

// An accreditation or registration named by its number, in a document only:
// the panel lists the same record by its id.
const accreditationByNumber = operatorJourneyRecordByNumber(
  'accreditations',
  'accreditationNumber'
)
const registrationByNumber = operatorJourneyRecordByNumber(
  'registrations',
  'registrationNumber'
)
const inDocument = (path, lookup) => ({
  key: path,
  path,
  lookup,
  documentOnly: true
})

const organisationApplications = {
  key: OPERATOR_APPLICATIONS,
  path: 'reExOrganisationId',
  lookup: applicationsWhere('reExOrganisationId'),
  panelOnly: true
}

/**
 * What each Operator journey record type links to (RA-755): for an
 * accreditation, AC01's list, with every Case management work item holding
 * its number; for every other type each record one hop away, forward and
 * back. An operator application is its Operator journey page, with its
 * Legacy Record page beside it.
 *
 * @type {Record<string, LinkSpec[]>}
 */
export const OPERATOR_JOURNEY_LINKS = {
  accreditations: [
    {
      key: WORK_ITEMS,
      path: 'accreditationNumber',
      lookup: workItemsWhere('accreditationNumber'),
      panelOnly: true
    },
    { key: OPERATOR_APPLICATION, path: 'applicationId', lookup: application },
    {
      key: LEGACY_APPLICATION,
      path: 'applicationId',
      lookup: legacyApplication,
      panelOnly: true
    },
    { key: REGISTRATION, path: 'registrationId', lookup: registration },
    {
      key: OVERSEAS_SITES,
      path: 'accreditationOverseasSites[].overseasSiteId',
      lookup: operatorJourneyRecord('overseas-sites')
    }
  ],
  [APPLICATIONS]: [
    { key: WORK_ITEM, path: 'caseManagementWorkItemId', lookup: workItem },
    { key: LEGACY_APPLICATION, lookup: legacyApplication, panelOnly: true },
    {
      key: 'Accreditations',
      lookup: accreditationsWhere('applicationId'),
      panelOnly: true
    },
    { key: REGISTRATION, path: 'registrationId', lookup: registration },
    {
      key: ORGANISATION,
      path: 'reExOrganisationId',
      lookup: organisationByReExId
    },
    // RA-755: the overseas sites it proposed, one hop back.
    {
      key: OVERSEAS_SITES,
      lookup: overseasSitesWhere('proposedByApplicationId'),
      panelOnly: true
    },
    // RA-755: the overseas sites with an interim site it proposed, one hop
    // back (the site's page links it as "Interim sites proposed by").
    {
      key: 'Overseas sites with interim sites it proposed',
      lookup: overseasSitesWhere('interimSiteProposedByApplicationId'),
      panelOnly: true
    }
  ],
  registrations: [
    {
      key: ORGANISATION,
      path: 'organisationId',
      lookup: operatorJourneyRecord('organisations')
    },
    registrationApplications,
    legacyApplicationsOf(registrationApplications),
    {
      key: 'Accreditations',
      lookup: accreditationsWhere('registrationId'),
      panelOnly: true
    },
    {
      key: OVERSEAS_SITES,
      lookup: overseasSitesWhere('registrationId'),
      panelOnly: true
    },
    // RA-755: the Case management work items naming its registration
    // number; none for a registration with no number yet.
    {
      key: WORK_ITEMS,
      path: 'registrationNumber',
      lookup: workItemsWhere('registrationNumber'),
      panelOnly: true
    }
  ],
  'overseas-sites': [
    { key: REGISTRATION, path: 'registrationId', lookup: registration },
    {
      key: 'Accreditations',
      lookup: accreditationsWhere('overseasSiteId'),
      panelOnly: true
    },
    {
      key: 'Proposed by application',
      path: 'proposedByApplicationId',
      lookup: application
    },
    {
      key: LEGACY_APPLICATION,
      path: 'proposedByApplicationId',
      lookup: legacyApplication,
      panelOnly: true
    },
    interimSiteProposers,
    legacyApplicationsOf(interimSiteProposers)
  ],
  organisations: [
    {
      key: 'Registrations',
      lookup: registrationsWhere('organisationId'),
      panelOnly: true
    },
    organisationApplications,
    legacyApplicationsOf(organisationApplications),
    // RA-755: the Case management work items naming its ReEx organisation
    // id.
    {
      key: WORK_ITEMS,
      path: 'reExOrganisationId',
      lookup: workItemsWhere('operatorOrganisationId'),
      panelOnly: true
    }
  ],
  // RA-823 AC05: the registration and applications a migration conflict
  // names, by their entity ids, the application whose values were kept
  // (its winner) apart from the rest, so it is marked as kept: listed once,
  // as kept, should applicationIds name it too. Each
  // application's Legacy Record page, which has the same id, is beside it.
  // An id no record has is "Not found": a conflict can name an application
  // the migration never got as far as writing.
  'migration-conflicts': [
    { key: REGISTRATION, path: 'registrationId', lookup: registration },
    {
      key: KEPT_APPLICATION,
      path: 'winnerApplicationId',
      lookup: application
    },
    {
      key: `${KEPT_APPLICATION} (Legacy)`,
      path: 'winnerApplicationId',
      lookup: legacyApplication,
      panelOnly: true
    },
    {
      key: APPLICATIONS_CONCERNED,
      path: 'applicationIds[]',
      except: 'winnerApplicationId',
      lookup: application
    },
    {
      key: `${APPLICATIONS_CONCERNED} (Legacy)`,
      path: 'applicationIds[]',
      except: 'winnerApplicationId',
      lookup: legacyApplication,
      panelOnly: true
    }
  ]
}

/**
 * What a Legacy accreditation application links to (RA-755: the Legacy
 * Record page has the panel too): its work item, the Operator journey application with its `_id`,
 * its registration and accreditation, and its organisation.
 *
 * @type {LinkSpec[]}
 */
export const LEGACY_APPLICATION_LINKS = [
  { key: WORK_ITEM, path: 'caseManagementWorkItemId', lookup: workItem },
  { key: OPERATOR_APPLICATION, lookup: application, panelOnly: true },
  { key: REGISTRATION, path: 'registrationEntityId', lookup: registration },
  {
    key: ACCREDITATION,
    path: 'accreditationEntityId',
    lookup: operatorJourneyRecord('accreditations')
  },
  { key: ORGANISATION, path: 'organisationId', lookup: organisationByReExId },
  // The same registration and accreditation by their numbers, and last
  // year's accreditation, which only its number names.
  inDocument('registrationReference', registrationByNumber),
  inDocument('accreditationReference', accreditationByNumber),
  inDocument(
    'lastYearsAccreditationNumber.accreditationNumber',
    accreditationByNumber
  )
]

// A work item's operator application (AC02), on its Operator journey page
// and its Legacy Record page.
function workItemApplications(references, legacy) {
  // A type whose payload names its application (an overseas site change's
  // `accreditationApplicationId`): that id is the Legacy application's `_id`
  // and the Operator journey application's id alike. The backend keeps such
  // a work item's id on its change request, not on the application, so the
  // application is found by the id the payload names, never by
  // `caseManagementWorkItemId`.
  const path = references?.application && `payload.${references.application}`
  if (path) {
    return [
      { key: OPERATOR_APPLICATION, path, lookup: application, panelOnly: true },
      { key: LEGACY_APPLICATION, path, lookup: legacyApplication }
    ]
  }
  // Otherwise the Operator journey application holding the work item's id,
  // and the Legacy one RA-751 finds for a re-accreditation.
  return [
    {
      key: OPERATOR_APPLICATION,
      lookup: applicationsForWorkItem,
      panelOnly: true
    },
    { key: LEGACY_APPLICATION, fixed: legacy },
    // In the document only, should the payload name one: the panel finds
    // the application by the work item's id.
    inDocument('payload.accreditationApplicationId', legacyApplication)
  ]
}

/**
 * What a case management work item links to (AC02): its operator
 * application, and the accreditation, registration and organisation its
 * payload names.
 *
 * @param {{ accreditation: string, registration: string, application?: string } | undefined} references
 *   where its type's payload holds its accreditation and registration
 *   numbers, and its application's id when it names one; none for a type the
 *   Admin UI doesn't know
 * @param {Lookup | undefined} legacy its Legacy application, when RA-751's
 *   lookup found one
 * @returns {LinkSpec[]}
 */
export const workItemLinks = (references, legacy) => [
  ...workItemApplications(references, legacy),
  // In the document only: the id the operator backend sent, which is its
  // Legacy application's `_id`.
  {
    key: LEGACY_APPLICATION,
    path: 'payload.operatorApplicationId',
    lookup: legacyApplication,
    documentOnly: true
  },
  // In the document only, as the panel lists the same records: the
  // application by its reference, and last year's accreditation by its
  // number.
  inDocument(
    'payload.applicationReference',
    operatorJourneyRecordByNumber(APPLICATIONS, 'applicationReference')
  ),
  inDocument(
    'payload.lastYearsAccreditationNumber.accreditationNumber',
    accreditationByNumber
  ),
  ...(references
    ? [
        {
          key: ACCREDITATION,
          path: `payload.${references.accreditation}`,
          lookup: accreditationByNumber
        },
        {
          key: REGISTRATION,
          path: `payload.${references.registration}`,
          lookup: registrationByNumber
        }
      ]
    : // A type the Admin UI doesn't know: where its payload keeps the
      // numbers is not known, as its core details say (and log at error).
      [ACCREDITATION, REGISTRATION].map((key) => ({
        key,
        absent: 'Not known for this work item type'
      }))),
  {
    key: ORGANISATION,
    path: 'payload.operatorOrganisationId',
    lookup: organisationByReExId
  }
]
