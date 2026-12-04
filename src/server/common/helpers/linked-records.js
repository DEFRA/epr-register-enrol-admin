import Joi from 'joi'

import {
  getLegacyAccreditationApplication,
  searchRecords
} from './backend-api/backend-api.js'
import { getWorkItem, searchWorkItems } from './backend-api/management-api.js'
import { workItemHref } from './case-management.js'
import { idOf, valuesAt } from './document-lines.js'
import { recordHref } from './legacy-application.js'
import { RECORD_TYPES, recordLink } from './record-types.js'

/**
 * The records one record links to, and that link to it (RA-755): the
 * Linked records panel under a page's core details, and the ids in its
 * document as links. Links are direct, one hop, with no further hops.
 *
 * A lookup finds the records for one id, number or filter, and says
 * `{ ok: true, records }` or, when it couldn't ask, `{ ok: false }` (the
 * failure already logged at error, with the upstream named). A lookup for
 * an id (one the page names: a document's, a work item's) finds at most one
 * record, and finding none means the id names no record: "Not found"
 * (AC05). A lookup back (the records naming this one) finds any number, and
 * none is "None".
 */

const BACKEND = 'epr-register-enrol-backend'
const MANAGEMENT_BE = 'epr-register-enrol-management-be'

// The most records either backend sends in one page: the Operator journey
// searches' `limit` (1 to 100) and management-be's `pageSize` (its
// WorkItemQuery.MaxPageSize).
const PAGE_SIZE = 100

// An id as each store holds it, as the backend's filters take it. Anything
// else, such as an id masked with its section (an Operator journey
// application's `details`), is looked up nowhere and not linked.
const OBJECT_ID = Joi.string().pattern(/^[\da-f]{24}$/)
const GUID = Joi.string().guid({ separator: '-' })
// A ReEx organisation id, as the organisations search's reExOrganisationId
// filter takes it: 1 to 100 characters, not all spaces, no control
// characters.
const REEX_ORGANISATION_ID = Joi.string()
  .max(100)
  .pattern(/\S/)
  .pattern(/^\P{Cc}+$/u)
// A value held: not missing, null or blank. A record may hold none yet (an
// accreditation has no number until one is issued, a work item's registration
// number is optional), and the search shows a blank one as not held
// (RA-753): nothing to look up, so None.
const isHeld = (value) =>
  value !== undefined &&
  value !== null &&
  !(typeof value === 'string' && value.trim() === '')
const isValid = (schema, value) =>
  typeof value === 'string' && !schema.validate(value).error

/**
 * @typedef {{ text: string, href: string, row?: object }} LinkedRecord a
 *   record to link to; `row` is an Operator journey record's search row
 * @typedef {{ ok: true, records: LinkedRecord[] } | { ok: false }} Found
 * @typedef {object} Lookup
 * @property {string} key what it asks, the same for the same question
 * @property {string} [name] the id it looks up, shown "Not found" when it finds nothing
 * @property {(context: { user: object, logger: import('pino').Logger }) => Promise<Found>} find
 */

const found = (records) => ({ ok: true, records })

const APPLICATIONS = 'accreditation-applications'

const typeOf = (value) => RECORD_TYPES.find((type) => type.value === value)

// Every item a search has, page by page, never only the first page. The
// search stops, as a failure, at a page that adds no record it hasn't sent
// (an empty page before the total, or a backend ignoring the page asked
// for) or once it has asked for every page the first page's size and total
// make; it never loops for ever inside a request.
async function allPages(fetchPage, totalOf, failure, logger) {
  const items = new Map()
  let lastPage = 1
  for (let page = 1; page <= lastPage; page++) {
    const result = await fetchPage(page)
    if (!result.ok) {
      return result
    }
    const before = items.size
    result.page.items.forEach((item) => items.set(item.id, item))
    const total = totalOf(result.page)
    if (items.size >= total) {
      return { ok: true, items: [...items.values()] }
    }
    if (items.size === before) {
      break
    }
    if (page === 1) {
      lastPage = Math.ceil(total / result.page.items.length)
    }
  }
  logger.error(failure)
  return { ok: false }
}

// Every Operator journey record a search finds, by its row.
const everyRow = (type, criteria, logger, linkedBy) =>
  allPages(
    (page) =>
      searchRecords(
        type,
        { searchFields: [], ...criteria, page, limit: PAGE_SIZE },
        logger,
        linkedBy
      ),
    (page) => page.totalItems,
    `${BACKEND} GET ${type.path} returned fewer records than its total`,
    logger
  )

const asRecords = (type, rows) =>
  found(rows.map((row) => ({ ...recordLink(type, row), row })))

// At most one record: an id or a number names one record or none. More than
// one is a response that does not add up.
function atMostOne(type, rows, logger, asked) {
  if (rows.length > 1) {
    logger.error(
      { record: { type: type.value } },
      `${BACKEND} GET ${type.path} returned more than one record for one ${asked}`
    )
    return { ok: false }
  }
  return asRecords(type, rows)
}

/**
 * One Operator journey record by its id (its `entityId`, or an
 * organisation's `_id`), found with the search the backend already has
 * (`q={id}&searchFields=id`), as the Record page's core details find it.
 *
 * @param {string} typeValue the record type
 * @returns {(id: string) => Lookup | undefined}
 */
export const operatorJourneyRecord = (typeValue) => (id) => {
  if (!isValid(OBJECT_ID, id)) {
    return undefined
  }
  const type = typeOf(typeValue)
  return {
    key: `${typeValue} ${id}`,
    name: id,
    async find({ logger }) {
      const result = await searchRecords(
        type,
        { q: id, searchFields: ['id'], page: 1, limit: 2 },
        logger
      )
      if (!result.ok) {
        return result
      }
      const rows = result.page.items
      if (rows.length > 1 || rows.some((row) => row.id !== id)) {
        logger.error(
          { record: { type: type.value, id } },
          `${BACKEND} GET ${type.path} did not return the one record asked for by id`
        )
        return { ok: false }
      }
      return asRecords(type, rows)
    }
  }
}

/**
 * One Operator journey record by its number (`registrationNumber`,
 * `accreditationNumber`), held exactly: the search matches a number by
 * "contains", ignoring case, so its rows are narrowed here to the one
 * holding it as it is, every page of them.
 *
 * @param {string} typeValue the record type
 * @param {string} field the number's field, in the search and its rows
 * @returns {(number: string) => Lookup | undefined}
 */
export const operatorJourneyRecordByNumber = (typeValue, field) => (number) => {
  const type = typeOf(typeValue)
  return {
    key: `${typeValue} ${field} ${number}`,
    name: number,
    async find({ logger }) {
      const result = await everyRow(
        type,
        { q: number, searchFields: [field] },
        logger
      )
      return result.ok
        ? atMostOne(
            type,
            result.items.filter((row) => row[field] === number),
            logger,
            field
          )
        : result
    }
  }
}

/**
 * Every Operator journey record whose `name` is `value`, with the
 * backend's exact-match filters for links back (RA-755).
 *
 * @param {string} typeValue the record type
 * @param {string} name the filter: registrationId, applicationId,
 *   overseasSiteId, organisationId, reExOrganisationId or
 *   caseManagementWorkItemId
 * @param {import('joi').Schema} schema what the filter takes
 * @returns {(value: string) => Lookup | undefined}
 */
const operatorJourneyRecordsWhere = (typeValue, name, schema) => (value) => {
  if (!isValid(schema, value)) {
    return undefined
  }
  const type = typeOf(typeValue)
  return {
    key: `${typeValue} ${name}=${value}`,
    async find({ logger }) {
      const result = await everyRow(type, {}, logger, { name, value })
      return result.ok ? asRecords(type, result.items) : result
    }
  }
}

/**
 * The Operator journey organisation with a ReEx organisation id: the
 * organisation's `reExOrganisationId`, which a Legacy application and a
 * work item hold as `organisationId` and `payload.operatorOrganisationId`
 * (Tom's decision, RA-755). The backend keys organisations on it, so it
 * names one or none.
 *
 * @param {string} reExOrganisationId
 * @returns {Lookup | undefined}
 */
export function organisationByReExId(reExOrganisationId) {
  const lookup = operatorJourneyRecordsWhere(
    'organisations',
    'reExOrganisationId',
    REEX_ORGANISATION_ID
  )(reExOrganisationId)
  return (
    lookup && {
      ...lookup,
      name: reExOrganisationId,
      async find(context) {
        const result = await lookup.find(context)
        return result.ok
          ? atMostOne(
              typeOf('organisations'),
              result.records.map(({ row }) => row),
              context.logger,
              'reExOrganisationId'
            )
          : result
      }
    }
  )
}

/**
 * A Legacy accreditation application by its `_id`, which an Operator
 * journey application shares (`applicationVersions.entityId`), linked as
 * RA-751 links it: by its application reference, or its `_id` for a draft.
 *
 * @param {string} id
 * @returns {Lookup | undefined}
 */
export function legacyApplication(id) {
  if (!isValid(OBJECT_ID, id)) {
    return undefined
  }
  return {
    key: `legacy ${id}`,
    name: id,
    async find({ logger }) {
      const result = await getLegacyAccreditationApplication(id, logger)
      if (result.notFound) {
        return found([])
      }
      if (!result.ok) {
        return result
      }
      const { applicationReference, _id } = result.application
      const href = recordHref({ applicationReference, applicationId: _id.$oid })
      return found([{ text: applicationReference || _id.$oid, href }])
    }
  }
}

/**
 * A case management work item by its id.
 *
 * @param {string} id a GUID
 * @returns {Lookup | undefined}
 */
export function workItem(id) {
  if (!isValid(GUID, id)) {
    return undefined
  }
  return {
    key: `work-item ${id.toLowerCase()}`,
    name: id,
    async find({ user, logger }) {
      const result = await getWorkItem(id, user, logger)
      if (result.notFound) {
        return found([])
      }
      if (!result.ok) {
        return result
      }
      const { id: own } = result.workItem
      return found([{ text: own, href: workItemHref(own) }])
    }
  }
}

// The longest value management-be's work item filters take.
const WORK_ITEM_FILTER_MAX_LENGTH = 50

// A value as management-be's work item filters take it: not too long, no
// control characters.
const WORK_ITEM_FILTER = Joi.string()
  .max(WORK_ITEM_FILTER_MAX_LENGTH)
  .pattern(/^\P{Cc}+$/u)

/**
 * Every case management work item, of any type, whose payload holds a value
 * exactly, with management-be's `GET /work-items` filters (RA-755, Tom's
 * decisions 3 and 6): `accreditationNumber` (a re-accreditation's
 * `payload.accreditationId`, an overseas site change's
 * `payload.accreditationReference`), `registrationNumber`
 * (`payload.registrationNumber` or `payload.registrationReference`) and
 * `operatorOrganisationId`. With no `archived` filter it leaves none out,
 * and every page of them is read.
 *
 * @param {'accreditationNumber' | 'registrationNumber' | 'operatorOrganisationId'} name
 * @returns {(value: string) => Lookup | undefined}
 */
export const workItemsWhere = (name) => (value) => {
  if (!isValid(WORK_ITEM_FILTER, value)) {
    return undefined
  }
  return {
    key: `work-items ${name}=${value}`,
    async find({ user, logger }) {
      const result = await allPages(
        (page) =>
          searchWorkItems(
            {
              stateId: [],
              typeId: [],
              nation: [],
              material: [],
              page,
              limit: PAGE_SIZE
            },
            user,
            logger,
            { name, value }
          ),
        (page) => page.totalCount,
        `${MANAGEMENT_BE} GET /work-items returned fewer work items than its total`,
        logger
      )
      return result.ok
        ? found(
            result.items.map(({ id }) => ({ text: id, href: workItemHref(id) }))
          )
        : result
    }
  }
}

export const registrationsWhere = (name) =>
  operatorJourneyRecordsWhere('registrations', name, OBJECT_ID)
export const applicationsWhere = (name) =>
  operatorJourneyRecordsWhere(
    APPLICATIONS,
    name,
    name === 'reExOrganisationId' ? REEX_ORGANISATION_ID : OBJECT_ID
  )
export const accreditationsWhere = (name) =>
  operatorJourneyRecordsWhere('accreditations', name, OBJECT_ID)
export const overseasSitesWhere = (name) =>
  operatorJourneyRecordsWhere('overseas-sites', name, OBJECT_ID)

/**
 * The operator application a work item is for: the Operator journey
 * application holding its id as `caseManagementWorkItemId`, for every work
 * item type (the technical note's reliable link, RA-755 AC02).
 *
 * @param {string} id the work item's id
 * @returns {Lookup | undefined}
 */
export const applicationsForWorkItem = operatorJourneyRecordsWhere(
  APPLICATIONS,
  'caseManagementWorkItemId',
  GUID
)

/**
 * Asks each question once per page, however many times the page asks it:
 * a document can name one record in several places, and the panel names
 * it again.
 *
 * @param {{ user: object, logger: import('pino').Logger }} context
 * @returns {(lookup: Lookup) => Promise<Found>}
 */
export function linkResolver(context) {
  const asked = new Map()
  return (lookup) => {
    if (!asked.has(lookup.key)) {
      asked.set(lookup.key, lookup.find(context))
    }
    return asked.get(lookup.key)
  }
}

/**
 * @typedef {object} LinkSpec one kind of record a page links to
 * @property {string} key the panel's name for it
 * @property {string} [path] where the document holds the value it is found
 *   by (a dotted path, an array's items under `[]`); none for the record's
 *   own id
 * @property {(value: string) => Lookup | undefined} [lookup] how it is found
 *   by that value; none for a value it cannot take
 * @property {boolean} [panelOnly] listed in the panel, not linked in the
 *   document: a link back, or a second page for an id the document links
 * @property {boolean} [documentOnly] linked in the document, not listed in
 *   the panel
 * @property {Lookup} [fixed] for a record found another way: its lookup, if any
 * @property {string} [absent] what the panel says instead, when where the
 *   record is named is not known
 */

// A value held that its lookup cannot take, such as an id that is not one:
// a failure to show and log (field and record, never the value), never a
// silent None.
const malformed = (field, recordId) => ({
  key: `malformed ${field}`,
  async find({ logger }) {
    logger.error(
      { record: { id: recordId }, field },
      `Linked records: ${field} holds a value that is not one it can look up`
    )
    return { ok: false }
  }
})

// The lookup for one value: none for a value not held, a failure for one
// held that the lookup cannot take.
function lookupFor(spec, { field, value }, recordId) {
  if (!isHeld(value)) {
    return undefined
  }
  const id = idOf(value)
  return (id !== undefined && spec.lookup(id)) || malformed(field, recordId)
}

// The lookups for one kind of linked record: by the values at its path, or
// by the record's own id.
function lookupsOf(spec, document, id) {
  if (!spec.lookup) {
    return [spec.fixed].filter(Boolean)
  }
  const values = spec.path
    ? valuesAt(document, spec.path).map((value) => ({
        field: spec.path,
        value
      }))
    : [{ field: 'id', value: id }]
  return values.map((held) => lookupFor(spec, held, id)).filter(Boolean)
}

/**
 * @typedef {object} PanelRow
 * @property {string} key
 * @property {{ text: string, href: string }[]} links the records found
 * @property {string[]} notFound the ids it names that no record has (AC05)
 * @property {boolean} unavailable some of it couldn't be looked up
 * @property {string} [absent] what it says instead of None
 */

/**
 * The Linked records panel: each kind of record, in the order given, with
 * the records found, the ids that name none, and whether any couldn't be
 * looked up.
 *
 * @param {LinkSpec[]} specs
 * @param {{ document: object, id: string }} record the record shown
 * @param {(lookup: Lookup) => Promise<Found>} resolve
 * @returns {Promise<PanelRow[]>}
 */
export function linkedRecordsPanel(specs, { document, id }, resolve) {
  return Promise.all(
    specs
      .filter((spec) => !spec.documentOnly)
      .map(async (spec) => {
        if (spec.absent) {
          return {
            key: spec.key,
            links: [],
            notFound: [],
            unavailable: false,
            absent: spec.absent
          }
        }
        const lookups = lookupsOf(spec, document, id)
        const results = await Promise.all(lookups.map(resolve))
        const links = new Map()
        results
          .filter(({ ok }) => ok)
          .flatMap(({ records }) => records)
          .forEach(({ text, href }) => links.set(href, { text, href }))
        return {
          key: spec.key,
          links: [...links.values()],
          notFound: lookups
            .filter(
              // Only an id the page names is "Not found" (AC05); a lookup
              // back that finds nothing is None.
              ({ name }, i) =>
                name !== undefined &&
                results[i].ok &&
                !results[i].records.length
            )
            .map(({ name }) => name),
          unavailable: results.some(({ ok }) => !ok)
        }
      })
  )
}

/**
 * Where the ids a document names link to (AC04), for documentLines and
 * jsonLines: each id found as its record's link, an id no record has marked
 * "Not found" (AC05), and an id that couldn't be looked up left as text.
 *
 * @param {LinkSpec[]} specs
 * @param {{ document: object, id: string }} record the record shown, its
 *   document as shown, masked
 * @param {(lookup: Lookup) => Promise<Found>} resolve
 * @returns {Promise<{ linkFor: import('./document-lines.js').LinkFor, unavailable: boolean }>}
 */
export async function documentLinks(specs, { document, id }, resolve) {
  const marks = new Map()
  let unavailable = false
  const named = specs.filter((spec) => spec.path && !spec.panelOnly)
  await Promise.all(
    named.flatMap((spec) =>
      valuesAt(document, spec.path).map(async (value) => {
        const lookup = lookupFor(spec, { field: spec.path, value }, id)
        if (!lookup) {
          return
        }
        const result = await resolve(lookup)
        if (!result.ok) {
          unavailable = true
          return
        }
        const [record] = result.records
        marks.set(
          `${spec.path} ${idOf(value)}`,
          record ? { href: record.href } : { notFound: true }
        )
      })
    )
  )
  return {
    linkFor: (path, value) => marks.get(`${path} ${idOf(value)}`),
    unavailable
  }
}

/**
 * Whether any of the panel couldn't be looked up, for the page's banner.
 *
 * @param {PanelRow[]} rows
 */
export const panelUnavailable = (rows) => rows.some((row) => row.unavailable)

// What failed, in plain words, for the banner (AGENTS.md, Errors).
export const LINKED_RECORDS_UNAVAILABLE =
  'Some linked records are unavailable right now, so they are not shown.'

const OPERATOR_APPLICATION = 'Operator application'
const LEGACY_APPLICATION = 'Legacy application'
const REGISTRATION = 'Registration'
const ORGANISATION = 'Organisation'
const WORK_ITEM = 'Case management work item'
const ACCREDITATION = 'Accreditation'
const WORK_ITEMS = 'Case management work items'
const OVERSEAS_SITES = 'Overseas reprocessing sites'

const registration = operatorJourneyRecord('registrations')
const application = operatorJourneyRecord(APPLICATIONS)

/**
 * What each Operator journey record type links to (Tom's decisions,
 * RA-755): for an accreditation, AC01's list; for every other type each
 * record one hop away, forward and back. "Operator application" is the
 * Operator journey application's page; its Legacy Record page, which has
 * the same id, is beside it.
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
    // The sites it proposed (Tom's decision 4).
    {
      key: OVERSEAS_SITES,
      lookup: overseasSitesWhere('proposedByApplicationId'),
      panelOnly: true
    }
  ],
  registrations: [
    {
      key: ORGANISATION,
      path: 'organisationId',
      lookup: operatorJourneyRecord('organisations')
    },
    {
      key: 'Operator applications',
      lookup: applicationsWhere('registrationId'),
      panelOnly: true
    },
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
    // The work items naming its number (Tom's decision 6): none without one.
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
    }
  ],
  organisations: [
    {
      key: 'Registrations',
      lookup: registrationsWhere('organisationId'),
      panelOnly: true
    },
    {
      key: 'Operator applications',
      path: 'reExOrganisationId',
      lookup: applicationsWhere('reExOrganisationId'),
      panelOnly: true
    },
    // The work items naming its ReEx organisation id (Tom's decision 6).
    {
      key: WORK_ITEMS,
      path: 'reExOrganisationId',
      lookup: workItemsWhere('operatorOrganisationId'),
      panelOnly: true
    }
  ]
}

/**
 * What a Legacy accreditation application links to (Tom's decision,
 * RA-755): its work item, the Operator journey application with its `_id`,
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
  { key: ORGANISATION, path: 'organisationId', lookup: organisationByReExId }
]

/**
 * What a case management work item links to (AC02): its operator
 * application (the Operator journey one holding its id, and for a
 * re-accreditation the Legacy one RA-751 finds), and the accreditation,
 * registration and organisation its payload names.
 *
 * @param {{ accreditation: string, registration: string } | undefined} references
 *   where its type's payload holds its accreditation and registration
 *   numbers; none for a type the Admin UI doesn't know
 * @param {Lookup | undefined} legacy its Legacy application, when RA-751's
 *   lookup found one
 * @returns {LinkSpec[]}
 */
export const workItemLinks = (references, legacy) => [
  {
    key: OPERATOR_APPLICATION,
    lookup: applicationsForWorkItem,
    panelOnly: true
  },
  { key: LEGACY_APPLICATION, fixed: legacy },
  // In the document only: the id the operator backend sent, which is its
  // Legacy application's `_id`.
  {
    key: LEGACY_APPLICATION,
    path: 'payload.operatorApplicationId',
    lookup: legacyApplication,
    documentOnly: true
  },
  ...(references
    ? [
        {
          key: ACCREDITATION,
          path: `payload.${references.accreditation}`,
          lookup: operatorJourneyRecordByNumber(
            'accreditations',
            'accreditationNumber'
          )
        },
        {
          key: REGISTRATION,
          path: `payload.${references.registration}`,
          lookup: operatorJourneyRecordByNumber(
            'registrations',
            'registrationNumber'
          )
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
