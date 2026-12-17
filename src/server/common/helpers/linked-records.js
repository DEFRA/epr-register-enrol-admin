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

// The most pages one linked-records search reads in a request. Each page is a
// count and a page query on the backend's store, which is the platform's
// shared MongoDB, so one page view of a record with very many links must not
// read them all (CDP noisy neighbour). 5 pages is 500 records a row, far
// more than a record links to in practice; past that the row says it shows
// the first ones only.
export const MOST_PAGES_PER_SEARCH = 5

// How many lookups a page has in flight at once: a record with many links
// (an organisation's applications, each with its Legacy Record page) asks
// for them a few at a time, not all at once. Each lookup is a query on the
// platform's shared MongoDB, so one page view must not send an unbounded
// burst of them (CDP noisy neighbour). A lookup reads its pages one after
// another, so this is also the most backend calls the page has in flight.
export const LOOKUPS_AT_ONCE = 5

// The most records one list of links looks up one by one in a request: the
// Legacy application of each application a search found, and each id an
// array in the document names (an accreditation's overseas sites, an
// overseas site's interim sites' proposers, a migration conflict's
// applications). Each is a backend call and a query on the platform's shared
// MongoDB, so without this a search's 500 records would be 500 calls from
// one page view (CDP noisy neighbour). 20 is 4 rounds of LOOKUPS_AT_ONCE, so
// a slow backend holds the page for at most 4 of its timeouts a list, and a
// page, which has at most two such lists, sends a few dozen calls at most;
// past it the row says it shows the first ones only.
export const MOST_LOOKUPS_PER_LIST = 20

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
 * @typedef {{ shown: number, total: number }} More a search that stopped
 *   at MOST_PAGES_PER_SEARCH, or a list cut at MOST_LOOKUPS_PER_LIST: how
 *   many records it read, of how many
 * @typedef {{ ok: true, records: LinkedRecord[], more?: More } | { ok: false }} Found
 * @typedef {object} Lookup
 * @property {string} key what it asks, the same for the same question
 * @property {string} [name] the id it looks up, shown "Not found" when it finds nothing
 * @property {(context: { user: object, logger: import('pino').Logger }) => Promise<Found>} find
 */

const found = (records, more) => ({ ok: true, records, ...(more && { more }) })

export const APPLICATIONS = 'applications'

const typeOf = (value) => RECORD_TYPES.find((type) => type.value === value)

// Every item a search has, page by page, never only the first page, up to
// MOST_PAGES_PER_SEARCH pages: a search with more pages than that stops
// there and says so, with how many items it read of its total (`more`). The
// search stops, as a failure, at a page that adds no record it hasn't sent
// (an empty page before the total, or a backend ignoring the page asked
// for) or once it has asked for every page the first page's size and total
// make; it never loops for ever inside a request.
async function allPages(fetchPage, totalOf, { upstream, noun }, logger) {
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
    if (page === MOST_PAGES_PER_SEARCH && page < lastPage) {
      logger.warn(
        `${upstream} has ${total} ${noun} for one linked-records search; read the first ${items.size} only`
      )
      return {
        ok: true,
        items: [...items.values()],
        more: { shown: items.size, total }
      }
    }
  }
  logger.error(`${upstream} returned fewer ${noun} than its total`)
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
    { upstream: `${BACKEND} GET ${type.path}`, noun: 'records' },
    logger
  )

const asRecords = (type, rows, more) =>
  found(
    rows.map((row) => ({ ...recordLink(type, row), row })),
    more
  )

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
 * holding it as it is, every page of them up to MOST_PAGES_PER_SEARCH.
 * Past that, which row holds it exactly is not known, so it is a failure.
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
      // Rows past the ones read could hold the number too: whether it names
      // one record or more is not known, so it is not linked.
      if (result.more) {
        logger.error(
          { record: { type: type.value } },
          `${BACKEND} GET ${type.path} matched more records for one ${field} than one request reads`
        )
        return { ok: false }
      }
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
      return result.ok ? asRecords(type, result.items, result.more) : result
    }
  }
}

/**
 * The Operator journey organisation with a ReEx organisation id: the
 * organisation's `reExOrganisationId`, which a Legacy application and a
 * work item hold as `organisationId` and `payload.operatorOrganisationId`
 * (RA-755: a Legacy application's `organisationId` is the organisation's
 * `reExOrganisationId`). The backend keys organisations on it, so it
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
 * exactly, with management-be's `GET /work-items` filters (RA-755: an
 * accreditation, a registration and an organisation each list the work
 * items naming them): `accreditationNumber` (a re-accreditation's
 * `payload.accreditationId`, an overseas site change's
 * `payload.accreditationReference`), `registrationNumber`
 * (`payload.registrationNumber` or `payload.registrationReference`) and
 * `operatorOrganisationId`. With no `archived` filter it leaves none out,
 * and every page of them is read, up to MOST_PAGES_PER_SEARCH.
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
        { upstream: `${MANAGEMENT_BE} GET /work-items`, noun: 'work items' },
        logger
      )
      return result.ok
        ? found(
            result.items.map(({ id }) => ({
              text: id,
              href: workItemHref(id)
            })),
            result.more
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
 * it again. At most LOOKUPS_AT_ONCE questions are asked at a time; the rest
 * wait their turn.
 *
 * @param {{ user: object, logger: import('pino').Logger }} context
 * @returns {(lookup: Lookup) => Promise<Found>}
 */
export function linkResolver(context) {
  const asked = new Map()
  const waiting = []
  let running = 0
  // A lookup that finishes hands its slot straight to the next one waiting,
  // so `running` never drops while one waits: a lookup asked for before the
  // woken one runs cannot take the slot too.
  const ask = async (lookup) => {
    if (running < LOOKUPS_AT_ONCE) {
      running++
    } else {
      await new Promise((resolve) => waiting.push(resolve))
    }
    try {
      return await lookup.find(context)
    } finally {
      const next = waiting.shift()
      if (next) {
        next()
      } else {
        running--
      }
    }
  }
  return (lookup) => {
    if (!asked.has(lookup.key)) {
      asked.set(lookup.key, ask(lookup))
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
 * @property {LinkSpec} [via] for records found from another kind's records:
 *   that kind, whose records' ids this spec's lookup takes
 * @property {string} [absent] what the panel says instead, when where the
 *   record is named is not known
 * @property {string} [except] a path whose values the panel lists in
 *   another row, so this one leaves them out (a conflict's kept
 *   application, RA-823)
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

// What the searches that stopped at MOST_PAGES_PER_SEARCH read, of their
// totals.
const moreOf = (results) =>
  results.filter((result) => result.ok && result.more).map(({ more }) => more)

// The ids at a spec's `except` path, which another row lists.
const listedElsewhereOf = (spec, document) =>
  new Set(spec.except ? valuesAt(document, spec.except).map(idOf) : [])

// The lookups for one kind of linked record: by the values at its path, by
// the record's own id, or by the ids of the records another kind found (a
// kind that couldn't be looked up leaves this one unavailable too, and one
// whose search stopped at MOST_PAGES_PER_SEARCH leaves this one as short:
// its `more`).
async function everyLookupOf(spec, document, id, resolve) {
  if (spec.via) {
    const base = await lookupsOf(spec.via, document, id, resolve)
    const results = await Promise.all(base.lookups.map(resolve))
    return {
      lookups: results.flatMap((result, i) =>
        result.ok
          ? result.records.map(({ row }) =>
              lookupFor(spec, { field: 'id', value: row.id }, id)
            )
          : [base.lookups[i]]
      ),
      more: [...base.more, ...moreOf(results)]
    }
  }
  if (!spec.lookup) {
    return { lookups: [spec.fixed].filter(Boolean), more: [] }
  }
  const listedElsewhere = listedElsewhereOf(spec, document)
  const values = spec.path
    ? valuesAt(document, spec.path)
        .filter((value) => !listedElsewhere.has(idOf(value)))
        .map((value) => ({ field: spec.path, value }))
    : [{ field: 'id', value: id }]
  return {
    lookups: values.map((held) => lookupFor(spec, held, id)).filter(Boolean),
    more: []
  }
}

// The first MOST_LOOKUPS_PER_LIST of them, never more. A list cut short
// says so as a search that stopped does, with what it was cut from: its
// lookups, and the records of the searches it came from that were never
// read (`more`, one for the whole list, which it replaces).
async function lookupsOf(spec, document, id, resolve) {
  const every = await everyLookupOf(spec, document, id, resolve)
  if (every.lookups.length <= MOST_LOOKUPS_PER_LIST) {
    return every
  }
  const unread = every.more.reduce(
    (sum, { shown, total }) => sum + total - shown,
    0
  )
  return {
    lookups: every.lookups.slice(0, MOST_LOOKUPS_PER_LIST),
    more: [
      {
        shown: MOST_LOOKUPS_PER_LIST,
        total: every.lookups.length + unread
      }
    ],
    cut: true
  }
}

const count = (n) => n.toLocaleString('en-GB')

// What a row says when it shows only the first records of a search that
// stopped at MOST_PAGES_PER_SEARCH, or of a list cut at
// MOST_LOOKUPS_PER_LIST: never a short list as if it were whole.
const moreText = ({ shown, total }) =>
  `${count(total)} records, showing the first ${count(shown)}`

/**
 * @typedef {object} PanelRow
 * @property {string} key
 * @property {{ text: string, href: string }[]} links the records found
 * @property {string[]} notFound the ids it names that no record has (AC05)
 * @property {boolean} unavailable some of it couldn't be looked up
 * @property {string[]} more what it says when it shows only the first
 *   records a search found or a list held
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
 * @param {import('pino').Logger} logger
 * @returns {Promise<PanelRow[]>}
 */
export function linkedRecordsPanel(specs, { document, id }, resolve, logger) {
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
            more: [],
            absent: spec.absent
          }
        }
        const { lookups, more, cut } = await lookupsOf(
          spec,
          document,
          id,
          resolve
        )
        if (cut) {
          logger.warn(
            { record: { id } },
            `Linked records: ${spec.key} has ${more[0].total} records to look up for one record; looked up the first ${MOST_LOOKUPS_PER_LIST} only`
          )
        }
        const results = await Promise.all(lookups.map(resolve))
        const links = new Map()
        results
          .filter(({ ok }) => ok)
          .flatMap(({ records }) => records)
          .forEach(({ text, href }) => links.set(href, { text, href }))
        return {
          key: spec.key,
          links: [...links.values()],
          notFound: [
            ...new Set(
              lookups
                .filter(
                  // Only an id the page names is "Not found" (AC05); a lookup
                  // back that finds nothing is None.
                  ({ name }, i) =>
                    name !== undefined &&
                    results[i].ok &&
                    !results[i].records.length
                )
                .map(({ name }) => name)
            )
          ],
          unavailable: results.some(({ ok }) => !ok),
          more: [...more, ...moreOf(results)].map(moreText)
        }
      })
  )
}

// The values at a spec's path the document looks up: the first
// MOST_LOOKUPS_PER_LIST held, as the panel takes them, and every one another
// row lists.
function firstValuesAt(spec, document) {
  const listedElsewhere = listedElsewhereOf(spec, document)
  const held = valuesAt(document, spec.path).filter(isHeld)
  const elsewhere = (value) => listedElsewhere.has(idOf(value))
  return [
    ...held
      .filter((value) => !elsewhere(value))
      .slice(0, MOST_LOOKUPS_PER_LIST),
    ...held.filter(elsewhere)
  ]
}

/**
 * Where the ids a document names link to (AC04), for documentLines and
 * jsonLines: each id found as its record's link, an id no record has marked
 * "Not found" (AC05), and an id that couldn't be looked up left as text.
 * An array's ids past the first MOST_LOOKUPS_PER_LIST it holds are left as
 * text, not looked up: the panel looks up the same first ones, and says it
 * shows the first ones only. As in the panel, an id another row lists (a
 * conflict's kept application) is not one of them: it is linked wherever
 * it is, as that row looks it up anyway.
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
      firstValuesAt(spec, document).map(async (value) => {
        const result = await resolve(
          lookupFor(spec, { field: spec.path, value }, id)
        )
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
