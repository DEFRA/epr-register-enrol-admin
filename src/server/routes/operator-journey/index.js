import Joi from 'joi'

import { auditRecordView } from '#/server/common/helpers/audit.js'
import {
  getOperatorJourneyDocument,
  getOperatorJourneyVersionDocument,
  getOperatorJourneyVersions
} from '#/server/common/helpers/backend-api/backend-api.js'
import { documentLines } from '#/server/common/helpers/document-lines.js'
import {
  LINKED_RECORDS_UNAVAILABLE,
  documentLinks,
  linkResolver,
  linkedRecordsPanel,
  operatorJourneyRecord,
  panelUnavailable
} from '#/server/common/helpers/linked-records.js'
import { OPERATOR_JOURNEY_LINKS } from '#/server/common/helpers/linked-record-pages.js'
import { legacyVsModelTab } from '#/server/common/helpers/legacy-vs-model-tab.js'
import { maskPersonalData } from '#/server/common/helpers/mask-personal-data.js'
import {
  FORMER_APPLICATIONS_TYPE,
  RECORD_TYPES,
  held,
  operatorJourneyRecordHref,
  statusCell
} from '#/server/common/helpers/record-types.js'
import { ukDateTimeText } from '#/server/common/helpers/uk-date-time.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  RECORD_PAGES,
  recordIdParam,
  recordQuery,
  referenceOf,
  statusChangedAt,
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

// Every answer the page gives holds the record's data, or says whether it
// exists: never cached.
const noStore = (response) => response.header('cache-control', 'no-store')

// AC04: a record that doesn't exist, or an id, record type or version that
// couldn't be one, on the not-found page the Legacy record page has (RA-750).
function notFound(h, { type, id, what }) {
  return noStore(
    h
      .view('error/record-not-found', {
        pageTitle: `${what} not found`,
        heading: `${what} not found`,
        ...(what === 'Version'
          ? { message: 'This record has no such version.' }
          : { message: 'No Operator journey record has the ID', id }),
        check: 'the link',
        searchFor: 'the record',
        breadcrumbs: [searchCrumb(type), { text: 'Not found' }]
      })
      .code(statusCodes.notFound)
  )
}

// What failed, in plain words, for the banner (AGENTS.md, Errors).
const unavailableText = (type) =>
  `Operator journey ${type.noun.many} are unavailable right now. Try again later.`
const lookupUnavailableText = (key) =>
  `${key} is unavailable right now, so it is not shown. Try again later.`

function unavailablePage(h, { type, recordId }) {
  return noStore(
    h.view('operator-journey/record', {
      pageTitle: recordId,
      heading: recordId,
      typeCaption: type.noun.one,
      breadcrumbs: [searchCrumb(type), { text: recordId }],
      unavailable: [unavailableText(type)]
    })
  )
}

// A registration number or application reference, which only the registration
// or application holds (AC05): the accreditation has their ids. Asks the
// search the backend already has for the one record with that id, as the
// Linked records panel does (RA-755), so the page asks once for both.
async function lookup(
  { key, type: typeValue, field, id },
  document,
  resolve,
  logger
) {
  const recordId = id(document)
  if (recordId === undefined) {
    return { key, reference: true }
  }
  // An id that cannot be one is a failure the Linked records panel logs, with
  // its field, as it looks up the same id.
  const asked = operatorJourneyRecord(typeValue)(recordId)
  const result = asked ? await resolve(asked) : { ok: false }
  if (!result.ok) {
    return { key, unavailable: true }
  }
  const [record] = result.records
  if (!record) {
    const type = types.get(typeValue)
    logger.error(
      { record: { type: type.value, id: recordId } },
      `${UPSTREAM} GET ${type.path} did not return the one record asked for by id`
    )
    return { key, unavailable: true }
  }
  // Null in the backend's contract when the record holds none yet.
  return { key, value: held(record.row[field]), reference: true }
}

// The record's identity: for a versioned type its status, the date that
// changed, and its entity ID; for any other its own ID. The ID is the one the
// page was asked for, which the backend's answers were checked against.
const identityDetails = ({ type, recordId, document, versions }, logger) =>
  versions
    ? [
        {
          key: 'Status',
          tag: statusCell(
            type,
            { id: recordId, status: document.status },
            logger
          ).tag,
          since: ukDateTimeText(statusChangedAt(versions))
        },
        { key: 'Entity ID', value: recordId, reference: true }
      ]
    : [{ key: 'ID', value: recordId, reference: true }]

// The core details (AC05) of the record's current version, in AC05's order:
// its own reference, its status and the date it changed, its entity ID, then
// its other details and the numbers only other records hold.
async function coreDetails(record, resolve, logger) {
  const { type, page, document } = record
  const others = await Promise.all(
    page.lookups.map((spec) => lookup(spec, document, resolve, logger))
  )
  return [
    {
      key: type.reference.heading,
      // As getOperatorJourneyDocument logs the read it came from.
      value: referenceOf(page, document, logger, `${type.path}/{id}`),
      reference: !page.referenceText
    },
    ...identityDetails(record, logger),
    ...page
      .details(document, { type, id: record.recordId, logger })
      .map((detail) => ({ ...detail, value: held(detail.value) })),
    ...others
  ]
}

// A row of the Versions tab, from the masked version and, by name, the one
// field the tab shows as stored: who made the change.
const versionRow = (type, recordId, v, changedBy) => ({
  version: v.version,
  isCurrent: v.isCurrent,
  validFrom: ukDateTimeText(v.validFrom),
  // The current version's validTo is the backend's end-of-time sentinel.
  validTo: v.isCurrent ? undefined : ukDateTimeText(v.validTo),
  reason: v.lastChange.reason,
  changedBy,
  href: `${operatorJourneyRecordHref(type, recordId, v.isCurrent ? undefined : v.version)}#document`
})

// An organisation is not versioned (AC10): its one document, by its id. It
// has no versions to ask for.
async function readUnversioned({ type, page, recordId, wanted }, logger) {
  if (wanted !== undefined) {
    return { notFound: 'Version' }
  }
  const result = await getOperatorJourneyDocument(
    type,
    recordId,
    page.schema,
    logger
  )
  if (result.notFound) {
    return { notFound: 'Record' }
  }
  return result.ok ? { documents: [result.document] } : { unavailable: true }
}

// A versioned record: every version (the Versions tab), and the documents of
// the current version and of the one asked for when it is another.
async function readVersioned({ type, page, recordId, wanted }, logger) {
  const versionList = await getOperatorJourneyVersions(type, recordId, logger)
  if (versionList.notFound) {
    return { notFound: 'Record' }
  }
  if (!versionList.ok) {
    return { unavailable: true }
  }
  const current = versionList.versions.find((v) => v.isCurrent)
  const asked =
    wanted === undefined
      ? current
      : versionList.versions.find((v) => v.version === wanted)
  if (!asked) {
    return { notFound: 'Version' }
  }
  const results = await Promise.all(
    [...new Set([current, asked])].map((item) =>
      getOperatorJourneyVersionDocument(
        type,
        recordId,
        item,
        page.schema,
        logger
      )
    )
  )
  if (!results.every(({ ok }) => ok)) {
    return { unavailable: true }
  }
  return {
    documents: results.map(({ document }) => document),
    versionList,
    shownVersion: asked
  }
}

// The page for a record that was read: masked here, before anything reaches
// the view (AGENTS.md), but for the one exception below. The Linked records
// panel (RA-755 AC01) is the current version's links; the document shown
// links the ids it names (AC04).
async function recordPage({ type, page, recordId, record }, context) {
  const { logger } = context
  const documents = record.documents.map((stored) =>
    maskPersonalData(stored, { organisation: page.organisation })
  )
  const [document] = documents
  const shown = documents.at(-1)
  const { versionList, shownVersion } = record
  const versions = versionList && maskPersonalData(versionList.versions)
  const resolve = linkResolver(context)
  const links = OPERATOR_JOURNEY_LINKS[type.value]
  const [details, linked, documentLinked, legacyVsModel] = await Promise.all([
    coreDetails({ type, page, recordId, document, versions }, resolve, logger),
    linkedRecordsPanel(links, { document, id: recordId }, resolve),
    documentLinks(links, { document: shown, id: recordId }, resolve),
    // RA-931: the record's Legacy applications compared with the model, by
    // the current version's identifier; asked only of a record type that
    // has one.
    page.legacyVsModel &&
      legacyVsModelTab(
        page.legacyVsModel.by,
        page.legacyVsModel.value(document, recordId),
        logger
      )
  ])
  // The reference, the first core detail, read once.
  const title = details[0].value ?? recordId
  return {
    pageTitle: title,
    heading: title,
    typeCaption: type.noun.one,
    breadcrumbs: [searchCrumb(type), { text: title }],
    unavailable: [
      ...details
        .filter(({ unavailable }) => unavailable)
        .map(({ key }) => lookupUnavailableText(key)),
      ...(panelUnavailable(linked) || documentLinked.unavailable
        ? [`${LINKED_RECORDS_UNAVAILABLE} Try again later.`]
        : [])
    ],
    details,
    linked,
    lines: documentLines(shown, documentLinked.linkFor),
    legacyVsModel,
    ...(versions && {
      caption: versionCaption(shownVersion, versionList.totalVersions),
      documentTab: shownVersion.isCurrent
        ? 'Current version'
        : `Version ${shownVersion.version}`,
      // AC08 over AC11 for changedBy on the Versions tab: PO decision (Adam
      // Slack, 2026-12-03). Support staff need to see who made each change,
      // so its Changed by column shows the stored lastChange.changedBy (a
      // name, an id or a job label; null is "Not recorded"). Only that field,
      // and only here: every other value comes from the masked list, and
      // changedBy stays masked in every document, on every other page and in
      // the masker itself. maskPersonalData keeps the list's order.
      versions: versions.map((v, i) =>
        versionRow(
          type,
          recordId,
          v,
          versionList.versions[i].lastChange.changedBy
        )
      )
    })
  }
}

const params = Joi.object({
  recordType: Joi.string().valid(...types.keys()),
  recordId: recordIdParam
})

async function handler(request, h) {
  const { recordType, recordId } = request.params
  const { version: wanted } = request.query
  const { logger } = request
  const type = types.get(recordType)
  const page = RECORD_PAGES[recordType]
  const audit = (outcome) =>
    auditRecordView(
      VIEW_AUDIT,
      request.auth.credentials.user,
      { recordType, id: recordId, ...(wanted && { version: wanted }) },
      outcome
    )

  const read = page.versioned ? readVersioned : readUnversioned
  const record = await read({ type, page, recordId, wanted }, logger)
  if (record.notFound) {
    audit('not-found')
    return notFound(h, { type, id: recordId, what: record.notFound })
  }
  if (record.unavailable) {
    audit('unavailable')
    return unavailablePage(h, { type, recordId })
  }
  const model = await recordPage(
    { type, page, recordId, record },
    { user: request.auth.credentials.user, logger }
  )
  audit('found')
  return noStore(h.view('operator-journey/record', model))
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
              // The record type RA-824 renamed: the same record, at its
              // type's own address, so shared links keep working (RA-753 AC13).
              if (recordType === FORMER_APPLICATIONS_TYPE) {
                return h
                  .redirect(
                    `/operator-journey/applications/${encodeURIComponent(recordId)}${request.url.search}`
                  )
                  .takeover()
              }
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
