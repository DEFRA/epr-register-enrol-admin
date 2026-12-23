import { auditRecordView, auditReveal } from '#/server/common/helpers/audit.js'
import { getLegacyStatusesForWorkItems } from '#/server/common/helpers/backend-api/backend-api.js'
import {
  getReAccreditationPriorYear,
  getReAccreditationStates,
  getWorkItem
} from '#/server/common/helpers/backend-api/management-api.js'
import { jsonLines } from '#/server/common/helpers/document-lines.js'
import { recordHref } from '#/server/common/helpers/legacy-application.js'
import {
  LINKED_RECORDS_UNAVAILABLE,
  documentLinks,
  legacyApplication,
  linkResolver,
  linkedRecordsPanel,
  panelUnavailable
} from '#/server/common/helpers/linked-records.js'
import { workItemLinks } from '#/server/common/helpers/linked-record-pages.js'
import { maskPersonalData } from '#/server/common/helpers/mask-personal-data.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { APPLICATION_SUMMARY_TAB_KEY } from './regulator-view/case-header.js'
import { regulatorView } from './regulator-view/regulator-view.js'
import { withoutRepeatedAddressParts } from './regulator-view/repeated-address-parts.js'
import { getWorkItemType } from './regulator-view/work-item-types.js'
import {
  RE_ACCREDITATION,
  STATES_UNAVAILABLE,
  WORK_ITEMS_PATH,
  workItemHref
} from '#/server/common/helpers/case-management.js'
import { coreDetails, hideNotes, workItemParams } from './work-item.js'

const VIEW_AUDIT = 'view-case-management-work-item'
const NOTES_AUDIT = 'show-case-management-work-item-notes'
const UPSTREAM = 'epr-register-enrol-management-be'
const searchCrumb = { text: 'Search', href: WORK_ITEMS_PATH }

// What failed, in plain words, for the banner (AGENTS.md, Errors).
const UNAVAILABLE = {
  workItem: 'Case management work item data is unavailable right now.',
  states: STATES_UNAVAILABLE,
  priorYear:
    "The previous year's accreditation is unavailable right now, so the Regulator view leaves it out.",
  legacy:
    'Legacy accreditation applications are unavailable right now, so the operator application is not linked to its Record page.',
  linked: LINKED_RECORDS_UNAVAILABLE
}

// The page's breadcrumbs: the collection, then the work item by the start of
// its ID, as the design names it.
const pageCrumbs = (id) => [
  searchCrumb,
  { text: 'workItems' },
  { text: `${id.slice(0, 8)}…` }
]

// Every response this page gives holds or names a work item, so none is kept.
const noStore = (response) => response.header('cache-control', 'no-store')

const notFoundPage = (h, view, model) =>
  noStore(h.view(view, model).code(statusCodes.notFound))

// AC04: a work item that does not exist, or an ID that couldn't be one.
const notFound = (h, id) =>
  notFoundPage(h, 'work-items/not-found', {
    pageTitle: 'Work item not found',
    id,
    breadcrumbs: [searchCrumb, { text: 'Not found' }]
  })

// A work item that exists, asked for with a Regulator view tab its type
// doesn't have: management-fe has no page there either.
const tabNotFound = (h, id) =>
  notFoundPage(h, 'work-items/tab-not-found', {
    pageTitle: 'Tab not found',
    id,
    href: workItemHref(id),
    breadcrumbs: [searchCrumb, { text: id, href: workItemHref(id) }]
  })

// The previous year, for a re-accreditation's Application summary only, as
// management-fe reads it for its summary page and no other tab.
async function priorYearFor(workItem, tab, user, logger) {
  if (
    workItem.typeId !== RE_ACCREDITATION ||
    tab !== APPLICATION_SUMMARY_TAB_KEY
  ) {
    return { ok: true }
  }
  const result = await getReAccreditationPriorYear(workItem.id, user, logger)
  if (result.notFound) {
    return { ok: true }
  }
  return result
}

// The Legacy Record page of a re-accreditation's operator application, as
// the search results link it (RA-751): none for another type, or when Legacy
// has no application for it.
async function legacyApplicationFor(workItem, logger) {
  if (workItem.typeId !== RE_ACCREDITATION) {
    return { ok: true }
  }
  const result = await getLegacyStatusesForWorkItems([workItem.id], logger)
  if (!result.ok) {
    return result
  }
  const found = result.statuses.get(workItem.id)
  return found.found
    ? {
        ok: true,
        href: recordHref({ applicationId: found.applicationId }),
        applicationId: found.applicationId
      }
    : { ok: true }
}

// A lookup that couldn't be asked: its failure is already logged and shown.
const unavailableLookup = {
  key: 'unavailable',
  find: async () => ({ ok: false })
}

// The Linked records panel (AC02) and where the ids in the document link to
// (AC04): the work item's own ID to this page, the rest to the records they
// name. A re-accreditation's Legacy application is the one RA-751's lookup
// found; a type whose payload names its application lists that one.
async function linksOf(workItem, legacy, context) {
  const legacyLookup = legacy.ok
    ? legacy.applicationId && legacyApplication(legacy.applicationId)
    : unavailableLookup
  const specs = workItemLinks(
    getWorkItemType(workItem.typeId)?.references,
    legacyLookup
  )
  const resolve = linkResolver(context)
  const record = { document: workItem, id: workItem.id }
  const [linked, documentLinked] = await Promise.all([
    linkedRecordsPanel(specs, record, resolve),
    documentLinks(specs, record, resolve)
  ])
  const ownLink = { href: workItemHref(workItem.id) }
  return {
    linked,
    unavailable: panelUnavailable(linked) || documentLinked.unavailable,
    linkFor: (path, value) =>
      path === 'id' ? ownLink : documentLinked.linkFor(path, value)
  }
}

// The link that shows or hides the notes, keeping the tab asked for.
function notesHref(id, tab, show) {
  const query = new URLSearchParams({
    ...(tab && { tab }),
    ...(show && { notes: 'show' })
  }).toString()
  const search = query ? `?${query}` : ''
  return `${workItemHref(id)}${search}#document`
}

// The Regulator view runs management-fe's view code over whatever the work
// item holds. If that fails, the core details and the Document tab are still
// shown, the Regulator view tab says it can't be shown, and it is logged.
function regulatorViewOrFailure(args, logger) {
  try {
    return regulatorView(args, logger)
  } catch (error) {
    logger.error(
      { workItem: { id: args.workItem.id }, error: { type: error.name } },
      `${UPSTREAM} work item could not be shown in the Regulator view (${error.name}: ${error.message})`
    )
    return { failed: true }
  }
}

// The work item page, with a banner for each part that is unavailable.
const workItemPage = (h, id, model, unavailable) =>
  noStore(
    h.view('work-items/work-item', {
      pageTitle: id,
      heading: id,
      breadcrumbs: pageCrumbs(id),
      unavailable: unavailable.map((name) => UNAVAILABLE[name]),
      ...model
    })
  )

const stateNamesOf = (states) =>
  new Map(states.ok ? states.states.map((s) => [s.id, s.displayName]) : [])

// The Regulator view of a type the Admin UI knows; a type it doesn't know has
// only a notice (coreDetails logs the type at error), as does a type it knows
// that has no Regulator view yet (work-item-types.js). `visible` is the work
// item as stored, less any hidden notes, unmasked: the site address parts that
// only repeat another part are found on the stored values, as masked ones can
// collide, and dropped before masking.
function regulatorFor(type, { visible, stateNames, priorYear, tab }, logger) {
  if (!type?.buildApplicationSummary) {
    return { typeUnsupported: true }
  }
  return regulatorViewOrFailure(
    {
      workItem: maskPersonalData(withoutRepeatedAddressParts(visible)),
      stateNames,
      priorYear: priorYear.priorYear && maskPersonalData(priorYear.priorYear),
      tab
    },
    logger
  )
}

const failures = ({ states, priorYear, legacy, links }) =>
  [
    !states.ok && 'states',
    !priorYear.ok && 'priorYear',
    !legacy.ok && 'legacy',
    links.unavailable && 'linked'
  ].filter(Boolean)

// The page of a work item management-be has, asked for by its own ID.
async function shownWorkItem(request, h, { stored, states, audit }) {
  const { id } = stored
  const { user } = request.auth.credentials
  const { logger } = request

  // Notes are hidden whole until the user asks to see them, and that is
  // audited. Masked here, before anything reaches the view (AGENTS.md,
  // AC10), the notes too when shown.
  const showNotes = request.query.notes === 'show'
  const visible = showNotes ? stored : hideNotes(stored)
  const workItem = maskPersonalData(visible)
  // A type the Admin UI doesn't know has no Regulator view, only a notice
  // (coreDetails logs the type at error), so it has no tabs to check.
  const type = getWorkItemType(workItem.typeId)
  const tab = request.query.tab ?? APPLICATION_SUMMARY_TAB_KEY
  if (type && !type.caseTabs.includes(tab)) {
    audit('tab-not-found')
    return tabNotFound(h, id)
  }
  audit('found')
  if (showNotes) {
    auditReveal(NOTES_AUDIT, user, { workItemId: id })
  }

  const stateNames = stateNamesOf(states)
  const [priorYear, legacy] = await Promise.all([
    priorYearFor(workItem, tab, user, logger),
    legacyApplicationFor(workItem, logger)
  ])
  const links = await linksOf(workItem, legacy, { user, logger })

  return workItemPage(
    h,
    id,
    {
      typeId: workItem.typeId,
      details: coreDetails(
        workItem,
        { stateNames, applicationHref: legacy.href },
        logger
      ),
      linked: links.linked,
      lines: jsonLines(workItem, links.linkFor),
      notes: {
        shown: showNotes,
        href: notesHref(id, request.query.tab, !showNotes)
      },
      regulator: regulatorFor(
        type,
        { visible, stateNames, priorYear, tab },
        logger
      )
    },
    failures({ states, priorYear, legacy, links })
  )
}

export const workItemRoute = {
  method: 'GET',
  path: `${WORK_ITEMS_PATH}/{id}`,
  options: {
    validate: {
      params: workItemParams,
      failAction(request, h) {
        return notFound(h, request.params.id).takeover()
      }
    }
  },
  async handler(request, h) {
    const { id } = request.params
    const { user } = request.auth.credentials
    const { logger } = request
    const audit = (outcome) =>
      auditRecordView(VIEW_AUDIT, user, { workItemId: id }, outcome)

    const [result, states] = await Promise.all([
      getWorkItem(id, user, logger),
      getReAccreditationStates(user, logger)
    ])

    if (result.notFound) {
      audit('not-found')
      return notFound(h, id)
    }
    if (!result.ok) {
      audit('unavailable')
      return workItemPage(h, id, {}, ['workItem'])
    }
    // management-be finds a work item by a GUID written another way too
    // (upper case, braced); the page, its links and its audit use the work
    // item's own ID. The view is audited once, on the page redirected to.
    if (result.workItem.id !== id) {
      return noStore(
        h.redirect(`${workItemHref(result.workItem.id)}${request.url.search}`)
      )
    }
    return shownWorkItem(request, h, { stored: result.workItem, states, audit })
  }
}
