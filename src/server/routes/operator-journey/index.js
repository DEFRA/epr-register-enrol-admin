import Joi from 'joi'

import { auditRecordView } from '#/server/common/helpers/audit.js'
import {
  getOperatorJourneyDocument,
  getOperatorJourneyVersions,
  searchRecords
} from '#/server/common/helpers/backend-api/backend-api.js'
import { documentLines } from '#/server/common/helpers/document-lines.js'
import { maskPersonalData } from '#/server/common/helpers/mask-personal-data.js'
import {
  RECORD_TYPES,
  held,
  operatorJourneyRecordHref,
  statusCell
} from '#/server/common/helpers/record-types.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  RECORD_PAGES,
  recordIdParam,
  recordQuery,
  statusChangedAt,
  ukDateTimeText,
  versionCaption
} from './record.js'

const VIEW_AUDIT = 'view-operator-journey-record'
const UPSTREAM = 'epr-register-enrol-backend'
const types = new Map(
  RECORD_TYPES.filter(({ value }) => value in RECORD_PAGES).map((type) => [
    type.value,
    type
  ])
)

const searchCrumb = (type) => ({
  text: 'Search',
  href: type ? `/search?type=${type.value}` : '/search'
})

// AC04: a record that doesn't exist, or an id, record type or version that
// couldn't be one.
function notFound(h, { type, id, what }) {
  return h
    .view('operator-journey/not-found', {
      pageTitle: `${what} not found`,
      what,
      id,
      breadcrumbs: [searchCrumb(type), { text: 'Not found' }]
    })
    .code(statusCodes.notFound)
    .header('cache-control', 'no-store')
}

// What failed, in plain words, for the banner (AGENTS.md, Errors).
const unavailableText = (type) =>
  `Operator journey ${type.noun.many} are unavailable right now. Try again later.`
const lookupUnavailableText = (key) =>
  `${key} is unavailable right now, so it is not shown. Try again later.`

// A registration number or application reference, which only the registration
// or application holds (AC05): the accreditation has their ids. Asks the
// search the backend already has for the one record with that id.
async function lookup({ key, type: typeValue, field, id }, document, logger) {
  const recordId = id(document)
  if (recordId === undefined) {
    return { key, reference: true }
  }
  const type = types.get(typeValue)
  const result = await searchRecords(
    type,
    { q: recordId, searchFields: ['id'], page: 1, limit: 2 },
    logger
  )
  if (!result.ok) {
    return { key, unavailable: true }
  }
  const [row, ...others] = result.page.items
  if (!row || others.length > 0 || row.id !== recordId) {
    logger.error(
      { record: { type: type.value, id: recordId } },
      `${UPSTREAM} GET ${type.path} did not return the one record asked for by id`
    )
    return { key, unavailable: true }
  }
  // Null in the backend's contract when the record holds none yet.
  return { key, value: held(row[field]) ?? undefined, reference: true }
}

// The core details (AC05) of the record's current version: the type's own,
// the numbers only other records hold, the status and the date it changed,
// and the entity ID.
async function coreDetails({ type, page, current, versions }, logger) {
  const { document } = current
  const others = await Promise.all(
    (page.lookups ?? []).map((spec) => lookup(spec, document, logger))
  )
  const rows = [
    ...page.details(document).map((detail) => ({
      ...detail,
      value: held(detail.value) ?? undefined
    })),
    ...others,
    versions
      ? { key: 'Entity ID', value: document.entityId.$oid, reference: true }
      : { key: 'ID', value: document._id.$oid, reference: true }
  ]
  return {
    rows,
    status: versions && {
      ...statusCell(
        type,
        { id: document.entityId.$oid, status: document.status },
        logger
      ).tag,
      since: ukDateTimeText(statusChangedAt(versions))
    }
  }
}

const versionRow = (type, recordId, { id, ...v }) => ({
  version: v.version,
  isCurrent: v.isCurrent,
  validFrom: ukDateTimeText(v.validFrom),
  // The current version's validTo is the backend's end-of-time sentinel.
  validTo: v.isCurrent ? undefined : ukDateTimeText(v.validTo),
  reason: v.lastChange.reason,
  changedBy: v.lastChange.changedBy,
  href: `${operatorJourneyRecordHref(type, recordId, v.isCurrent ? undefined : v.version)}#document`
})

const params = Joi.object({
  recordType: Joi.string().valid(...types.keys()),
  recordId: recordIdParam
})

async function handler(request, h) {
  const { recordType, recordId } = request.params
  const { version: wanted } = request.query
  const { user } = request.auth.credentials
  const { logger } = request
  const type = types.get(recordType)
  const page = RECORD_PAGES[recordType]
  const audit = (outcome) =>
    auditRecordView(
      VIEW_AUDIT,
      user,
      { recordType, id: recordId, ...(wanted && { version: wanted }) },
      outcome
    )
  const gone = (what) => {
    audit('not-found')
    return notFound(h, { type, id: recordId, what })
  }
  const unavailable = (model = {}) => {
    audit('unavailable')
    return h
      .view('operator-journey/record', {
        pageTitle: recordId,
        heading: recordId,
        typeCaption: type.noun.one,
        breadcrumbs: [searchCrumb(type), { text: recordId }],
        unavailable: [unavailableText(type)],
        ...model
      })
      .header('cache-control', 'no-store')
  }

  // The versions (Versions tab), and which of them is current and which is
  // asked for. An organisation is not versioned (AC10): it has no versions
  // to list or to ask for.
  let list
  let items = [{ id: recordId }]
  if (type.versioned) {
    list = await getOperatorJourneyVersions(type, recordId, logger)
    if (list.notFound) {
      return gone('Record')
    }
    if (!list.ok) {
      return unavailable()
    }
    items = [list.versions.find((v) => v.isCurrent)]
    if (wanted !== undefined) {
      const asked = list.versions.find((v) => v.version === wanted)
      if (!asked) {
        return gone('Version')
      }
      if (asked !== items[0]) {
        items.push(asked)
      }
    }
  } else if (wanted !== undefined) {
    return gone('Version')
  }

  // The current version's document, and the one asked for when it is another.
  const results = await Promise.all(
    items.map((item) =>
      getOperatorJourneyDocument(type, item.id, page.schema, logger)
    )
  )
  if (results.some(({ notFound: missing }) => missing)) {
    if (!type.versioned) {
      return gone('Record')
    }
    // The list names a document the backend says it does not have.
    logger.error(
      { record: { type: type.value, id: recordId } },
      `${UPSTREAM} GET ${type.path}/{id} found no document for a version it listed`
    )
    return unavailable()
  }
  if (!results.every(({ ok }) => ok)) {
    return unavailable()
  }

  // A version's document must be the one its list item describes.
  const documents = results.map(({ document }) => maskPersonalData(document))
  const disagrees = items.some(
    (item, i) =>
      type.versioned &&
      (results[i].document.entityId.$oid !== recordId ||
        results[i].document.version !== item.version ||
        results[i].document.status !== item.status)
  )
  if (disagrees) {
    logger.error(
      { record: { type: type.value, id: recordId } },
      `${UPSTREAM} GET ${type.path}/{id} returned a document that does not match the version it was listed as`
    )
    return unavailable()
  }

  const current = { document: documents[0] }
  const shown = documents.at(-1)
  const versions = list && maskPersonalData(list.versions)
  const details = await coreDetails({ type, page, current, versions }, logger)
  const title = page.title(current.document) ?? details.rows.at(-1).value
  audit('found')

  const shownItem = items.at(-1)
  return h
    .view('operator-journey/record', {
      pageTitle: title,
      heading: title,
      typeCaption: type.noun.one,
      breadcrumbs: [searchCrumb(type), { text: title }],
      unavailable: details.rows
        .filter(({ unavailable: missing }) => missing)
        .map(({ key }) => lookupUnavailableText(key)),
      details,
      lines: documentLines(shown),
      ...(versions && {
        caption: versionCaption(shownItem, list.totalVersions),
        documentTab: shownItem.isCurrent
          ? 'Current version'
          : `Version ${shownItem.version}`,
        versions: versions.map((v) => versionRow(type, recordId, v))
      })
    })
    .header('cache-control', 'no-store')
}

export const operatorJourney = {
  plugin: {
    name: 'operator-journey',
    register(server) {
      server.route({
        method: 'GET',
        path: '/operator-journey/{recordType}/{recordId}',
        options: {
          validate: {
            params,
            query: recordQuery,
            failAction(request, h, error) {
              const { recordType, recordId } = request.params
              // A version that couldn't be one is a missing version of a
              // record that may well exist.
              const source = error.output.payload.validation?.source
              return notFound(h, {
                type: types.get(recordType),
                id: recordId,
                what: source === 'query' ? 'Version' : 'Record'
              }).takeover()
            }
          }
        },
        handler
      })
    }
  }
}
