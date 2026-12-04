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
// A number held: text that is not blank. A work item's registration number is
// optional (ReAccreditationPayload.RegistrationNumber is nullable), and an
// accreditation has none until one is issued.
const isHeld = (value) => typeof value === 'string' && value.trim() !== ''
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

// Every item a search has, page by page, never only the first page. A page
// that comes back empty before the total is reached is a response that does
// not add up, not the end of the list.
async function allPages(fetchPage, totalOf, failure, logger) {
  const items = []
  for (let page = 1; ; page++) {
    const result = await fetchPage(page)
    if (!result.ok) {
      return result
    }
    items.push(...result.page.items)
    if (items.length >= totalOf(result.page)) {
      return { ok: true, items }
    }
    if (result.page.items.length === 0) {
      logger.error(failure)
      return { ok: false }
    }
  }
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
  if (!isHeld(number)) {
    return undefined
  }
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

// The longest accreditation number management-be's accreditationNumber
// filter takes.
const ACCREDITATION_NUMBER_MAX_LENGTH = 50

// An accreditation number as that filter takes it: not too long, no control
// characters.
const ACCREDITATION_NUMBER = Joi.string()
  .max(ACCREDITATION_NUMBER_MAX_LENGTH)
  .pattern(/^\P{Cc}+$/u)

/**
 * Every case management work item for an accreditation's number, whatever
 * its type (Tom's decisions, RA-755 AC01): a re-accreditation holds it as
 * `payload.accreditationId`, an overseas site change as
 * `payload.accreditationReference`. management-be's `GET /work-items`
 * filter `accreditationNumber` matches either exactly; with no `archived`
 * filter it leaves none out, and every page of them is read.
 *
 * @param {string} accreditationNumber
 * @returns {Lookup | undefined}
 */
export function workItemsForAccreditation(accreditationNumber) {
  // None yet, or a blank one, which the search shows as not held (RA-753).
  if (
    !isHeld(accreditationNumber) ||
    !isValid(ACCREDITATION_NUMBER, accreditationNumber)
  ) {
    return undefined
  }
  return {
    key: `work-items accreditationNumber=${accreditationNumber}`,
    async find({ user, logger }) {
      const result = await allPages(
        (page) =>
          searchWorkItems(
            {
              accreditationNumber,
              stateId: [],
              typeId: [],
              nation: [],
              material: [],
              page,
              limit: PAGE_SIZE
            },
            user,
            logger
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
export const applicationsForWorkItem = (id) =>
  operatorJourneyRecordsWhere(
    APPLICATIONS,
    'caseManagementWorkItemId',
    GUID
  )(id)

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
 * @property {string} [path] where the document names it (a dotted path, an
 *   array's items under `[]`), for a record this one names
 * @property {(id: string) => Lookup | undefined} [lookup] how one id it
 *   names is found
 * @property {(document: object, id: string) => Lookup | undefined} [back]
 *   how the records naming this one are found, from its document and id
 * @property {boolean} [documentOnly] linked in the document, not listed in
 *   the panel
 * @property {string} [absent] what the panel says instead, when where the
 *   record is named is not known
 */

// The lookups for one kind of linked record.
function lookupsOf(spec, document, id) {
  const lookups = spec.path
    ? valuesAt(document, spec.path).map((value) => spec.lookup(idOf(value)))
    : [spec.back(document, id)]
  return lookups.filter(Boolean)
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
 * @param {object} document as shown, masked
 * @param {(lookup: Lookup) => Promise<Found>} resolve
 * @returns {Promise<import('./document-lines.js').LinkFor>}
 */
export async function documentLinks(specs, document, resolve) {
  const marks = new Map()
  const named = specs.filter((spec) => spec.path)
  await Promise.all(
    named.flatMap((spec) =>
      valuesAt(document, spec.path).map(async (value) => {
        const id = idOf(value)
        const lookup = spec.lookup(id)
        if (!lookup) {
          return
        }
        const result = await resolve(lookup)
        if (result.ok) {
          const [record] = result.records
          marks.set(
            `${spec.path} ${id}`,
            record ? { href: record.href } : { notFound: true }
          )
        }
      })
    )
  )
  return (path, value) => marks.get(`${path} ${idOf(value)}`)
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
      key: 'Case management work items',
      back: (document) =>
        workItemsForAccreditation(document.accreditationNumber)
    },
    { key: OPERATOR_APPLICATION, path: 'applicationId', lookup: application },
    {
      key: LEGACY_APPLICATION,
      back: (document) => legacyApplication(idOf(document.applicationId))
    },
    { key: REGISTRATION, path: 'registrationId', lookup: registration },
    {
      key: 'Overseas reprocessing sites',
      path: 'accreditationOverseasSites[].overseasSiteId',
      lookup: operatorJourneyRecord('overseas-sites')
    }
  ],
  [APPLICATIONS]: [
    {
      key: WORK_ITEM,
      path: 'caseManagementWorkItemId',
      lookup: workItem
    },
    {
      key: LEGACY_APPLICATION,
      back: (_document, id) => legacyApplication(id)
    },
    {
      key: 'Accreditations',
      back: (_document, id) => accreditationsWhere('applicationId')(id)
    },
    { key: REGISTRATION, path: 'registrationId', lookup: registration },
    {
      key: ORGANISATION,
      path: 'reExOrganisationId',
      lookup: organisationByReExId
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
      back: (_document, id) => applicationsWhere('registrationId')(id)
    },
    {
      key: 'Accreditations',
      back: (_document, id) => accreditationsWhere('registrationId')(id)
    },
    {
      key: 'Overseas reprocessing sites',
      back: (_document, id) => overseasSitesWhere('registrationId')(id)
    }
  ],
  'overseas-sites': [
    { key: REGISTRATION, path: 'registrationId', lookup: registration },
    {
      key: 'Accreditations',
      back: (_document, id) => accreditationsWhere('overseasSiteId')(id)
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
      back: (_document, id) => registrationsWhere('organisationId')(id)
    },
    {
      key: 'Operator applications',
      back: (document) =>
        applicationsWhere('reExOrganisationId')(document.reExOrganisationId)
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
  {
    key: OPERATOR_APPLICATION,
    back: (_document, id) => application(id)
  },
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
    back: (_workItem, id) => applicationsForWorkItem(id)
  },
  { key: LEGACY_APPLICATION, back: () => legacy },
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
