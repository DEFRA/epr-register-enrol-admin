import { http, HttpResponse } from 'msw'

import { mswServer } from './msw-server.js'

// Where the default config looks for epr-register-enrol-backend.
export const BACKEND_URL = 'http://localhost:8080'

// The people in the stored documents, whose details tests check are masked.
const PHONE = '07700 900123'
const MARY_CLARKE = 'Mary Clarke'
const MARY_CLARKE_EMAIL = 'mary.clarke@example.com'

// The accreditation the Operator journey fixtures describe: its entity id and
// number, the same in its search item, its versions and its documents.
const ACCREDITATION_ENTITY_ID = '6650f1c2a1b2c3d4e5f60801'
const ACCREDITATION_NUMBER = 'A27ER5001120018PL'

/**
 * A stored Legacy accreditation application as GET
 * /admin/accreditation-applications returns it, personal data included,
 * so tests can check none of it reaches the page.
 */
export function legacyApplication(overrides = {}) {
  return {
    applicationId: '1c3e5a7b9d0f4b2c8e4a6c8e',
    organisationId: 'f0e1d2c3-0000-4000-8000-000000000112',
    orgId: 500112,
    organisationName: 'Calder Valley Recycling Ltd',
    year: 2027,
    registrationId: 'b1a2c3d4-0000-4000-8000-000000000001',
    isExporter: false,
    nation: 'England',
    siteAddress: '12 Mill Lane, Hebden Bridge, HX7 8AA',
    companyRegisterAddressPostcode: 'HX7 8AA',
    companyRegisteredAddress: '1 Registered Office Road, Halifax, HX1 1AA',
    isUkRegisteredAddress: true,
    companiesHouseNumber: '01234567',
    permitNumbers: ['EPR/AB1234CD'],
    wasteProcessingType: 'reprocessor',
    materialType: 'Plastic',
    applicationStatus: 'Approved',
    registrationReference: 'R25ER5001120018PL',
    accreditationReference: 'A27ER5001120018PL',
    paymentReference: 'PAY-SECRET-REF',
    submittedBy: {
      fullName: 'Priya Submitter',
      jobTitle: 'Director',
      email: 'priya.submitter@example.com'
    },
    submitterContactDetails: {
      fullName: 'Sam Contact',
      email: 'sam.contact@example.com',
      phone: PHONE,
      jobTitle: 'Compliance manager'
    },
    prns: { signatories: [{ fullName: 'Pat Signatory' }] },
    businessPlan: { notes: 'Confidential expansion plan' },
    updatedAt: '2026-11-18T10:00:00Z',
    ...overrides
  }
}

/**
 * Serve epr-register-enrol-backend's search for this test, and record each
 * request it receives.
 *
 * @param {(request: Request) => Response | Promise<Response>} respond
 */
export function useFakeBackend(respond) {
  const requests = []
  mswServer.use(
    http.get(
      `${BACKEND_URL}/admin/accreditation-applications`,
      ({ request }) => {
        requests.push(request)
        return respond(request)
      }
    )
  )
  return requests
}

/** A page of results, as the backend sends it. */
export const resultsPage = (
  items,
  { totalItems = items.length, pageNumber = 1, limit = 50 } = {}
) => HttpResponse.json({ pageNumber, limit, totalItems, items })

/**
 * A stored Legacy accreditation application as GET
 * /admin/accreditation-applications/{reference} returns it: the raw Mongo
 * document in relaxed extended JSON, personal data included, with enums
 * stored as numbers.
 */
export function storedApplication(overrides = {}) {
  return {
    _id: { $oid: '6716a3c09e4b2d1f8a5c7e30' },
    organisationId: '8f3b2c1a-6d4e-4f5a-9b7c-2e1d0a9f8c76',
    orgId: 500318,
    organisationName: 'Testmore Glass Ltd',
    year: 2027,
    isExporter: false,
    nation: 'Scotland',
    siteAddress: 'Unit 4, Furnace Industrial Estate, Glasgow',
    companiesHouseNumber: 'SC000000',
    permitNumbers: [],
    materialType: 'Glass',
    applicationStatus: 'Approved',
    applicationReference: 'AP27EA500500ABPL',
    caseManagementWorkItemId: {
      $binary: { base64: '4EuaMm8dTCKoXl08nA8aJA==', subType: '04' }
    },
    registrationReference: 'R25ER5003180009GL',
    accreditationReference: 'A27ER5003180009GL',
    withdrawalReason: '',
    submittedBy: {
      fullName: MARY_CLARKE,
      jobTitle: 'Operations Director',
      email: MARY_CLARKE_EMAIL
    },
    submitterContactDetails: {
      fullName: 'Sam Contact',
      email: 'sam@example.com',
      phone: PHONE
    },
    updatedAt: { $date: '2026-12-03T15:12:00Z' },
    version: 14,
    prns: {
      plannedTonnageBand: 2,
      authorisers: [{ fullName: MARY_CLARKE, email: MARY_CLARKE_EMAIL }],
      sectionStatus: 3
    },
    retiredField: 'kept as stored',
    ...overrides
  }
}

/**
 * Serve epr-register-enrol-backend's read of one application for this test,
 * and record each request it receives.
 *
 * @param {() => Response | Promise<Response>} respond
 */
export function useFakeRecord(respond) {
  const requests = []
  mswServer.use(
    http.get(
      `${BACKEND_URL}/admin/accreditation-applications/:reference`,
      ({ request }) => {
        requests.push(request)
        return respond()
      }
    )
  )
  return requests
}

/**
 * An Operator journey item as GET /admin/operator-journey/accreditations
 * returns it (RA-753 contract).
 */
export function operatorJourneyAccreditation(overrides = {}) {
  return {
    id: ACCREDITATION_ENTITY_ID,
    accreditationNumber: ACCREDITATION_NUMBER,
    status: 'Approved',
    year: 2027,
    tonnageBand: 'up_to_5000',
    registrationId: '6650f1c2a1b2c3d4e5f60802',
    registrationNumber: 'R25ER5001120018PL',
    material: 'Plastic',
    organisation: {
      id: '6650f1c2a1b2c3d4e5f60718',
      name: 'Harbourside Plastics Ltd',
      number: 500112
    },
    updatedAt: '2026-11-20T09:14:03.123Z',
    ...overrides
  }
}

/**
 * Serve one of epr-register-enrol-backend's Operator journey searches, or its
 * overseas site countries, for this test, and record each request it receives.
 *
 * @param {string} path e.g. /admin/operator-journey/accreditations
 * @param {(request: Request) => Response | Promise<Response>} respond
 */
export function useFakeOperatorJourney(path, respond) {
  const requests = []
  mswServer.use(
    http.get(`${BACKEND_URL}${path}`, ({ request }) => {
      requests.push(request)
      return respond(request)
    })
  )
  return requests
}

/**
 * A Case Management user's id, as a version's `lastChange.changedBy` can hold
 * one instead of a name (admin-api.yaml, `OperatorJourneyChange`).
 */
export const CHANGED_BY_USER_ID = 'b7d2e9f0-4c1a-4e8b-9f3d-2a6c8e1b5d47'

/**
 * One item of GET /admin/operator-journey/{type}/{entityId}/versions (RA-754
 * contract): a version's summary. `validTo` is the backend's end-of-time
 * sentinel while the version is current.
 */
export function versionItem(overrides = {}) {
  return {
    id: '6650f1c2a1b2c3d4e5f60a04',
    version: 4,
    validFrom: '2026-11-01T10:00:00.000Z',
    validTo: '9999-12-31T23:59:59.999Z',
    isCurrent: true,
    status: 'Approved',
    lastChange: {
      reason: 'TonnageBandChanged',
      changedBy: 'Sam Support',
      correlationId: '0af7651916cd43dd8448eb211c80319c',
      applicationId: null,
      details: null
    },
    ...overrides
  }
}

/**
 * The versions of an accreditation as the backend lists them, newest first:
 * Approved (v1), Suspended (v2), Approved again (v3) and its tonnage band
 * changed (v4, current), so its status last changed at v3.
 */
export function accreditationVersions() {
  const lastChange = (reason, changedBy = null) => ({
    reason,
    changedBy,
    correlationId: null,
    applicationId: null,
    details: null
  })
  return [
    versionItem(),
    versionItem({
      id: '6650f1c2a1b2c3d4e5f60a03',
      version: 3,
      validFrom: '2026-10-20T09:00:00.000Z',
      validTo: '2026-11-01T10:00:00.000Z',
      isCurrent: false,
      lastChange: lastChange('Reinstated', CHANGED_BY_USER_ID)
    }),
    versionItem({
      id: '6650f1c2a1b2c3d4e5f60a02',
      version: 2,
      validFrom: '2026-10-10T09:00:00.000Z',
      validTo: '2026-10-20T09:00:00.000Z',
      isCurrent: false,
      status: 'Suspended',
      lastChange: lastChange('Suspended')
    }),
    versionItem({
      id: '6650f1c2a1b2c3d4e5f60a01',
      version: 1,
      validFrom: '2026-10-01T09:00:00.000Z',
      validTo: '2026-10-10T09:00:00.000Z',
      isCurrent: false,
      lastChange: lastChange('ApplicationApproved')
    })
  ]
}

/** The versions list's response: every version, and how many there are. */
export const versionsResponse = (
  items = accreditationVersions(),
  { entityId = ACCREDITATION_ENTITY_ID, ...overrides } = {}
) =>
  HttpResponse.json({
    entityId,
    totalVersions: items.length,
    items,
    ...overrides
  })

/**
 * An accreditation's stored version document as GET
 * /admin/operator-journey/accreditations/{id} returns it: the raw Mongo
 * document in relaxed extended JSON, personal data included.
 */
export function storedAccreditationVersion(overrides = {}) {
  return {
    _id: { $oid: '6650f1c2a1b2c3d4e5f60a04' },
    entityId: { $oid: ACCREDITATION_ENTITY_ID },
    version: 4,
    validFrom: { $date: '2026-11-01T10:00:00Z' },
    validTo: { $date: '9999-12-31T23:59:59.999Z' },
    isCurrent: true,
    lastChange: { reason: 'TonnageBandChanged', changedBy: 'Sam Support' },
    registrationId: { $oid: '6650f1c2a1b2c3d4e5f60802' },
    applicationId: { $oid: '6650f1c2a1b2c3d4e5f60901' },
    year: 2027,
    accreditationNumber: ACCREDITATION_NUMBER,
    status: 'Approved',
    tonnageBand: 'up_to_5000',
    signatories: [
      {
        fullName: MARY_CLARKE,
        email: MARY_CLARKE_EMAIL,
        phone: PHONE
      }
    ],
    ...overrides
  }
}

/** A stored organisation, which has no versions. */
export function storedOrganisation(overrides = {}) {
  return {
    _id: { $oid: '6650f1c2a1b2c3d4e5f60718' },
    reExOrganisationId: 'a7d1c2e3-0000-4000-8000-000000000718',
    organisationNumber: 500112,
    name: 'Harbourside Plastics Ltd',
    tradingName: 'Harbourside',
    contactDetails: { fullName: 'Jo Bloggs', email: 'jo.bloggs@example.com' },
    users: [
      { contactId: 'c-1', fullName: 'Ann Lee', email: 'ann@example.org' }
    ],
    partnership: {
      type: 'ltd',
      partners: [{ name: 'Pat Lee', type: 'individual' }]
    },
    updatedAt: { $date: '2026-11-20T09:14:03.123Z' },
    ...overrides
  }
}

/**
 * The exact-match filters each Operator journey search takes for the
 * records that link to another (RA-755), as epr-register-enrol-backend
 * declares them per type: any other filter is `400 unknown_parameter`. An
 * ObjectId or GUID filter matches whatever its case; `reExOrganisationId`
 * matches exactly, case and all. A fake search matches a row by the value it
 * holds under `links[name]`.
 */
export const OPERATOR_JOURNEY_LINK_FILTERS = {
  accreditations: ['registrationId', 'applicationId', 'overseasSiteId'],
  applications: [
    'registrationId',
    'reExOrganisationId',
    'caseManagementWorkItemId'
  ],
  registrations: ['organisationId'],
  'overseas-sites': [
    'registrationId',
    'proposedByApplicationId',
    'interimSiteProposedByApplicationId'
  ],
  organisations: ['reExOrganisationId']
}

/** The link filters matched exactly, case and all. */
export const CASE_SENSITIVE_LINK_FILTERS = new Set(['reExOrganisationId'])

/**
 * A fake of GET /admin/accreditation-applications/{reference} holding these
 * Legacy applications: each is found by its `_id` or its application
 * reference, and any other reference is the backend's 404.
 *
 * @param {...object} applications as storedApplication returns them
 */
export const legacyHolding =
  (...applications) =>
  (request) => {
    const reference = decodeURIComponent(
      new URL(request.url).pathname.split('/').at(-1)
    )
    const application = applications.find(
      ({ _id, applicationReference }) =>
        _id.$oid === reference || applicationReference === reference
    )
    return application
      ? HttpResponse.json(application)
      : HttpResponse.json({ code: 'application_not_found' }, { status: 404 })
  }

// RA-931: GET /admin/operator-journey/model-comparisons.
export const MODEL_COMPARISONS = '/admin/operator-journey/model-comparisons'

/**
 * The comparison's answer for the one identifier asked by, finding no
 * applications: what a record page's Legacy vs model tab gets unless a test
 * serves it otherwise.
 *
 * @param {Request} request
 */
export function emptyModelComparison(request) {
  const [[lookupBy, lookupValue]] = new URL(request.url).searchParams
  return HttpResponse.json({
    lookupBy,
    lookupValue,
    legacyState: 'current',
    applicationsLeftOut: 0,
    groups: []
  })
}

/**
 * One application as the comparison sends it (RA-931 contract), matching the
 * model, with no differences.
 */
export const comparedApplication = (overrides = {}) => ({
  applicationId: '6716a3c09e4b2d1f8a5c7e30',
  applicationStatus: 'Approved',
  updatedAt: '2026-12-03T15:12:00Z',
  registrationReference: 'R25ER5003180009GL',
  accreditationReference: 'A27ER5003180009GL',
  outcome: 'matching',
  unreadableKind: null,
  differences: [],
  modelOnly: [],
  conflicts: [],
  conflictsUnreadableKind: null,
  ...overrides
})

/** A model-only value nothing accounts for (reason NoSource). */
export const unexplainedValue = (path = 'registration.siteName') => ({
  path,
  reason: 'NoSource',
  explained: false,
  level: 'registration',
  personal: false,
  modelValue: null,
  siblings: [],
  registrationHistory: null,
  organisationSource: null
})

/**
 * A fake comparison answering with these applications, in one registration
 * group, for the identifier asked by.
 *
 * @param {object[]} applications as comparedApplication returns them
 * @param {{ applicationsLeftOut?: number, legacyState?: string }} [options]
 */
export const comparisonHolding =
  (applications, { applicationsLeftOut = 0, legacyState = 'current' } = {}) =>
  (request) => {
    const [[lookupBy, lookupValue]] = new URL(request.url).searchParams
    return HttpResponse.json({
      lookupBy,
      lookupValue,
      legacyState,
      applicationsLeftOut,
      groups: [
        {
          organisationId: '8f3b2c1a-6d4e-4f5a-9b7c-2e1d0a9f8c76',
          registrationId: '6650f1c2a1b2c3d4e5f60802',
          applications
        }
      ]
    })
  }

/**
 * Serve the lookups a record page makes for its Linked records (RA-755),
 * and its Legacy vs model tab (RA-931), with nothing found, unless a test
 * serves them itself: every Operator journey search finds no records, the
 * backend has no Legacy application with the reference asked for, and the
 * comparison finds no applications. Handlers a test adds later take
 * precedence. Each request is recorded under its name.
 *
 * @param {object} [respond]
 * @param {(request: Request) => Response} [respond.operatorJourney]
 * @param {(request: Request) => Response} [respond.legacy]
 * @param {(request: Request) => Response} [respond.modelComparison]
 */
export function useLinkedRecords({
  operatorJourney = () => resultsPage([]),
  legacy = () =>
    HttpResponse.json({ code: 'application_not_found' }, { status: 404 }),
  modelComparison = emptyModelComparison
} = {}) {
  const requests = { operatorJourney: [], legacy: [], modelComparison: [] }
  mswServer.use(
    // RA-931: a record page's Legacy vs model tab. Before the searches, which
    // its path would match too.
    http.get(`${BACKEND_URL}${MODEL_COMPARISONS}`, ({ request }) => {
      requests.modelComparison.push(request)
      return modelComparison(request)
    }),
    http.get(`${BACKEND_URL}/admin/operator-journey/:type`, ({ request }) => {
      requests.operatorJourney.push(request)
      return operatorJourney(request)
    }),
    http.get(
      `${BACKEND_URL}/admin/accreditation-applications/:reference`,
      ({ request }) => {
        requests.legacy.push(request)
        return legacy(request)
      }
    )
  )
  return requests
}

// RA-823: the conflicts epr-register-enrol-backend's migration recorded.

const MIGRATION_CONFLICT_KINDS = [
  'OrsDetailsDiffer',
  'InterimSiteDetailsDiffer',
  'OrsIdMissing',
  'InterimSiteRenumbered',
  'DuplicateLiveApplications',
  'RegistrationNumberDiffers',
  'AccreditationNumberMissing',
  'AccreditationAlreadyExists',
  'ReExDetailsDiffer',
  'SeededDetailsDiffer',
  'SiteApprovalDatesDiffer',
  'AccreditationNumberDiffers'
]

/**
 * A stored migration conflict as GET
 * /admin/operator-journey/migration-conflicts/{id} returns it: the raw
 * Mongo document in relaxed extended JSON. It holds ids only, and leaves
 * out a field it holds no value for (registrationId, orsId, siteNumber,
 * winnerApplicationId).
 */
export function storedMigrationConflict(overrides = {}) {
  return {
    _id: { $oid: '6750a1b2c3d4e5f60718c001' },
    kind: 'OrsDetailsDiffer',
    reExRegistrationId: 'REX-REG-0042',
    registrationId: { $oid: '6650f1c2a1b2c3d4e5f60802' },
    orsId: 'ORS-0001',
    winnerApplicationId: { $oid: '6716a3c09e4b2d1f8a5c7e30' },
    applicationIds: [
      { $oid: '6716a3c09e4b2d1f8a5c7e31' },
      { $oid: '6716a3c09e4b2d1f8a5c7e32' }
    ],
    recordedAt: { $date: '2026-11-01T09:00:00Z' },
    ...overrides
  }
}

const idsOf = (conflict) =>
  [conflict.winnerApplicationId, ...conflict.applicationIds]
    .filter(Boolean)
    .map(({ $oid }) => $oid)

/**
 * A conflict's search row, as the backend's RA-823 contract makes it from
 * the stored document: its ids as text, null where not held, and how many
 * distinct applications it names, the kept one included.
 */
export const migrationConflictRow = (conflict) => ({
  id: conflict._id.$oid,
  kind: conflict.kind,
  reExRegistrationId: conflict.reExRegistrationId,
  registrationId: conflict.registrationId?.$oid ?? null,
  orsId: conflict.orsId ?? null,
  siteNumber: conflict.siteNumber ?? null,
  applicationCount: new Set(idsOf(conflict)).size,
  recordedAt: new Date(conflict.recordedAt.$date).toISOString()
})

// What each search field matches, and how: an ObjectId field whatever its
// hex case, as the backend parses `q` as an ObjectId (ObjectId.TryParse); a
// text field case and all.
const asObjectId = (value) => value.toLowerCase()
const asText = (value) => value
const SEARCH_FIELDS = {
  id: { values: (conflict) => [conflict._id.$oid], as: asObjectId },
  reExRegistrationId: {
    values: (conflict) => [conflict.reExRegistrationId],
    as: asText
  },
  registrationId: {
    values: (conflict) => [conflict.registrationId?.$oid],
    as: asObjectId
  },
  applicationId: { values: idsOf, as: asObjectId },
  orsId: { values: (conflict) => [conflict.orsId], as: asText }
}

const badRequest = (code) => HttpResponse.json({ code }, { status: 400 })

/**
 * A fake of GET /admin/operator-journey/migration-conflicts holding these
 * conflicts, as the backend's RA-823 contract answers it: `q` matches each
 * field searched (all five when none is named) whole, an ObjectId field
 * whatever its hex case, `kind` is
 * repeatable and any of them matches, newest first, a page of `limit` at a
 * time. A parameter or kind it doesn't take is its 400.
 *
 * @param {object[]} conflicts as storedMigrationConflict returns them
 */
export const migrationConflictsHolding = (conflicts) => (request) => {
  const params = new URL(request.url).searchParams
  const accepted = ['q', 'searchFields', 'kind', 'pageNumber', 'limit']
  if ([...params.keys()].some((name) => !accepted.includes(name))) {
    return badRequest('unknown_parameter')
  }
  const kinds = params.getAll('kind')
  if (kinds.some((kind) => !MIGRATION_CONFLICT_KINDS.includes(kind))) {
    return badRequest('invalid_kind')
  }
  const fields = params.getAll('searchFields')
  if (fields.some((field) => !(field in SEARCH_FIELDS))) {
    return badRequest('invalid_search_fields')
  }
  const q = params.get('q')
  const searched = fields.length ? fields : Object.keys(SEARCH_FIELDS)
  const rows = conflicts
    .filter((conflict) => !kinds.length || kinds.includes(conflict.kind))
    .filter(
      (conflict) =>
        !q ||
        searched.some((field) => {
          const { values, as } = SEARCH_FIELDS[field]
          return values(conflict).includes(as(q))
        })
    )
    .toSorted(
      (a, b) =>
        Date.parse(b.recordedAt.$date) - Date.parse(a.recordedAt.$date) ||
        b._id.$oid.localeCompare(a._id.$oid)
    )
    .map(migrationConflictRow)
  const pageNumber = Number(params.get('pageNumber'))
  const limit = Number(params.get('limit'))
  return resultsPage(rows.slice((pageNumber - 1) * limit, pageNumber * limit), {
    totalItems: rows.length,
    pageNumber,
    limit
  })
}

/**
 * A fake of GET /admin/operator-journey/migration-conflicts/{id} holding
 * these conflicts: each found by its `_id`, whatever its hex case, an id
 * that isn't 24 hex
 * characters is `400 invalid_id`, and any other is `404 record_not_found`.
 *
 * @param {...object} conflicts as storedMigrationConflict returns them
 */
export const migrationConflictHolding =
  (...conflicts) =>
  (request) => {
    const id = new URL(request.url).pathname.split('/').at(-1)
    if (!/^[\da-f]{24}$/i.test(id)) {
      return badRequest('invalid_id')
    }
    // An ObjectId, whatever its hex case.
    const conflict = conflicts.find(({ _id }) => _id.$oid === id.toLowerCase())
    return conflict
      ? HttpResponse.json(conflict)
      : HttpResponse.json({ code: 'record_not_found' }, { status: 404 })
  }
