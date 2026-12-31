import Joi from 'joi'

import { config } from '#/config/config.js'
import { STATUSES } from '#/server/common/helpers/legacy-application.js'
import { LOOKUP_NAMES } from '#/server/common/helpers/legacy-vs-model.js'
import { signedGet as upstreamGet } from './signed-get.js'

// epr-register-enrol-backend, called as this service: the client ID only, with
// no user identity (AGENTS.md, Auth), so the six-line v3 form is signed.
const backend = () => ({
  name: 'epr-register-enrol-backend',
  url: config.get('backendApi.url'),
  timeoutMs: config.get('backendApi.timeoutMs'),
  sharedSecret: config.get('backendApi.sharedSecret'),
  trustHeaders: { 'x-cdp-client-id': config.get('backendApi.clientId') }
})

const signedGet = (path, logger, options) =>
  upstreamGet(backend(), path, logger, options)

// Only the page around the results. Each record type checks its own items.
const pageSchema = Joi.object({
  pageNumber: Joi.number().integer().min(1).required(),
  limit: Joi.number().integer().min(1).required(),
  totalItems: Joi.number().integer().min(0).required(),
  items: Joi.array().items(Joi.object()).required()
})
  .unknown(true)
  .required()

// A stored document: an object with an _id, whatever else it holds. A
// response without one is not an application, so it is a failure, not a page.
const applicationSchema = Joi.object({
  _id: Joi.object({ $oid: Joi.string().required() }).unknown(true).required()
})
  .unknown(true)
  .required()

// The backend's code for "no record has that reference", as opposed to a
// route it doesn't have.
const NOT_FOUND_CODE = 'application_not_found'

/**
 * Read one Legacy accreditation application, exactly as stored
 * (`GET /admin/accreditation-applications/{reference}`), by its application
 * reference, or by its `_id` when it has none (a draft). The document is
 * relaxed extended JSON and holds personal data: never log it.
 *
 * @param {string} reference the application reference or `_id`
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, application: object } | { ok: false, notFound?: true }>}
 */
export async function getLegacyAccreditationApplication(reference, logger) {
  const result = await signedGet(
    `/admin/accreditation-applications/${encodeURIComponent(reference)}`,
    logger,
    {
      logPath: '/admin/accreditation-applications/{reference}',
      schema: applicationSchema,
      isNotFound: (problem) => problem.error?.code === NOT_FOUND_CODE
    }
  )
  return result.ok ? { ok: true, application: result.body } : result
}

// A stored payment: an object with its paymentId, whatever else it holds.
const paymentSchema = Joi.object({ paymentId: Joi.string().required() })
  .unknown(true)
  .required()

/**
 * Read one payment, exactly as stored (`GET /admin/payments/{paymentId}`,
 * RA-861). The document is relaxed extended JSON and can hold personal data,
 * such as the name of the regulator who recorded an offline payment: never
 * log it.
 *
 * @param {string} paymentId
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, payment: object } | { ok: false, notFound?: true }>}
 */
export async function getPayment(paymentId, logger) {
  const result = await signedGet(
    `/admin/payments/${encodeURIComponent(paymentId)}`,
    logger,
    {
      logPath: '/admin/payments/{paymentId}',
      schema: paymentSchema,
      isNotFound: (problem) => problem.error?.code === 'payment_not_found'
    }
  )
  return result.ok ? { ok: true, payment: result.body } : result
}

// One of the Legacy ApplicationStatus values, and nothing else.
const legacyStatus = Joi.string()
  .valid(...STATUSES.map(({ value }) => value))
  .required()

// One Legacy application's status, looked up by the case management work item
// it is linked to. A found application must have an _id and one of the Legacy
// statuses; anything else is a response this service can't read, not a
// status to guess at.
const statusItemSchema = Joi.alternatives().try(
  Joi.object({
    workItemId: Joi.string().guid().required(),
    found: Joi.valid(true).required(),
    applicationId: Joi.string().required(),
    applicationStatus: legacyStatus
  }).unknown(true),
  Joi.object({
    workItemId: Joi.string().guid().required(),
    found: Joi.valid(false).required()
  }).unknown(true)
)

const statusesSchema = Joi.object({
  items: Joi.array().items(statusItemSchema).required()
})
  .unknown(true)
  .required()

/**
 * The current Legacy status of the application linked to each case management
 * work item (`GET /admin/accreditation-application-statuses`,
 * docs/openapi/admin-api.yaml in epr-register-enrol-backend), in one call.
 * The backend answers every id it is asked about, found or not; a response
 * that leaves one out, or adds one, is a failure.
 *
 * @param {string[]} workItemIds 1 to 50 work item ids
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, statuses: Map<string, { found: true, applicationId: string, applicationStatus: string } | { found: false }>} | { ok: false }>}
 */
export async function getLegacyStatusesForWorkItems(workItemIds, logger) {
  const path = '/admin/accreditation-application-statuses'
  const params = new URLSearchParams(
    workItemIds.map((id) => ['workItemId', id])
  )
  const result = await signedGet(path, logger, {
    params,
    schema: statusesSchema
  })
  if (!result.ok) {
    return result
  }

  const statuses = new Map(
    result.body.items.map(({ workItemId, ...status }) => [workItemId, status])
  )
  const answersEveryId =
    statuses.size === workItemIds.length &&
    workItemIds.every((id) => statuses.has(id))
  if (!answersEveryId) {
    logger.error(
      `epr-register-enrol-backend GET ${path} did not answer for exactly the work items asked about`
    )
    return { ok: false }
  }
  return { ok: true, statuses }
}

const statusMappingSchema = Joi.object({
  statusPush: Joi.array()
    .items(
      Joi.object({
        stateId: Joi.string().required(),
        applicationStatus: legacyStatus
      }).unknown(true)
    )
    .unique('stateId')
    .required(),
  queryPush: Joi.object({ applicationStatus: legacyStatus })
    .unknown(true)
    .required()
})
  .unknown(true)
  .required()

/**
 * The Legacy status each case management push sets
 * (`GET /admin/case-management-status-mapping`, docs/openapi/admin-api.yaml
 * in epr-register-enrol-backend): for a status push, by the state it is
 * pushed for, and for a query push. The backend's receivers read the same
 * table, so this is what they do, not a copy of it.
 *
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, mapping: { statusPush: Map<string, string>, queryPush: string } } | { ok: false }>}
 */
export async function getCaseManagementStatusMapping(logger) {
  const result = await signedGet(
    '/admin/case-management-status-mapping',
    logger,
    { schema: statusMappingSchema }
  )
  return result.ok
    ? {
        ok: true,
        mapping: {
          statusPush: new Map(
            result.body.statusPush.map(({ stateId, applicationStatus }) => [
              stateId,
              applicationStatus
            ])
          ),
          queryPush: result.body.queryPush.applicationStatus
        }
      }
    : result
}

/**
 * A search of a record type (RA-740's Legacy applications, RA-753's
 * Operator journey types) as query parameters: the term, the fields it
 * searches and the type's filters, under the names the backend takes. The
 * Admin UI's /search URLs use the same names, so its links and its calls
 * build them here, in one place. Nothing else is sent: the Operator journey
 * endpoints refuse a parameter they don't take.
 *
 * @param {{ filters: { name: string }[] }} recordType
 * @param {{ q?: string, searchFields: string[] } & Record<string, string | number | string[]>} criteria
 * @returns {URLSearchParams}
 */
export function searchParams(recordType, { q, searchFields, ...filters }) {
  const params = new URLSearchParams()
  if (q) {
    params.append('q', q)
  }
  searchFields.forEach((field) => params.append('searchFields', field))
  for (const { name } of recordType.filters) {
    filterValues(filters[name]).forEach((value) => params.append(name, value))
  }
  return params
}

// A filter's values to send: a list filter's, or a one-value filter's value
// when it has one.
function filterValues(value) {
  if (Array.isArray(value)) {
    return value
  }
  return value ? [value] : []
}

/**
 * Search one record type (`GET /admin/accreditation-applications` or
 * `GET /admin/operator-journey/*`, docs/openapi/admin-api.yaml in
 * epr-register-enrol-backend). Each item is checked against the type's
 * `itemSchema`: one that isn't is a response this service can't read, so
 * the search fails.
 *
 * @param {{ path: string, filters: { name: string }[], itemSchema: import('joi').Schema }} recordType
 * @param {{ q?: string, searchFields: string[], page: number, limit: number } & Record<string, unknown>} criteria
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @param {{ name: string, value: string }} [linkedBy] one of the Operator
 *   journey searches' exact-match filters for the records that link to
 *   another (RA-755: registrationId, applicationId, overseasSiteId,
 *   organisationId, reExOrganisationId, caseManagementWorkItemId), which the
 *   search page doesn't offer
 * @returns {Promise<{ ok: true, page: { pageNumber: number, limit: number, totalItems: number, items: object[] } } | { ok: false }>}
 */
export async function searchRecords(
  recordType,
  { q, searchFields, page, limit, ...filters },
  logger,
  linkedBy
) {
  // searchFields only narrows q, so it goes only with one.
  const params = searchParams(recordType, {
    q,
    searchFields: q ? searchFields : [],
    ...filters
  })
  if (linkedBy) {
    params.append(linkedBy.name, linkedBy.value)
  }
  params.append('pageNumber', String(page))
  params.append('limit', String(limit))

  const result = await signedGet(recordType.path, logger, {
    params,
    schema: pageSchema.keys({
      items: Joi.array().items(recordType.itemSchema).required()
    })
  })
  return result.ok ? { ok: true, page: result.body } : result
}

const countriesSchema = Joi.object({
  items: Joi.array().items(Joi.string()).required()
})
  .unknown(true)
  .required()

/**
 * The countries current overseas reprocessing sites are in, A to Z, for the
 * Operator journey search's Country filter
 * (`GET /admin/operator-journey/overseas-site-countries`).
 *
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, values: string[] } | { ok: false }>}
 */
export async function getOverseasSiteCountries(logger) {
  const result = await signedGet(
    '/admin/operator-journey/overseas-site-countries',
    logger,
    { schema: countriesSchema }
  )
  return result.ok ? { ok: true, values: result.body.items } : result
}

// The backend's code for "no record has that id", as opposed to a route it
// doesn't have (docs/openapi/admin-api.yaml, RecordNotFound).
const RECORD_NOT_FOUND_CODE = 'record_not_found'
const isRecordNotFound = (problem) =>
  problem.error?.code === RECORD_NOT_FOUND_CODE

// An instant as the versions list sends it: ISO-8601 text. A current
// version's validTo is the backend's sentinel, 9999-12-31T23:59:59.999Z.
const instant = Joi.string().isoDate().required()

const versionSchema = Joi.object({
  id: Joi.string().required(),
  version: Joi.number().integer().min(1).required(),
  validFrom: instant,
  validTo: instant,
  isCurrent: Joi.boolean().required(),
  status: Joi.string().required(),
  lastChange: Joi.object({ reason: Joi.string().required() })
    .unknown(true)
    .required()
}).unknown(true)

const versionsSchema = Joi.object({
  entityId: Joi.string().required(),
  totalVersions: Joi.number().integer().min(1).required(),
  items: Joi.array().items(versionSchema).min(1).required()
})
  .unknown(true)
  .required()

/**
 * Every version of one Operator journey record, newest first
 * (`GET /admin/operator-journey/{type}/{entityId}/versions`,
 * docs/openapi/admin-api.yaml in epr-register-enrol-backend). The response
 * must name the record asked for, list exactly `totalVersions` versions with
 * distinct numbers, and mark exactly one as current; anything else is a
 * response this service can't show, not a list to tidy up. Each version's
 * `lastChange.changedBy` is personal data: mask it before showing it (the
 * Record page's Versions tab alone shows it as stored, RA-754 AC08).
 *
 * @param {{ path: string }} recordType a versioned record type
 * @param {string} entityId the record's `id` in a search row
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, totalVersions: number, versions: object[] } | { ok: false, notFound?: true }>}
 */
export async function getOperatorJourneyVersions(recordType, entityId, logger) {
  const logPath = `${recordType.path}/{entityId}/versions`
  const result = await signedGet(
    `${recordType.path}/${encodeURIComponent(entityId)}/versions`,
    logger,
    { logPath, schema: versionsSchema, isNotFound: isRecordNotFound }
  )
  if (!result.ok) {
    return result
  }
  const { body } = result
  const numbers = new Set(body.items.map(({ version }) => version))
  const consistent =
    body.entityId === entityId &&
    body.totalVersions === body.items.length &&
    numbers.size === body.items.length &&
    body.items.filter(({ isCurrent }) => isCurrent).length === 1
  if (!consistent) {
    logger.error(
      `epr-register-enrol-backend GET ${logPath} returned versions that do not add up`
    )
    return { ok: false }
  }
  return { ok: true, totalVersions: body.totalVersions, versions: body.items }
}

/**
 * Read one Operator journey document exactly as stored
 * (`GET /admin/operator-journey/{type}/{id}`), by a version's `id` from
 * the versions list, or by the organisation's `id`. The document is relaxed
 * extended JSON and holds personal data: never log it. It must be the
 * document asked for.
 *
 * @param {{ path: string }} recordType
 * @param {string} id
 * @param {import('joi').Schema} schema what the type's document must hold, besides an `_id`
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, document: object } | { ok: false, notFound?: true }>}
 */
export async function getOperatorJourneyDocument(
  recordType,
  id,
  schema,
  logger
) {
  const logPath = `${recordType.path}/{id}`
  const result = await signedGet(
    `${recordType.path}/${encodeURIComponent(id)}`,
    logger,
    {
      logPath,
      schema: schema.keys({
        _id: Joi.object({ $oid: Joi.string().required() })
          .unknown(true)
          .required()
      }),
      isNotFound: isRecordNotFound
    }
  )
  if (!result.ok) {
    return result
  }
  if (result.body._id.$oid !== id) {
    logger.error(
      `epr-register-enrol-backend GET ${logPath} returned another document than the one asked for`
    )
    return { ok: false }
  }
  return { ok: true, document: result.body }
}

/**
 * Read the document of one version from a record's versions list, by its
 * `id`. The list names the document, so the backend saying it has none is a
 * failure, not a missing record; and the document must be the version its
 * list item describes: the record's, with that version number and status.
 *
 * @param {{ value: string, path: string }} recordType a versioned record type
 * @param {string} entityId the record's `id` in a search row
 * @param {{ id: string, version: number, status: string }} item the version's item in the versions list
 * @param {import('joi').Schema} schema what the type's document must hold, besides an `_id`
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @returns {Promise<{ ok: true, document: object } | { ok: false }>}
 */
export async function getOperatorJourneyVersionDocument(
  recordType,
  entityId,
  item,
  schema,
  logger
) {
  const result = await getOperatorJourneyDocument(
    recordType,
    item.id,
    schema,
    logger
  )
  const record = { record: { type: recordType.value, id: entityId } }
  const logPath = `${recordType.path}/{id}`
  if (result.notFound) {
    logger.error(
      record,
      `epr-register-enrol-backend GET ${logPath} found no document for a version it listed`
    )
    return { ok: false }
  }
  if (!result.ok) {
    return result
  }
  const { document } = result
  const isListed =
    document.entityId.$oid === entityId &&
    document.version === item.version &&
    document.status === item.status
  if (!isListed) {
    logger.error(
      record,
      `epr-register-enrol-backend GET ${logPath} returned a document that does not match the version it was listed as`
    )
    return { ok: false }
  }
  return result
}

// RA-931: the model comparison's shapes (docs/openapi/admin-api.yaml in
// epr-register-enrol-backend, `ModelComparison*`). The values the page names
// in words (outcome, difference kind, level, a sibling's value) must be ones
// it knows; a reason or a conflict kind it doesn't know is shown as sent.
const textOrNull = Joi.string().allow(null, '').required()
const instantOrNull = Joi.string().isoDate().allow(null).required()

const versionChangeSchema = Joi.object({
  version: Joi.number().integer().min(1).required(),
  validFrom: Joi.string().isoDate().required(),
  reason: Joi.string().required(),
  change: Joi.string().required()
}).unknown(true)

const modelOnlySchema = Joi.object({
  path: Joi.string().required(),
  reason: Joi.string().required(),
  explained: Joi.boolean().required(),
  // `application`: projected from the application or its accreditation, so it
  // has no registration history and no organisation source.
  level: Joi.string()
    .valid('registration', 'organisation', 'application')
    .required(),
  personal: Joi.boolean().required(),
  modelValue: textOrNull,
  siblings: Joi.array()
    .items(
      Joi.object({
        applicationId: Joi.string().required(),
        value: Joi.string().valid('same', 'differs', 'blank').required()
      }).unknown(true)
    )
    .required(),
  registrationHistory: Joi.object({
    registrationId: Joi.string().required(),
    firstSet: versionChangeSchema.allow(null).required(),
    laterChanges: Joi.array().items(versionChangeSchema).required()
  })
    .unknown(true)
    .allow(null),
  organisationSource: Joi.object({
    system: Joi.string().required(),
    importedAt: instantOrNull,
    updatedAt: Joi.string().isoDate().required()
  })
    .unknown(true)
    .allow(null)
}).unknown(true)

const comparedApplicationSchema = Joi.object({
  applicationId: Joi.string().required(),
  applicationStatus: textOrNull,
  updatedAt: instantOrNull,
  registrationReference: textOrNull,
  accreditationReference: textOrNull,
  outcome: Joi.string()
    .valid(
      'matching',
      'acceptedConflicts',
      'withDifferences',
      'notMigrated',
      'unreadable'
    )
    .required(),
  unreadableKind: textOrNull,
  differences: Joi.array()
    .items(
      Joi.object({
        path: Joi.string().required(),
        kind: Joi.string()
          .valid('modelOnly', 'legacyOnly', 'differs')
          .required(),
        acceptedByConflict: Joi.boolean().required(),
        legacyValue: textOrNull,
        modelValue: textOrNull
      }).unknown(true)
    )
    .required(),
  modelOnly: Joi.array().items(modelOnlySchema).required(),
  conflicts: Joi.array()
    .items(
      Joi.object({
        id: Joi.string().required(),
        kind: Joi.string().required()
      }).unknown(true)
    )
    .required(),
  // Set when the conflicts naming the application could not be read: then
  // `conflicts` is empty because they are unknown, not because there are
  // none. Optional so a backend without it still renders.
  conflictsUnreadableKind: Joi.string().allow(null, '')
}).unknown(true)

const modelComparisonSchema = Joi.object({
  lookupBy: Joi.string()
    .valid(...LOOKUP_NAMES)
    .required(),
  lookupValue: Joi.string().required(),
  // `current`: Legacy still changes with the model. `frozen`: LegacyWrites is
  // off, Legacy no longer changes. `notDualWritten`: DualWrite is off, so the
  // two are expected to drift.
  legacyState: Joi.string()
    .valid('current', 'frozen', 'notDualWritten')
    .required(),
  applicationsLeftOut: Joi.number().integer().min(0).required(),
  groups: Joi.array()
    .items(
      Joi.object({
        // Null when the Legacy document holds none.
        organisationId: Joi.string().allow(null).required(),
        registrationId: Joi.string().allow(null).required(),
        applications: Joi.array().items(comparedApplicationSchema).required()
      }).unknown(true)
    )
    .required()
})
  .unknown(true)
  .required()

export const MODEL_COMPARISONS_PATH =
  '/admin/operator-journey/model-comparisons'

/**
 * RA-931: the Legacy accreditation applications an identifier finds, in
 * their registration groups, each compared with the domain model
 * (`GET /admin/operator-journey/model-comparisons`, docs/openapi/admin-api.yaml
 * in epr-register-enrol-backend). The backend withholds the value of a
 * personal field; the rest are ids, paths, reasons and versions. An
 * environment without the domain model switched on (`404 domain_model_off`)
 * has nothing to compare with: `notFound`, not a failure.
 *
 * @param {{ by: string, value: string }} lookup one of applicationId,
 *   registrationNumber, accreditationNumber or organisationNumber, and its value
 * @param {import('pino').Logger} logger the request's logger, for failures
 * @param {{ timeoutMs?: number }} [options] how long to wait, when not as long as the backend's usual
 * @returns {Promise<{ ok: true, comparison: object } | { ok: false, notFound?: true }>}
 */
export async function getModelComparison(
  { by, value },
  logger,
  { timeoutMs } = {}
) {
  const result = await signedGet(MODEL_COMPARISONS_PATH, logger, {
    params: new URLSearchParams([[by, value]]),
    timeoutMs,
    schema: modelComparisonSchema,
    isNotFound: (problem) => problem.error?.code === 'domain_model_off'
  })
  return result.ok ? { ok: true, comparison: result.body } : result
}
