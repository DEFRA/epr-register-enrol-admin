import * as cheerio from 'cheerio'
import { HttpResponse, delay } from 'msw'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest'

import { createServer } from '#/server/server.js'
import {
  LOOKUPS_AT_ONCE,
  MOST_LOOKUPS_PER_LIST,
  MOST_PAGES_PER_SEARCH
} from '#/server/common/helpers/linked-records.js'
import { mswServer } from '#/test-helpers/msw-server.js'
import { recordLogs } from '#/test-helpers/record-logs.js'
import { signIn, supportUser, useFakeEntra } from '#/test-helpers/fake-entra.js'
import {
  CASE_SENSITIVE_LINK_FILTERS,
  OPERATOR_JOURNEY_LINK_FILTERS,
  legacyHolding,
  resultsPage,
  storedApplication,
  useFakeOperatorJourney,
  useFakeRecord,
  useLinkedRecords
} from '#/test-helpers/fake-backend.js'
import {
  WORK_ITEM_ID,
  problem,
  useFakeWorkItem,
  useLinkedWorkItems,
  workItem,
  workItemResponse
} from '#/test-helpers/fake-management-be.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

// RA-755: the Linked records panel and the ids in a document as links, on
// the Operator journey Record pages, the Legacy Record page and the work
// item page, as a user sees them.

const BACKEND = 'epr-register-enrol-backend'
const MANAGEMENT_BE = 'epr-register-enrol-management-be'
const API = '/admin/operator-journey'

const ACCREDITATION = '6650f1c2a1b2c3d4e5f60801'
const REGISTRATION = '6650f1c2a1b2c3d4e5f60802'
// The Operator journey application shares its Legacy application's _id.
const APPLICATION = '6716a3c09e4b2d1f8a5c7e30'
const SITE = '6650f1c2a1b2c3d4e5f60b01'
const MISSING_SITE = '6650f1c2a1b2c3d4e5f60b02'
const MISSING_APPLICATION = '6716a3c09e4b2d1f8a5c7e3f'
const INTERIM_HOST_SITE = '6650f1c2a1b2c3d4e5f60b05'
const ORGANISATION = '6650f1c2a1b2c3d4e5f60718'
const REEX_ORGANISATION = 'a7d1c2e3-0000-4000-8000-000000000718'
const ACCREDITATION_NUMBER = 'A27ER5001120018PL'
const REGISTRATION_NUMBER = 'R25ER5001120018PL'
const APPLICATION_REFERENCE = 'AP27EA500500ABPL'
const OTHER_WORK_ITEM = '0b6e2b1a-1111-4c3d-8e9f-000000000002'

// A GUID as Mongo stores it (BSON binary subtype 4), in relaxed extended
// JSON.
const storedGuid = (guid) => ({
  $binary: {
    base64: Buffer.from(guid.replaceAll('-', ''), 'hex').toString('base64'),
    subType: '04'
  }
})

const ojHref = (type, id) => `/operator-journey/${type}/${id}`

// A search row, with what it links to under `links`: what the backend's
// exact-match filters match it by.
const row = (id, fields, links = {}) => ({
  id,
  status: 'Approved',
  organisation: {
    id: ORGANISATION,
    name: 'Harbourside Plastics Ltd',
    number: 500112
  },
  updatedAt: '2026-11-20T09:14:03.123Z',
  ...fields,
  links
})

// The records the fake operator backend holds, by type.
const records = () => ({
  accreditations: [
    row(
      ACCREDITATION,
      { accreditationNumber: ACCREDITATION_NUMBER },
      {
        registrationId: REGISTRATION,
        applicationId: APPLICATION,
        overseasSiteId: [SITE, MISSING_SITE]
      }
    ),
    // Holds the number inside its own, so a search for the number finds it
    // too: not the accreditation with that number.
    row(
      '6650f1c2a1b2c3d4e5f60899',
      { accreditationNumber: `${ACCREDITATION_NUMBER}-2` },
      { registrationId: '6650f1c2a1b2c3d4e5f60899' }
    )
  ],
  applications: [
    row(
      APPLICATION,
      {
        applicationType: 'Accreditation',
        applicationReference: APPLICATION_REFERENCE
      },
      {
        registrationId: REGISTRATION,
        reExOrganisationId: REEX_ORGANISATION,
        caseManagementWorkItemId: WORK_ITEM_ID
      }
    )
  ],
  registrations: [
    row(
      REGISTRATION,
      { registrationNumber: REGISTRATION_NUMBER },
      { organisationId: ORGANISATION }
    )
  ],
  'overseas-sites': [
    row(
      SITE,
      { orsId: 'ORS-001', status: 'Active' },
      { registrationId: REGISTRATION, proposedByApplicationId: APPLICATION }
    ),
    // Proposed by another application, with an interim site this one
    // proposed.
    row(
      INTERIM_HOST_SITE,
      { orsId: 'ORS-005', status: 'Active' },
      { interimSiteProposedByApplicationId: [APPLICATION] }
    )
  ],
  organisations: [
    row(ORGANISATION, {}, { reExOrganisationId: REEX_ORGANISATION })
  ]
})

// Answers an Operator journey search as the backend would: by id, by a
// number ("contains", ignoring case), or by its exact-match filters, a page
// of `pageSize` at a time so the page has to ask for every page.
function operatorJourneyBackend(held = records(), { pageSize = 1 } = {}) {
  return (request) => {
    const url = new URL(request.url)
    const params = url.searchParams
    const type = url.pathname.split('/').at(-1)
    const accepted = OPERATOR_JOURNEY_LINK_FILTERS[type]
    const unknown = [...params.keys()].find(
      (name) =>
        !['q', 'searchFields', 'pageNumber', 'limit', ...accepted].includes(
          name
        )
    )
    if (unknown) {
      return HttpResponse.json({ code: 'unknown_parameter' }, { status: 400 })
    }
    let rows = held[type] ?? []
    const q = params.get('q')
    if (q) {
      const [field] = params.getAll('searchFields')
      rows = rows.filter((r) =>
        String(r[field]).toLowerCase().includes(q.toLowerCase())
      )
    }
    for (const name of accepted.filter((n) => params.has(n))) {
      const asMatched = (v) =>
        CASE_SENSITIVE_LINK_FILTERS.has(name) ? v : v?.toLowerCase()
      const value = asMatched(params.get(name))
      rows = rows.filter((r) =>
        [r.links[name]].flat().some((v) => asMatched(v) === value)
      )
    }
    const pageNumber = Number(params.get('pageNumber'))
    return resultsPage(
      rows.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
      {
        totalItems: rows.length,
        pageNumber,
        limit: Number(params.get('limit'))
      }
    )
  }
}

// What each of management-be's exact work item filters matches, as it
// matches them.
const WORK_ITEM_FILTERS = {
  accreditationNumber: ({ payload }) => [
    payload.accreditationId,
    payload.accreditationReference
  ],
  registrationNumber: ({ payload }) => [
    payload.registrationNumber,
    payload.registrationReference
  ],
  operatorOrganisationId: ({ payload }) => [payload.operatorOrganisationId]
}

// Answers management-be's work item search by its exact filters, one work
// item a page, each as the slim item it sends: payload.applicationReference,
// operatorOrganisationId and organisationName only.
const workItemSearch = (items) => (request) => {
  const params = new URL(request.url).searchParams
  const [name, valuesOf] = Object.entries(WORK_ITEM_FILTERS).find(([n]) =>
    params.has(n)
  )
  const matching = items.filter((item) =>
    valuesOf(item).includes(params.get(name))
  )
  const page = Number(params.get('page'))
  return HttpResponse.json({
    items: matching.slice(page - 1, page).map(({ payload, ...item }) => ({
      ...item,
      payload: {
        applicationReference: payload.applicationReference,
        operatorOrganisationId: payload.operatorOrganisationId,
        organisationName: payload.organisationName
      }
    })),
    totalCount: matching.length,
    page,
    pageSize: Number(params.get('pageSize'))
  })
}

const ADD_ORS_WORK_ITEM = '0b6e2b1a-1111-4c3d-8e9f-000000000004'

const WORK_ITEMS = [
  workItem({ id: WORK_ITEM_ID }, { accreditationId: ACCREDITATION_NUMBER }),
  workItem({ id: OTHER_WORK_ITEM }, { accreditationId: ACCREDITATION_NUMBER }),
  workItem(
    { id: ADD_ORS_WORK_ITEM, typeId: 'add-overseas-site' },
    { accreditationReference: ACCREDITATION_NUMBER }
  ),
  workItem(
    { id: '0b6e2b1a-1111-4c3d-8e9f-000000000003' },
    { accreditationId: `${ACCREDITATION_NUMBER}2` }
  )
]

// One versioned record's versions and documents: the document given is the
// current version, after any earlier ones, oldest first.
function serveVersioned(type, id, document, earlier = []) {
  const documents = [...earlier, document]
  const versionIdOf = (version) =>
    `${id.slice(0, 20)}${String(version).padStart(4, 'f')}`
  const versions = documents.map((stored, i) => {
    const version = i + 1
    const isCurrent = version === documents.length
    return {
      id: versionIdOf(version),
      version,
      validFrom: `2026-11-0${version}T10:00:00.000Z`,
      validTo: isCurrent
        ? '9999-12-31T23:59:59.999Z'
        : `2026-11-0${version + 1}T10:00:00.000Z`,
      isCurrent,
      status: stored.status,
      lastChange: { reason: 'Created', changedBy: null },
      stored
    }
  })
  useFakeOperatorJourney(`${API}/${type}/${id}/versions`, () =>
    HttpResponse.json({
      entityId: id,
      totalVersions: versions.length,
      items: versions.map(({ stored, ...item }) => item).reverse()
    })
  )
  for (const { id: versionId, version, isCurrent, stored } of versions) {
    useFakeOperatorJourney(`${API}/${type}/${versionId}`, () =>
      HttpResponse.json({
        _id: { $oid: versionId },
        entityId: { $oid: id },
        version,
        validFrom: { $date: `2026-11-0${version}T10:00:00Z` },
        validTo: { $date: '9999-12-31T23:59:59.999Z' },
        isCurrent,
        lastChange: { reason: 'Created' },
        ...stored
      })
    )
  }
}

const accreditationDocument = (overrides = {}) => ({
  status: 'Approved',
  registrationId: { $oid: REGISTRATION },
  applicationId: { $oid: APPLICATION },
  accreditationNumber: ACCREDITATION_NUMBER,
  accreditationOverseasSites: [
    { overseasSiteId: { $oid: SITE }, orsId: 'ORS-001' },
    { overseasSiteId: { $oid: MISSING_SITE }, orsId: 'ORS-002' }
  ],
  ...overrides
})

const text = (node) => node.text().replaceAll(/\s+/g, ' ').trim()

// The panel as a user reads it: each kind of record and what it says.
const panel = ($) =>
  $('[data-testid="linked-records-row"]')
    .map((_i, item) => {
      const entries = $(item).find('dd li')
      const shown = entries.length
        ? entries
            .map((_j, entry) => text($(entry)))
            .get()
            .join(' ')
        : text($(item).find('dd'))
      return [[text($(item).find('dt')), shown]]
    })
    .get()

const panelLinks = ($) =>
  $('[data-testid="linked-records"] a')
    .map((_i, link) => [[$(link).text(), $(link).attr('href')]])
    .get()

const documentLinksOf = ($) =>
  $('[data-testid="document"] a')
    .map((_i, link) => [[$(link).text(), $(link).attr('href')]])
    .get()

const documentText = ($) => $('[data-testid="document"]').text()
const bannerText = ($) => text($('[data-testid="unavailable"]'))
const errorLogs = (logs) =>
  logs.filter(({ level }) => level === 'error').map(({ message }) => message)
const warnLogs = (logs) =>
  logs.filter(({ level }) => level === 'warn').map(({ message }) => message)

// What a panel row says when it shows only the first records found.
const panelMore = ($) =>
  $('[data-testid="linked-records-row"]')
    .map((_i, item) => [
      [
        text($(item).find('dt')),
        $(item)
          .find('[data-testid="linked-records-more"]')
          .map((_j, more) => text($(more)))
          .get()
      ]
    ])
    .get()
    .filter(([, more]) => more.length)

// The most outbound requests in flight at once while `act` runs, over every
// upstream: msw's lifecycle events see each request as it starts and ends.
async function mostInFlightDuring(act) {
  let inFlight = 0
  let most = 0
  const start = () => {
    inFlight++
    most = Math.max(most, inFlight)
  }
  const end = () => {
    inFlight--
  }
  mswServer.events.on('request:start', start)
  mswServer.events.on('request:end', end)
  try {
    const result = await act()
    return { ...result, mostInFlight: most }
  } finally {
    mswServer.events.removeListener('request:start', start)
    mswServer.events.removeListener('request:end', end)
  }
}

// `count` ObjectIds, in order.
const objectIds = (count, prefix = '6716a3c09e4b2d1f8a5c7f') =>
  Array.from(
    { length: count },
    (_v, i) => `${prefix}${String(i).padStart(2, '0')}`
  )

describe('Linked records (RA-755)', () => {
  let server
  let logs
  let cookie

  beforeAll(async () => {
    server = await createServer()
    logs = recordLogs(server)
    await server.initialize()
    ;({ cookie } = await signIn(server, useFakeEntra(), supportUser))
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    logs.length = 0
    useLinkedRecords()
    useLinkedWorkItems()
  })

  const get = async (url) => {
    const response = await server.inject({ url, headers: { cookie } })
    return { response, $: cheerio.load(response.payload) }
  }

  describe('on an accreditation’s page (AC01)', () => {
    const PAGE = ojHref('accreditations', ACCREDITATION)

    test('lists its work items of every type (a re-accreditation and an overseas site change alike), operator application, registration and overseas reprocessing sites under the core details', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: legacyHolding(storedApplication())
      })
      useLinkedWorkItems({ workItems: workItemSearch(WORK_ITEMS) })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(
        $(
          '[data-testid="core-details"] + [data-testid="linked-records"] h2'
        ).text()
      ).toBe('Linked records')
      expect(panel($)).toEqual([
        [
          'Case management work items',
          `${WORK_ITEM_ID} ${OTHER_WORK_ITEM} ${ADD_ORS_WORK_ITEM}`
        ],
        ['Operator application', APPLICATION_REFERENCE],
        ['Legacy application', APPLICATION_REFERENCE],
        ['Registration', REGISTRATION_NUMBER],
        ['Overseas reprocessing sites', `ORS-001 ${MISSING_SITE} Not found`]
      ])
      // AC03: each to its page; an Operator journey record's on its current
      // version.
      expect(panelLinks($)).toEqual([
        [WORK_ITEM_ID, `/work-items/${WORK_ITEM_ID}`],
        [OTHER_WORK_ITEM, `/work-items/${OTHER_WORK_ITEM}`],
        [ADD_ORS_WORK_ITEM, `/work-items/${ADD_ORS_WORK_ITEM}`],
        [APPLICATION_REFERENCE, ojHref('applications', APPLICATION)],
        [
          APPLICATION_REFERENCE,
          `/accreditation-applications/${APPLICATION_REFERENCE}`
        ],
        [REGISTRATION_NUMBER, ojHref('registrations', REGISTRATION)],
        ['ORS-001', ojHref('overseas-sites', SITE)]
      ])
      expect(bannerText($)).toBe('')
      expect(errorLogs(logs)).toEqual([])
    })

    test('links the ids in its document to their records, and marks one no record has "Not found", not as a link (AC04, AC05)', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(PAGE)

      expect(documentLinksOf($)).toEqual([
        [`ObjectId("${REGISTRATION}")`, ojHref('registrations', REGISTRATION)],
        [`ObjectId("${APPLICATION}")`, ojHref('applications', APPLICATION)],
        [`ObjectId("${SITE}")`, ojHref('overseas-sites', SITE)]
      ])
      expect(documentText($)).toContain(
        `"overseasSiteId": ObjectId("${MISSING_SITE}") Not found,`
      )
      // Its own id is not a link to another record.
      expect(documentText($)).toContain(
        `"entityId": ObjectId("${ACCREDITATION}"),`
      )
    })

    test('follows a linked record to its page, on its current version (AC03)', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      // Two versions: the link must open the current one, not the first.
      serveVersioned(
        'registrations',
        REGISTRATION,
        {
          status: 'Approved',
          registrationNumber: REGISTRATION_NUMBER,
          material: 'Glass',
          organisationId: { $oid: ORGANISATION }
        },
        [
          {
            status: 'Created',
            registrationNumber: REGISTRATION_NUMBER,
            material: 'Plastic',
            organisationId: { $oid: ORGANISATION }
          }
        ]
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(PAGE)
      const href = $('[data-testid="linked-records"] a')
        .filter((_i, link) => $(link).text() === REGISTRATION_NUMBER)
        .attr('href')
      const followed = await get(href)

      expect(followed.response.statusCode).toBe(200)
      expect(followed.$('h1').text()).toBe(REGISTRATION_NUMBER)
      expect(href).toBe(ojHref('registrations', REGISTRATION))
      expect(followed.$('[data-testid="version-caption"]').text()).toBe(
        'version 2 of 2 (current)'
      )
      // Only the current version holds Glass.
      expect(documentText(followed.$)).toContain('"material": "Glass"')
      expect(documentText(followed.$)).not.toContain('Plastic')
    })

    test('lists no work items for an accreditation with no number yet (a blank one), and asks for none', async () => {
      serveVersioned(
        'accreditations',
        ACCREDITATION,
        accreditationDocument({
          accreditationNumber: '',
          applicationId: undefined,
          accreditationOverseasSites: []
        })
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems()

      const { $ } = await get(PAGE)

      expect(panel($)).toEqual([
        ['Case management work items', 'None'],
        ['Operator application', 'None'],
        ['Legacy application', 'None'],
        ['Registration', REGISTRATION_NUMBER],
        ['Overseas reprocessing sites', 'None']
      ])
      expect(workItemRequests.workItems).toHaveLength(0)
    })

    test('asks management-be for every work item with exactly its number, archived ones included', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems({
        workItems: workItemSearch(WORK_ITEMS)
      })

      await get(PAGE)

      expect(
        workItemRequests.workItems.map((request) => {
          const params = new URL(request.url).searchParams
          return [
            params.getAll('accreditationNumber'),
            params.get('page'),
            params.get('pageSize'),
            params.has('q'),
            params.has('archived'),
            params.has('includeArchived')
          ]
        })
      ).toEqual(
        ['1', '2', '3'].map((page) => [
          [ACCREDITATION_NUMBER],
          page,
          '100',
          false,
          false,
          false
        ])
      )
    })

    test('says the work items are unavailable, asks for none, and logs it, for a number management-be could not take', async () => {
      serveVersioned(
        'accreditations',
        ACCREDITATION,
        accreditationDocument({ accreditationNumber: 'A'.repeat(51) })
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems()

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work items', 'Unavailable'])
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(workItemRequests.workItems).toHaveLength(0)
      expect(logs.filter(({ level }) => level === 'error')).toEqual([
        expect.objectContaining({
          fields: {
            record: { id: ACCREDITATION },
            field: 'accreditationNumber'
          },
          message:
            'Linked records: accreditationNumber holds a value that is not one it can look up'
        })
      ])
    })

    test('stops, says the work items are unavailable and logs it, when management-be sends the same page whatever page is asked for', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems({
        workItems: () =>
          HttpResponse.json({
            items: [WORK_ITEMS[0]],
            totalCount: 250,
            page: 1,
            pageSize: 100
          })
      })

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work items', 'Unavailable'])
      expect(workItemRequests.workItems).toHaveLength(2)
      expect(errorLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items returned fewer work items than its total`
      ])
    })

    test('stops once it has asked for every page, and says so, when management-be keeps reporting more', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems({
        workItems: (request) => {
          const page = Number(new URL(request.url).searchParams.get('page'))
          return HttpResponse.json({
            items: [WORK_ITEMS[page - 1]],
            totalCount: page * 2,
            page,
            pageSize: 100
          })
        }
      })

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work items', 'Unavailable'])
      expect(workItemRequests.workItems).toHaveLength(2)
      expect(errorLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items returned fewer work items than its total`
      ])
    })

    test('says None, not "Not found", when no work item holds its number', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems({
        workItems: workItemSearch([])
      })

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work items', 'None'])
      expect(workItemRequests.workItems).toHaveLength(1)
    })

    test('reads no more than MOST_PAGES_PER_SEARCH pages of work items, and says it shows the first ones only', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const ids = Array.from(
        { length: MOST_PAGES_PER_SEARCH + 1 },
        (_v, i) =>
          `0b6e2b1a-2222-4c3d-8e9f-0000000000${String(i).padStart(2, '0')}`
      )
      const workItemRequests = useLinkedWorkItems({
        workItems: workItemSearch(
          ids.map((id) =>
            workItem({ id }, { accreditationId: ACCREDITATION_NUMBER })
          )
        )
      })

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual([
        'Case management work items',
        ids.slice(0, MOST_PAGES_PER_SEARCH).join(' ')
      ])
      expect(panelMore($)).toEqual([
        ['Case management work items', ['6 records, showing the first 5']]
      ])
      expect(
        workItemRequests.workItems.map((request) =>
          new URL(request.url).searchParams.get('page')
        )
      ).toEqual(['1', '2', '3', '4', '5'])
      expect(bannerText($)).toBe('')
      expect(warnLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items has 6 work items for one linked-records search; read the first 5 only`
      ])
    })

    test('reads all MOST_PAGES_PER_SEARCH pages of work items, and shows them as the whole list, when that is every page', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const ids = Array.from(
        { length: MOST_PAGES_PER_SEARCH },
        (_v, i) =>
          `0b6e2b1a-2222-4c3d-8e9f-0000000000${String(i).padStart(2, '0')}`
      )
      const workItemRequests = useLinkedWorkItems({
        workItems: workItemSearch(
          ids.map((id) =>
            workItem({ id }, { accreditationId: ACCREDITATION_NUMBER })
          )
        )
      })

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work items', ids.join(' ')])
      expect(panelMore($)).toEqual([])
      expect(
        workItemRequests.workItems.map((request) =>
          new URL(request.url).searchParams.get('page')
        )
      ).toEqual(['1', '2', '3', '4', '5'])
      expect(warnLogs(logs)).toEqual([])
      expect(errorLogs(logs)).toEqual([])
    })

    test('says the work items are unavailable and logs it, not that it shows the first ones, when the last page it reads is the last page there is and still falls short of the total', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const ids = Array.from(
        { length: MOST_PAGES_PER_SEARCH },
        (_v, i) =>
          `0b6e2b1a-2222-4c3d-8e9f-0000000000${String(i).padStart(2, '0')}`
      )
      // The first page's total makes MOST_PAGES_PER_SEARCH pages; later
      // pages report one more than there is.
      const workItemRequests = useLinkedWorkItems({
        workItems: (request) => {
          const page = Number(new URL(request.url).searchParams.get('page'))
          return HttpResponse.json({
            items: [workItem({ id: ids[page - 1] }, {})],
            totalCount:
              page === 1 ? MOST_PAGES_PER_SEARCH : MOST_PAGES_PER_SEARCH + 1,
            page,
            pageSize: 100
          })
        }
      })

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work items', 'Unavailable'])
      expect(panelMore($)).toEqual([])
      expect(workItemRequests.workItems).toHaveLength(MOST_PAGES_PER_SEARCH)
      expect(warnLogs(logs)).toEqual([])
      expect(errorLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items returned fewer work items than its total`
      ])
    })

    test('says Case management is unavailable, not "Not found", when the work item search fails, and logs it', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      useLinkedWorkItems({ workItems: () => problem(503) })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(panel($)[0]).toEqual(['Case management work items', 'Unavailable'])
      expect(bannerText($)).toBe(
        'Important Some linked records are unavailable right now, so they are not shown. Try again later.'
      )
      expect(documentText($)).toContain('"version": 1')
      expect(errorLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items returned 503`
      ])
    })

    test('says so when the work item search runs out of pages before its total, and logs it', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      useLinkedWorkItems({
        workItems: (request) => {
          const page = Number(new URL(request.url).searchParams.get('page'))
          return HttpResponse.json({
            items: page === 1 ? [WORK_ITEMS[0]] : [],
            totalCount: 2,
            page,
            pageSize: 100
          })
        }
      })

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work items', 'Unavailable'])
      expect(errorLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items returned fewer work items than its total`
      ])
    })

    test('says the registration is unavailable, in the core details and the panel, and logs it, for a registration id that is not an ObjectId', async () => {
      serveVersioned(
        'accreditations',
        ACCREDITATION,
        accreditationDocument({ registrationId: { $oid: 'not-an-object-id' } })
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(PAGE)

      expect(panel($)[3]).toEqual(['Registration', 'Unavailable'])
      expect(
        $('[data-testid="core-details"] dt')
          .filter((_i, dt) => $(dt).text().trim() === 'Registration number')
          .next('dd')
          .text()
      ).toContain('Unavailable')
      expect(documentText($)).toContain(
        '"registrationId": ObjectId("not-an-object-id"),'
      )
      expect(errorLogs(logs)).toEqual([
        'Linked records: registrationId holds a value that is not one it can look up'
      ])
    })

    test('says the overseas sites are unavailable, not "Not found", and leaves their ids unlinked, when the backend fails', async () => {
      serveVersioned('accreditations', ACCREDITATION, accreditationDocument())
      const backend = operatorJourneyBackend()
      useLinkedRecords({
        operatorJourney: (request) =>
          request.url.includes('/overseas-sites')
            ? HttpResponse.json({ code: 'query_timeout' }, { status: 503 })
            : backend(request)
      })

      const { $ } = await get(PAGE)

      expect(panel($)[4]).toEqual([
        'Overseas reprocessing sites',
        'Unavailable'
      ])
      expect(documentText($)).not.toContain('Not found')
      expect(documentText($)).toContain(
        `"overseasSiteId": ObjectId("${SITE}"),`
      )
      expect(bannerText($)).toContain(
        'Some linked records are unavailable right now'
      )
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET ${API}/overseas-sites returned 503`,
        `${BACKEND} GET ${API}/overseas-sites returned 503`
      ])
    })
  })

  describe('on an Operator journey application’s page', () => {
    const PAGE = ojHref('applications', APPLICATION)

    test('lists its work item, Legacy application, accreditations, registration and organisation, and links its ids', async () => {
      serveVersioned('applications', APPLICATION, {
        applicationType: 'Accreditation',
        status: 'Approved',
        applicationReference: APPLICATION_REFERENCE,
        registrationId: { $oid: REGISTRATION },
        reExOrganisationId: REEX_ORGANISATION,
        caseManagementWorkItemId: storedGuid(WORK_ITEM_ID)
      })
      const backend = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: legacyHolding(
          storedApplication({ applicationReference: undefined })
        )
      })
      useLinkedWorkItems({
        workItem: () => HttpResponse.json(workItemResponse())
      })

      const { $ } = await get(PAGE)

      expect(panel($)).toEqual([
        ['Case management work item', WORK_ITEM_ID],
        ['Legacy application', APPLICATION],
        ['Accreditations', ACCREDITATION_NUMBER],
        ['Registration', REGISTRATION_NUMBER],
        ['Organisation', '500112'],
        ['Overseas reprocessing sites', 'ORS-001'],
        ['Overseas sites with interim sites it proposed', 'ORS-005']
      ])
      // A draft Legacy application is linked by its _id.
      expect(panelLinks($)[1]).toEqual([
        APPLICATION,
        `/accreditation-applications/${APPLICATION}`
      ])
      expect(panelLinks($)[4]).toEqual([
        '500112',
        ojHref('organisations', ORGANISATION)
      ])
      // RA-755: the overseas sites it proposed.
      expect(panelLinks($)[5]).toEqual([
        'ORS-001',
        ojHref('overseas-sites', SITE)
      ])
      expect(documentLinksOf($)).toEqual([
        [`ObjectId("${REGISTRATION}")`, ojHref('registrations', REGISTRATION)],
        [
          `"${REEX_ORGANISATION}"`.slice(1, -1),
          ojHref('organisations', ORGANISATION)
        ],
        [`UUID("${WORK_ITEM_ID}")`, `/work-items/${WORK_ITEM_ID}`]
      ])
      // Each question asked once, however often the page names the record.
      const asked = backend.operatorJourney.map((request) => {
        const url = new URL(request.url)
        return `${url.pathname} ${[...url.searchParams.keys()].join(',')}`
      })
      expect(asked.filter((a) => a.includes('/registrations'))).toEqual([
        `${API}/registrations q,searchFields,pageNumber,limit`
      ])
      expect(
        backend.operatorJourney
          .map((request) => new URL(request.url).searchParams)
          .filter((params) => params.has('applicationId'))
          .map((params) => [params.get('applicationId'), params.get('limit')])
      ).toEqual([[APPLICATION, '100']])
    })

    test('marks a work item management-be does not have, and a Legacy application the backend does not have, "Not found" (AC05)', async () => {
      serveVersioned('applications', APPLICATION, {
        applicationType: 'Accreditation',
        status: 'Submitted',
        applicationReference: APPLICATION_REFERENCE,
        caseManagementWorkItemId: storedGuid(WORK_ITEM_ID)
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(PAGE)

      expect(panel($)).toEqual([
        ['Case management work item', `${WORK_ITEM_ID} Not found`],
        ['Legacy application', `${APPLICATION} Not found`],
        ['Accreditations', ACCREDITATION_NUMBER],
        ['Registration', 'None'],
        ['Organisation', 'None'],
        ['Overseas reprocessing sites', 'ORS-001'],
        ['Overseas sites with interim sites it proposed', 'ORS-005']
      ])
      expect(documentText($)).toContain(
        `"caseManagementWorkItemId": UUID("${WORK_ITEM_ID}") Not found`
      )
    })

    test('says the work item and Legacy application are unavailable, not "Not found", when they cannot be read, and logs it', async () => {
      serveVersioned('applications', APPLICATION, {
        applicationType: 'Accreditation',
        status: 'Submitted',
        caseManagementWorkItemId: storedGuid(WORK_ITEM_ID)
      })
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: () => new HttpResponse(null, { status: 500 })
      })
      useLinkedWorkItems({ workItem: () => problem(500) })

      const { $ } = await get(PAGE)

      expect(panel($).slice(0, 2)).toEqual([
        ['Case management work item', 'Unavailable'],
        ['Legacy application', 'Unavailable']
      ])
      expect(documentText($)).not.toContain('Not found')
      expect(errorLogs(logs)).toEqual(
        expect.arrayContaining([
          `${MANAGEMENT_BE} GET /work-items/{id} returned 500`,
          `${BACKEND} GET /admin/accreditation-applications/{reference} returned 500`
        ])
      )
    })

    test('says None when no overseas site has an interim site it proposed, and Unavailable, with the banner and a log, when they cannot be found', async () => {
      serveVersioned('applications', APPLICATION, {
        applicationType: 'Accreditation',
        status: 'Submitted'
      })
      const held = records()
      held['overseas-sites'] = held['overseas-sites'].filter(
        ({ id }) => id !== INTERIM_HOST_SITE
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend(held) })

      const none = await get(PAGE)

      expect(panel(none.$)[6]).toEqual([
        'Overseas sites with interim sites it proposed',
        'None'
      ])

      const backend = operatorJourneyBackend()
      useLinkedRecords({
        operatorJourney: (request) =>
          request.url.includes('interimSiteProposedByApplicationId')
            ? HttpResponse.json({ code: 'query_timeout' }, { status: 503 })
            : backend(request)
      })

      const failed = await get(PAGE)

      expect(panel(failed.$)[6]).toEqual([
        'Overseas sites with interim sites it proposed',
        'Unavailable'
      ])
      expect(bannerText(failed.$)).toContain(
        'Some linked records are unavailable'
      )
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET ${API}/overseas-sites returned 503`
      ])
    })

    test('says the organisation is unavailable when two organisations have its ReEx id, and logs it', async () => {
      serveVersioned('applications', APPLICATION, {
        applicationType: 'Accreditation',
        status: 'Submitted',
        reExOrganisationId: REEX_ORGANISATION
      })
      const held = records()
      held.organisations.push(
        row(
          '6650f1c2a1b2c3d4e5f60719',
          {},
          { reExOrganisationId: REEX_ORGANISATION }
        )
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend(held) })

      const { $ } = await get(PAGE)

      expect(panel($)[4]).toEqual(['Organisation', 'Unavailable'])
      expect(errorLogs(logs)).toContain(
        `${BACKEND} GET ${API}/organisations returned more than one record for one reExOrganisationId`
      )
    })
  })

  describe('on a registration’s page', () => {
    test('lists its organisation and every application, accreditation and overseas site naming it, every page of them', async () => {
      serveVersioned('registrations', REGISTRATION, {
        status: 'Approved',
        registrationNumber: REGISTRATION_NUMBER,
        material: 'Plastic',
        organisationId: { $oid: ORGANISATION }
      })
      const held = records()
      held['overseas-sites'].push(
        row(
          '6650f1c2a1b2c3d4e5f60b03',
          { orsId: null, status: 'Active' },
          {
            registrationId: REGISTRATION
          }
        )
      )
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held),
        legacy: legacyHolding(storedApplication())
      })
      // A re-accreditation and an overseas site change naming its number
      // (RA-755).
      useLinkedWorkItems({
        workItems: workItemSearch([
          workItem(
            { id: WORK_ITEM_ID },
            { registrationNumber: REGISTRATION_NUMBER }
          ),
          workItem(
            { id: ADD_ORS_WORK_ITEM, typeId: 'add-overseas-site' },
            { registrationReference: REGISTRATION_NUMBER }
          ),
          workItem({ id: OTHER_WORK_ITEM }, { registrationNumber: 'R1' })
        ])
      })

      const { $ } = await get(ojHref('registrations', REGISTRATION))

      expect(panel($)).toEqual([
        ['Organisation', '500112'],
        ['Operator applications', APPLICATION_REFERENCE],
        // Each application's Legacy Record page, beside it (RA-755).
        ['Legacy applications', APPLICATION_REFERENCE],
        ['Accreditations', ACCREDITATION_NUMBER],
        // A site with no ORS ID yet by its id, as the search shows it.
        ['Overseas reprocessing sites', 'ORS-001 6650f1c2a1b2c3d4e5f60b03'],
        ['Case management work items', `${WORK_ITEM_ID} ${ADD_ORS_WORK_ITEM}`]
      ])
      expect(documentLinksOf($)).toEqual([
        [`ObjectId("${ORGANISATION}")`, ojHref('organisations', ORGANISATION)]
      ])
    })

    test('asks for no work items for a registration with no number yet', async () => {
      serveVersioned('registrations', REGISTRATION, {
        status: 'Created',
        registrationNumber: '',
        material: 'Plastic'
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems()

      const { $ } = await get(ojHref('registrations', REGISTRATION))

      expect(panel($)[5]).toEqual(['Case management work items', 'None'])
      expect(workItemRequests.workItems).toHaveLength(0)
    })

    test('says its work items are unavailable, not "None", when management-be cannot be read, and logs it', async () => {
      serveVersioned('registrations', REGISTRATION, {
        status: 'Approved',
        registrationNumber: REGISTRATION_NUMBER,
        material: 'Plastic'
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      useLinkedWorkItems({ workItems: () => problem(503) })

      const { $ } = await get(ojHref('registrations', REGISTRATION))

      expect(panel($)[5]).toEqual(['Case management work items', 'Unavailable'])
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(errorLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items returned 503`
      ])
    })

    test('says None, not "Not found", for each kind of record naming it when none does', async () => {
      serveVersioned('registrations', REGISTRATION, {
        status: 'Approved',
        registrationNumber: REGISTRATION_NUMBER,
        material: 'Plastic',
        organisationId: { $oid: ORGANISATION }
      })
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend({
          ...records(),
          applications: [],
          accreditations: [],
          'overseas-sites': []
        })
      })

      const { $ } = await get(ojHref('registrations', REGISTRATION))

      expect(panel($)).toEqual([
        ['Organisation', '500112'],
        ['Operator applications', 'None'],
        ['Legacy applications', 'None'],
        ['Accreditations', 'None'],
        ['Overseas reprocessing sites', 'None'],
        ['Case management work items', 'None']
      ])
      expect(text($('[data-testid="linked-records"]'))).not.toContain(
        'Not found'
      )
    })

    test('says the applications’ Legacy Record pages are unavailable, not "Not found", when Legacy cannot be read, and logs it', async () => {
      serveVersioned('registrations', REGISTRATION, {
        status: 'Approved',
        material: 'Plastic'
      })
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: () => new HttpResponse(null, { status: 500 })
      })

      const { $ } = await get(ojHref('registrations', REGISTRATION))

      expect(panel($)[2]).toEqual(['Legacy applications', 'Unavailable'])
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET /admin/accreditation-applications/{reference} returned 500`
      ])
    })

    test('says the applications and their Legacy Record pages are unavailable when the applications cannot be found', async () => {
      serveVersioned('registrations', REGISTRATION, {
        status: 'Approved',
        material: 'Plastic'
      })
      const backend = operatorJourneyBackend()
      useLinkedRecords({
        operatorJourney: (request) =>
          request.url.includes('/operator-journey/applications?')
            ? HttpResponse.json({ code: 'query_timeout' }, { status: 503 })
            : backend(request)
      })

      const { $ } = await get(ojHref('registrations', REGISTRATION))

      expect(panel($).slice(1, 3)).toEqual([
        ['Operator applications', 'Unavailable'],
        ['Legacy applications', 'Unavailable']
      ])
      // Asked once, for both rows.
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET ${API}/applications returned 503`
      ])
    })

    test('says so when a search runs out of pages before its total, and logs it', async () => {
      serveVersioned('registrations', REGISTRATION, {
        status: 'Approved',
        material: 'Plastic'
      })
      const backend = operatorJourneyBackend()
      useLinkedRecords({
        operatorJourney: (request) =>
          request.url.includes('/accreditations?')
            ? resultsPage([], { totalItems: 3 })
            : backend(request)
      })

      const { $ } = await get(ojHref('registrations', REGISTRATION))

      expect(panel($)[3]).toEqual(['Accreditations', 'Unavailable'])
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET ${API}/accreditations returned fewer records than its total`
      ])
    })
  })

  describe('on an overseas reprocessing site’s page', () => {
    test('lists its registration, the accreditations listing it, and the application that proposed it', async () => {
      serveVersioned('overseas-sites', SITE, {
        status: 'Active',
        orsId: 'ORS-001',
        registrationId: { $oid: REGISTRATION },
        proposedByApplicationId: { $oid: APPLICATION }
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(ojHref('overseas-sites', SITE))

      expect(panel($)).toEqual([
        ['Registration', REGISTRATION_NUMBER],
        ['Accreditations', ACCREDITATION_NUMBER],
        ['Proposed by application', APPLICATION_REFERENCE],
        // Its Legacy Record page, beside it: none for this one (RA-755).
        ['Legacy application', `${APPLICATION} Not found`],
        ['Interim sites proposed by', 'None'],
        ['Legacy applications', 'None']
      ])
    })

    test('lists and links the applications that proposed its interim sites, marks one no record has "Not found", and leaves an interim site with none alone', async () => {
      const missingApplication = '6716a3c09e4b2d1f8a5c7e99'
      serveVersioned('overseas-sites', SITE, {
        status: 'Active',
        orsId: 'ORS-001',
        registrationId: { $oid: REGISTRATION },
        interimSites: [
          { siteNumber: 'I-1', proposedByApplicationId: { $oid: APPLICATION } },
          {
            siteNumber: 'I-2',
            proposedByApplicationId: { $oid: missingApplication }
          },
          { siteNumber: 'I-3', proposedByApplicationId: null },
          { siteNumber: 'I-4', proposedByApplicationId: { $oid: APPLICATION } }
        ]
      })
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: legacyHolding(storedApplication())
      })

      const { $ } = await get(ojHref('overseas-sites', SITE))

      expect(panel($).slice(4)).toEqual([
        [
          'Interim sites proposed by',
          `${APPLICATION_REFERENCE} ${missingApplication} Not found`
        ],
        // Each found application's Legacy Record page, once (RA-755).
        ['Legacy applications', APPLICATION_REFERENCE]
      ])
      expect(documentLinksOf($)).toEqual([
        [`ObjectId("${REGISTRATION}")`, ojHref('registrations', REGISTRATION)],
        [`ObjectId("${APPLICATION}")`, ojHref('applications', APPLICATION)],
        [`ObjectId("${APPLICATION}")`, ojHref('applications', APPLICATION)]
      ])
      expect(documentText($)).toContain(
        `"proposedByApplicationId": ObjectId("${missingApplication}") Not found\n`
      )
      expect(documentText($)).toContain('"proposedByApplicationId": null\n')
      expect(bannerText($)).toBe('')
    })

    test('says the interim sites’ proposers are unavailable, leaves the id as text and logs it, for one that is not an ObjectId', async () => {
      serveVersioned('overseas-sites', SITE, {
        status: 'Active',
        interimSites: [
          { siteNumber: 'I-1', proposedByApplicationId: { $oid: 'zz' } }
        ]
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(ojHref('overseas-sites', SITE))

      expect(panel($).slice(4)).toEqual([
        ['Interim sites proposed by', 'Unavailable'],
        ['Legacy applications', 'Unavailable']
      ])
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(documentText($)).toContain(
        '"proposedByApplicationId": ObjectId("zz")\n'
      )
      expect(errorLogs(logs)).toEqual([
        'Linked records: interimSites[].proposedByApplicationId holds a value that is not one it can look up'
      ])
    })
  })

  describe('on an overseas reprocessing site’s page, with an id held as null', () => {
    test('neither looks the id up nor links it', async () => {
      serveVersioned('overseas-sites', SITE, {
        status: 'Proposed',
        registrationId: { $oid: REGISTRATION },
        proposedByApplicationId: null
      })
      const backend = useLinkedRecords({
        operatorJourney: operatorJourneyBackend()
      })

      const { $ } = await get(ojHref('overseas-sites', SITE))

      expect(panel($)[2]).toEqual(['Proposed by application', 'None'])
      expect(documentText($)).toContain('"proposedByApplicationId": null\n')
      expect(
        backend.operatorJourney.filter((request) =>
          request.url.includes('/operator-journey/applications')
        )
      ).toHaveLength(0)
    })
  })

  describe('on an organisation’s page', () => {
    test('lists its registrations and the applications naming its ReEx organisation id', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json({
          _id: { $oid: ORGANISATION },
          reExOrganisationId: REEX_ORGANISATION,
          organisationNumber: 500112
        })
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      const workItemRequests = useLinkedWorkItems({
        workItems: workItemSearch([
          workItem(
            { id: WORK_ITEM_ID },
            { operatorOrganisationId: REEX_ORGANISATION }
          ),
          workItem(
            { id: OTHER_WORK_ITEM },
            { operatorOrganisationId: '500112' }
          )
        ])
      })

      const { $ } = await get(ojHref('organisations', ORGANISATION))

      expect(panel($)).toEqual([
        ['Registrations', REGISTRATION_NUMBER],
        ['Operator applications', APPLICATION_REFERENCE],
        ['Legacy applications', `${APPLICATION} Not found`],
        // The work items naming its ReEx organisation id (RA-755).
        ['Case management work items', WORK_ITEM_ID]
      ])
      expect(
        workItemRequests.workItems.map((request) =>
          new URL(request.url).searchParams.getAll('operatorOrganisationId')
        )
      ).toEqual([[REEX_ORGANISATION]])
    })

    test('sends no more than LOOKUPS_AT_ONCE backend calls at once, however many applications it has, and still looks up every one', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json({
          _id: { $oid: ORGANISATION },
          reExOrganisationId: REEX_ORGANISATION
        })
      )
      const ids = objectIds(LOOKUPS_AT_ONCE * 3)
      const held = records()
      held['applications'] = ids.map((id, i) =>
        row(
          id,
          {
            applicationType: 'Accreditation',
            applicationReference: `AP27EA5005${String(i).padStart(2, '0')}`
          },
          { reExOrganisationId: REEX_ORGANISATION }
        )
      )
      const holding = legacyHolding(
        ...ids.map((id, i) =>
          storedApplication({
            _id: { $oid: id },
            applicationReference: `AP27EA5005${String(i).padStart(2, '0')}`
          })
        )
      )
      const backend = operatorJourneyBackend(held, { pageSize: 100 })
      // Every upstream answers slowly, so calls pile up if nothing holds
      // them back.
      const requests = useLinkedRecords({
        operatorJourney: async (request) => {
          await delay(5)
          return backend(request)
        },
        legacy: async (request) => {
          await delay(10)
          return holding(request)
        }
      })
      useLinkedWorkItems({
        workItems: async (request) => {
          await delay(5)
          return workItemSearch([])(request)
        }
      })

      const { $, mostInFlight } = await mostInFlightDuring(() =>
        get(ojHref('organisations', ORGANISATION))
      )

      // Every row resolves: nothing is left out.
      expect(panel($)[2][1].split(' ')).toHaveLength(ids.length)
      expect(requests.legacy).toHaveLength(ids.length)
      expect(mostInFlight).toBe(LOOKUPS_AT_ONCE)
    })

    test('reads no more than MOST_PAGES_PER_SEARCH pages of its applications, and says it shows the first ones only, in their row and their Legacy applications row', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json({
          _id: { $oid: ORGANISATION },
          reExOrganisationId: REEX_ORGANISATION
        })
      )
      // One page more than it reads, a record a page.
      const ids = objectIds(MOST_PAGES_PER_SEARCH + 1)
      const held = records()
      held['applications'] = ids.map((id, i) =>
        row(
          id,
          {
            applicationType: 'Accreditation',
            applicationReference: `AP27EA5005${String(i).padStart(2, '0')}`
          },
          { reExOrganisationId: REEX_ORGANISATION }
        )
      )
      const requests = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held),
        legacy: legacyHolding(
          ...ids.map((id, i) =>
            storedApplication({
              _id: { $oid: id },
              applicationReference: `AP27EA5005${String(i).padStart(2, '0')}`
            })
          )
        )
      })

      const { $ } = await get(ojHref('organisations', ORGANISATION))

      const shown = ids.slice(0, MOST_PAGES_PER_SEARCH)
      expect(panel($)[1]).toEqual([
        'Operator applications',
        shown
          .map((_id, i) => `AP27EA5005${String(i).padStart(2, '0')}`)
          .join(' ')
      ])
      expect(panel($)[2][1].split(' ')).toHaveLength(shown.length)
      expect(panelMore($)).toEqual([
        ['Operator applications', ['6 records, showing the first 5']],
        ['Legacy applications', ['6 records, showing the first 5']]
      ])
      // Only the first pages were asked for, and only their Legacy pages.
      expect(
        requests.operatorJourney
          .map((request) => new URL(request.url).searchParams)
          .filter((params) => params.has('reExOrganisationId'))
          .map((params) => params.get('pageNumber'))
      ).toEqual(['1', '2', '3', '4', '5'])
      expect(requests.legacy).toHaveLength(shown.length)
      // Not a failure: the page says what it shows, and no banner.
      expect(bannerText($)).toBe('')
      expect(errorLogs(logs)).toEqual([])
      expect(warnLogs(logs)).toEqual([
        `${BACKEND} GET /admin/operator-journey/applications has 6 records for one linked-records search; read the first 5 only`
      ])
    })

    test('says its work items are unavailable when management-be cannot be read, and logs it', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json({
          _id: { $oid: ORGANISATION },
          reExOrganisationId: REEX_ORGANISATION
        })
      )
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      useLinkedWorkItems({ workItems: () => problem(500) })

      const { $ } = await get(ojHref('organisations', ORGANISATION))

      expect(panel($)[3]).toEqual(['Case management work items', 'Unavailable'])
      expect(errorLogs(logs)).toEqual([
        `${MANAGEMENT_BE} GET /work-items returned 500`
      ])
    })
  })

  // RA-000: a list of links looked up one by one (each application's Legacy
  // application, each id an array in the document names) looks up no more
  // than MOST_LOOKUPS_PER_LIST records, however long it is, and says so.
  describe('with a list longer than MOST_LOOKUPS_PER_LIST', () => {
    const reference = (i) => `AP27EA5005${String(i).padStart(2, '0')}`
    const LIST_CUT = (list, total) =>
      `Linked records: ${list} has ${total} records to look up for one record; looked up the first ${MOST_LOOKUPS_PER_LIST} only`

    // An organisation with `count` applications, each with its Legacy
    // application, `pageSize` to a search page.
    function organisationWith(count, { pageSize = 100 } = {}) {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json({
          _id: { $oid: ORGANISATION },
          reExOrganisationId: REEX_ORGANISATION
        })
      )
      const ids = objectIds(count)
      const held = records()
      held['applications'] = ids.map((id, i) =>
        row(
          id,
          {
            applicationType: 'Accreditation',
            applicationReference: reference(i)
          },
          { reExOrganisationId: REEX_ORGANISATION }
        )
      )
      const requests = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held, { pageSize }),
        legacy: legacyHolding(
          ...ids.map((id, i) =>
            storedApplication({
              _id: { $oid: id },
              applicationReference: reference(i)
            })
          )
        )
      })
      return { ids, requests }
    }

    // The ids asked for, in order: lookups run a few at a time, so they can
    // arrive in any order.
    const legacyIdsAsked = (requests) =>
      requests.legacy
        .map((request) => new URL(request.url).pathname.split('/').at(-1))
        .toSorted()

    test.each([MOST_LOOKUPS_PER_LIST + 1, MOST_LOOKUPS_PER_LIST * 3])(
      'looks up the Legacy applications of the first MOST_LOOKUPS_PER_LIST of an organisation’s %i applications only, says so in their row and logs it at warn',
      async (count) => {
        const { ids, requests } = organisationWith(count)

        const { $ } = await get(ojHref('organisations', ORGANISATION))

        const firstOnes = ids.slice(0, MOST_LOOKUPS_PER_LIST)
        // However many applications: the budget's calls, for the first ones.
        expect(requests.legacy).toHaveLength(MOST_LOOKUPS_PER_LIST)
        expect(legacyIdsAsked(requests)).toEqual(firstOnes)
        // Every application is listed; their Legacy pages for the first
        // ones only, never shown as "Not found" past them.
        expect(panel($)[1][1].split(' ')).toHaveLength(count)
        expect(panel($)[2]).toEqual([
          'Legacy applications',
          firstOnes.map((_id, i) => reference(i)).join(' ')
        ])
        expect(panelMore($)).toEqual([
          [
            'Legacy applications',
            [`${count} records, showing the first ${MOST_LOOKUPS_PER_LIST}`]
          ]
        ])
        // Not a failure: the page says what it shows, and no banner.
        expect(bannerText($)).toBe('')
        expect(errorLogs(logs)).toEqual([])
        expect(warnLogs(logs)).toEqual([LIST_CUT('Legacy applications', count)])
      }
    )

    test('looks up the Legacy application of every one of exactly MOST_LOOKUPS_PER_LIST applications, as the whole list', async () => {
      const { ids, requests } = organisationWith(MOST_LOOKUPS_PER_LIST)

      const { $ } = await get(ojHref('organisations', ORGANISATION))

      expect(legacyIdsAsked(requests)).toEqual(ids)
      expect(panel($)[2]).toEqual([
        'Legacy applications',
        ids.map((_id, i) => reference(i)).join(' ')
      ])
      expect(panelMore($)).toEqual([])
      expect(warnLogs(logs)).toEqual([])
    })

    test('says one thing for a Legacy applications row cut short whose applications’ search stopped at MOST_PAGES_PER_SEARCH too: every application, and how many it shows', async () => {
      // 5 pages of 5 read, of 30 applications.
      const pageSize = 5
      const count = 30
      const read = MOST_PAGES_PER_SEARCH * pageSize
      const { requests } = organisationWith(count, { pageSize })

      const { $ } = await get(ojHref('organisations', ORGANISATION))

      expect(requests.legacy).toHaveLength(MOST_LOOKUPS_PER_LIST)
      expect(panelMore($)).toEqual([
        [
          'Operator applications',
          [`${count} records, showing the first ${read}`]
        ],
        [
          'Legacy applications',
          [`${count} records, showing the first ${MOST_LOOKUPS_PER_LIST}`]
        ]
      ])
      expect(warnLogs(logs)).toEqual([
        `${BACKEND} GET /admin/operator-journey/applications has ${count} records for one linked-records search; read the first ${read} only`,
        LIST_CUT('Legacy applications', count)
      ])
    })

    // An accreditation naming `count` overseas sites, each held.
    function accreditationWithSites(count) {
      const ids = objectIds(count, '6650f1c2a1b2c3d4e5f60c')
      serveVersioned(
        'accreditations',
        ACCREDITATION,
        accreditationDocument({
          accreditationOverseasSites: ids.map((id, i) => ({
            overseasSiteId: { $oid: id },
            orsId: `ORS-${i}`
          }))
        })
      )
      const held = records()
      held['overseas-sites'] = ids.map((id, i) =>
        row(id, { orsId: `ORS-${i}`, status: 'Active' })
      )
      const requests = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held)
      })
      return { ids, requests }
    }

    const sitesAsked = (requests) =>
      requests.operatorJourney
        .map((request) => new URL(request.url))
        .filter(({ pathname }) => pathname.endsWith('/overseas-sites'))
        .map(({ searchParams }) => searchParams.get('q'))
        .toSorted()
    const siteLinksInDocument = ($) =>
      documentLinksOf($)
        .map(([, href]) => href)
        .filter((href) => href.startsWith('/operator-journey/overseas-sites/'))

    test('looks up the first MOST_LOOKUPS_PER_LIST of an accreditation’s overseas sites only, in its panel and its document, and says so', async () => {
      const count = MOST_LOOKUPS_PER_LIST + 1
      const { ids, requests } = accreditationWithSites(count)

      const { $ } = await get(ojHref('accreditations', ACCREDITATION))

      const firstOnes = ids.slice(0, MOST_LOOKUPS_PER_LIST)
      expect(sitesAsked(requests)).toEqual(firstOnes)
      expect(panel($)[4]).toEqual([
        'Overseas reprocessing sites',
        firstOnes.map((_id, i) => `ORS-${i}`).join(' ')
      ])
      expect(panelMore($)).toEqual([
        [
          'Overseas reprocessing sites',
          [`${count} records, showing the first ${MOST_LOOKUPS_PER_LIST}`]
        ]
      ])
      // The document links the same first ones, and leaves the rest as
      // text, neither linked nor "Not found".
      expect(siteLinksInDocument($)).toEqual(
        firstOnes.map((id) => ojHref('overseas-sites', id))
      )
      expect(documentText($)).toContain(
        `"overseasSiteId": ObjectId("${ids.at(-1)}"),\n`
      )
      expect(bannerText($)).toBe('')
      expect(warnLogs(logs)).toEqual([
        LIST_CUT('Overseas reprocessing sites', count)
      ])
    })

    test('looks up and links every one of exactly MOST_LOOKUPS_PER_LIST overseas sites of an accreditation, as the whole list', async () => {
      const { ids, requests } = accreditationWithSites(MOST_LOOKUPS_PER_LIST)

      const { $ } = await get(ojHref('accreditations', ACCREDITATION))

      expect(sitesAsked(requests)).toEqual(ids)
      expect(panel($)[4]).toEqual([
        'Overseas reprocessing sites',
        ids.map((_id, i) => `ORS-${i}`).join(' ')
      ])
      expect(siteLinksInDocument($)).toEqual(
        ids.map((id) => ojHref('overseas-sites', id))
      )
      expect(panelMore($)).toEqual([])
      expect(warnLogs(logs)).toEqual([])
    })

    test('looks up the first MOST_LOOKUPS_PER_LIST of an overseas site’s interim sites’ proposers only, and their Legacy applications, and says so in both rows', async () => {
      const count = MOST_LOOKUPS_PER_LIST + 1
      const ids = objectIds(count)
      serveVersioned('overseas-sites', SITE, {
        status: 'Active',
        orsId: 'ORS-001',
        interimSites: ids.map((id, i) => ({
          siteNumber: `I-${i}`,
          proposedByApplicationId: { $oid: id }
        }))
      })
      const held = records()
      held['applications'] = ids.map((id, i) =>
        row(id, {
          applicationType: 'Accreditation',
          applicationReference: reference(i)
        })
      )
      const requests = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held),
        legacy: legacyHolding(
          ...ids.map((id, i) =>
            storedApplication({
              _id: { $oid: id },
              applicationReference: reference(i)
            })
          )
        )
      })

      const { $ } = await get(ojHref('overseas-sites', SITE))

      const firstOnes = ids.slice(0, MOST_LOOKUPS_PER_LIST)
      expect(
        requests.operatorJourney
          .map((request) => new URL(request.url))
          .filter(({ pathname }) => pathname.endsWith('/applications'))
          .map(({ searchParams }) => searchParams.get('q'))
          .toSorted()
      ).toEqual(firstOnes)
      expect(legacyIdsAsked(requests)).toEqual(firstOnes)
      const shown = `${count} records, showing the first ${MOST_LOOKUPS_PER_LIST}`
      expect(panelMore($)).toEqual([
        ['Interim sites proposed by', [shown]],
        ['Legacy applications', [shown]]
      ])
      // The Legacy row says the cut it inherits from its base row, and logs
      // no warn of its own: the base row logs it, once.
      expect(warnLogs(logs)).toEqual([
        LIST_CUT('Interim sites proposed by', count)
      ])
    })
  })

  describe('on a Legacy application’s Record page', () => {
    const PAGE = `/accreditation-applications/${APPLICATION_REFERENCE}`
    const stored = (overrides) =>
      storedApplication({
        caseManagementWorkItemId: storedGuid(WORK_ITEM_ID),
        registrationEntityId: { $oid: REGISTRATION },
        accreditationEntityId: { $oid: ACCREDITATION },
        organisationId: REEX_ORGANISATION,
        ...overrides
      })

    test('lists its work item, Operator journey application, registration, accreditation and organisation, and links its ids', async () => {
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      useFakeRecord(() => HttpResponse.json(stored()))
      useLinkedWorkItems({
        workItem: () => HttpResponse.json(workItemResponse())
      })

      const { $ } = await get(PAGE)

      expect(panel($)).toEqual([
        ['Case management work item', WORK_ITEM_ID],
        ['Operator application', APPLICATION_REFERENCE],
        ['Registration', REGISTRATION_NUMBER],
        ['Accreditation', ACCREDITATION_NUMBER],
        ['Organisation', '500112']
      ])
      expect(documentLinksOf($)).toEqual([
        [REEX_ORGANISATION, ojHref('organisations', ORGANISATION)],
        [`UUID("${WORK_ITEM_ID}")`, `/work-items/${WORK_ITEM_ID}`],
        [`ObjectId("${REGISTRATION}")`, ojHref('registrations', REGISTRATION)],
        [
          `ObjectId("${ACCREDITATION}")`,
          ojHref('accreditations', ACCREDITATION)
        ]
      ])
      expect(bannerText($)).toBe('')
    })

    test('links its registration and accreditation numbers, and last year’s accreditation number, to their records, or marks them "Not found"', async () => {
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      useFakeRecord(() =>
        HttpResponse.json(
          stored({
            registrationReference: REGISTRATION_NUMBER,
            accreditationReference: ACCREDITATION_NUMBER,
            lastYearsAccreditationNumber: {
              year: 2026,
              accreditationNumber: 'A26ER5001120018PL'
            }
          })
        )
      )
      useLinkedWorkItems({
        workItem: () => HttpResponse.json(workItemResponse())
      })

      const { $ } = await get(PAGE)

      expect(documentLinksOf($)).toContainEqual([
        REGISTRATION_NUMBER,
        ojHref('registrations', REGISTRATION)
      ])
      expect(documentLinksOf($)).toContainEqual([
        ACCREDITATION_NUMBER,
        ojHref('accreditations', ACCREDITATION)
      ])
      expect(documentText($)).toContain(
        '"accreditationNumber": "A26ER5001120018PL" Not found\n'
      )
    })

    test('links its registration number when the search holding it is exactly MOST_PAGES_PER_SEARCH pages', async () => {
      const held = records()
      // The registration with the number, and others holding it inside
      // their own: MOST_PAGES_PER_SEARCH in all, one a page.
      held['registrations'] = [
        row(REGISTRATION, { registrationNumber: REGISTRATION_NUMBER }),
        ...objectIds(MOST_PAGES_PER_SEARCH - 1, '6650f1c2a1b2c3d4e5f609').map(
          (id, i) =>
            row(id, { registrationNumber: `${REGISTRATION_NUMBER}-${i}` })
        )
      ]
      const requests = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held)
      })
      useFakeRecord(() =>
        HttpResponse.json(
          stored({
            registrationEntityId: null,
            registrationReference: REGISTRATION_NUMBER
          })
        )
      )
      useLinkedWorkItems({
        workItem: () => HttpResponse.json(workItemResponse())
      })

      const { $ } = await get(PAGE)

      expect(documentLinksOf($)).toContainEqual([
        REGISTRATION_NUMBER,
        ojHref('registrations', REGISTRATION)
      ])
      expect(
        requests.operatorJourney
          .map((request) => new URL(request.url).searchParams)
          .filter((params) => params.get('q') === REGISTRATION_NUMBER)
          .map((params) => params.get('pageNumber'))
      ).toEqual(['1', '2', '3', '4', '5'])
      expect(bannerText($)).toBe('')
      expect(errorLogs(logs)).toEqual([])
      expect(warnLogs(logs)).toEqual([])
    })

    test('leaves its registration number unlinked, says so and logs it, when more records hold the number than one request reads', async () => {
      const held = records()
      // Each holds the number inside its own, so the search matches them
      // all: which one holds it exactly may be past the pages read.
      held['registrations'] = objectIds(
        MOST_PAGES_PER_SEARCH + 1,
        '6650f1c2a1b2c3d4e5f609'
      ).map((id, i) =>
        row(id, { registrationNumber: `${REGISTRATION_NUMBER}-${i}` })
      )
      const requests = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held)
      })
      useFakeRecord(() =>
        HttpResponse.json(
          stored({
            registrationEntityId: null,
            registrationReference: REGISTRATION_NUMBER
          })
        )
      )
      useLinkedWorkItems({
        workItem: () => HttpResponse.json(workItemResponse())
      })

      const { $ } = await get(PAGE)

      expect(documentLinksOf($)).not.toContainEqual(
        expect.arrayContaining([REGISTRATION_NUMBER])
      )
      expect(documentText($)).toContain(
        `"registrationReference": "${REGISTRATION_NUMBER}",\n`
      )
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(
        requests.operatorJourney
          .map((request) => new URL(request.url).searchParams)
          .filter((params) => params.get('q') === REGISTRATION_NUMBER)
          .map((params) => params.get('pageNumber'))
      ).toEqual(['1', '2', '3', '4', '5'])
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET /admin/operator-journey/registrations matched more records for one registrationNumber than one request reads`
      ])
    })

    test('marks the ids no record has "Not found", and leaves an id it does not hold out', async () => {
      useFakeRecord(() =>
        HttpResponse.json(stored({ caseManagementWorkItemId: null }))
      )

      const { $ } = await get(PAGE)

      expect(panel($)).toEqual([
        ['Case management work item', 'None'],
        ['Operator application', `${APPLICATION} Not found`],
        ['Registration', `${REGISTRATION} Not found`],
        ['Accreditation', `${ACCREDITATION} Not found`],
        ['Organisation', `${REEX_ORGANISATION} Not found`]
      ])
      expect($('[data-testid="linked-records"] a')).toHaveLength(0)
      expect(documentText($)).toContain('"caseManagementWorkItemId": null,')
    })

    test('says a work item id and a registration id that could not be ones are unavailable, leaves them as text, and logs each', async () => {
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })
      useFakeRecord(() =>
        HttpResponse.json(
          stored({
            caseManagementWorkItemId: 'not-a-guid',
            registrationEntityId: 'not-an-object-id'
          })
        )
      )
      const workItemRequests = useLinkedWorkItems()

      const { $ } = await get(PAGE)

      expect(panel($)[0]).toEqual(['Case management work item', 'Unavailable'])
      expect(panel($)[2]).toEqual(['Registration', 'Unavailable'])
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(documentText($)).toContain(
        '"caseManagementWorkItemId": "not-a-guid",'
      )
      expect(workItemRequests.workItem).toHaveLength(0)
      expect(errorLogs(logs).sort()).toEqual([
        'Linked records: caseManagementWorkItemId holds a value that is not one it can look up',
        'Linked records: registrationEntityId holds a value that is not one it can look up'
      ])
    })

    test('keeps the page and says so when linked records cannot be read, and logs it', async () => {
      const backend = useLinkedRecords({
        operatorJourney: () => HttpResponse.json({}, { status: 502 })
      })
      useFakeRecord(() => HttpResponse.json(stored()))
      useLinkedWorkItems({
        workItem: () => HttpResponse.json(workItemResponse())
      })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(bannerText($)).toBe(
        'Important Some linked records are unavailable right now, so they are not shown. Try again later.'
      )
      expect(panel($)).toEqual([
        ['Case management work item', WORK_ITEM_ID],
        ['Operator application', 'Unavailable'],
        ['Registration', 'Unavailable'],
        ['Accreditation', 'Unavailable'],
        ['Organisation', 'Unavailable']
      ])
      // Its application, registration, accreditation and organisation by
      // id, and its registration and accreditation by number: each lookup
      // logged once, naming the search that failed.
      expect(errorLogs(logs).sort()).toEqual(
        [
          `${BACKEND} GET ${API}/applications returned 502`,
          `${BACKEND} GET ${API}/accreditations returned 502`,
          `${BACKEND} GET ${API}/accreditations returned 502`,
          `${BACKEND} GET ${API}/organisations returned 502`,
          `${BACKEND} GET ${API}/registrations returned 502`,
          `${BACKEND} GET ${API}/registrations returned 502`
        ].sort()
      )
      expect(
        backend.operatorJourney
          .map((request) => {
            const url = new URL(request.url)
            return `${url.pathname.split('/').at(-1)} ${[
              ...url.searchParams.keys()
            ]
              .filter((name) => !['pageNumber', 'limit'].includes(name))
              .map((name) => `${name}=${url.searchParams.get(name)}`)
              .join('&')}`
          })
          .sort()
      ).toEqual(
        [
          `applications q=${APPLICATION}&searchFields=id`,
          `registrations q=${REGISTRATION}&searchFields=id`,
          `accreditations q=${ACCREDITATION}&searchFields=id`,
          `organisations reExOrganisationId=${REEX_ORGANISATION}`,
          `registrations q=${stored().registrationReference}&searchFields=registrationNumber`,
          `accreditations q=${stored().accreditationReference}&searchFields=accreditationNumber`
        ].sort()
      )
    })
  })

  describe('on a work item’s page (AC02)', () => {
    const PAGE = `/work-items/${WORK_ITEM_ID}`
    const reAccreditation = (payload) =>
      HttpResponse.json(
        workItemResponse(
          {},
          {
            accreditationId: ACCREDITATION_NUMBER,
            registrationNumber: REGISTRATION_NUMBER,
            operatorOrganisationId: REEX_ORGANISATION,
            operatorApplicationId: APPLICATION,
            ...payload
          }
        )
      )

    test('lists its operator application, Legacy application, accreditation, registration and organisation under the core details, and links its payload’s ids', async () => {
      useFakeWorkItem({ workItem: () => reAccreditation() })
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: legacyHolding(storedApplication())
      })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(
        $(
          '[data-testid="core-details"] + [data-testid="linked-records"] h2'
        ).text()
      ).toBe('Linked records')
      expect(panel($)).toEqual([
        ['Operator application', APPLICATION_REFERENCE],
        ['Legacy application', APPLICATION_REFERENCE],
        ['Accreditation', ACCREDITATION_NUMBER],
        ['Registration', REGISTRATION_NUMBER],
        ['Organisation', '500112']
      ])
      expect(panelLinks($)).toEqual([
        [APPLICATION_REFERENCE, ojHref('applications', APPLICATION)],
        [
          APPLICATION_REFERENCE,
          `/accreditation-applications/${APPLICATION_REFERENCE}`
        ],
        [ACCREDITATION_NUMBER, ojHref('accreditations', ACCREDITATION)],
        [REGISTRATION_NUMBER, ojHref('registrations', REGISTRATION)],
        ['500112', ojHref('organisations', ORGANISATION)]
      ])
      expect(documentLinksOf($)).toEqual([
        [WORK_ITEM_ID, PAGE],
        [APPLICATION_REFERENCE, ojHref('applications', APPLICATION)],
        [REEX_ORGANISATION, ojHref('organisations', ORGANISATION)],
        [REGISTRATION_NUMBER, ojHref('registrations', REGISTRATION)],
        [ACCREDITATION_NUMBER, ojHref('accreditations', ACCREDITATION)],
        [APPLICATION, `/accreditation-applications/${APPLICATION_REFERENCE}`]
      ])
      expect(bannerText($)).toBe('')
    })

    const notInLegacy = (request) =>
      HttpResponse.json({
        items: [
          {
            workItemId: new URL(request.url).searchParams.get('workItemId'),
            found: false,
            applicationId: null,
            applicationStatus: null
          }
        ]
      })

    test('marks a number no record has "Not found", in the panel and the document (AC05)', async () => {
      useFakeWorkItem({
        workItem: () =>
          reAccreditation({ accreditationId: 'A27ER9999999999PL' }),
        statuses: notInLegacy
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(PAGE)

      expect(panel($)[2]).toEqual([
        'Accreditation',
        'A27ER9999999999PL Not found'
      ])
      expect(documentText($)).toContain(
        '"accreditationId": "A27ER9999999999PL" Not found'
      )
      expect(bannerText($)).toBe('')
    })

    test('says None, and asks nothing, for a blank registration number', async () => {
      useFakeWorkItem({
        workItem: () => reAccreditation({ registrationNumber: '  ' }),
        statuses: notInLegacy
      })
      const backend = useLinkedRecords({
        operatorJourney: operatorJourneyBackend()
      })

      const { $ } = await get(PAGE)

      expect(panel($)[3]).toEqual(['Registration', 'None'])
      expect(
        backend.operatorJourney.filter((request) =>
          request.url.includes('/registrations?')
        )
      ).toHaveLength(0)
      expect(errorLogs(logs)).toEqual([])
    })

    test('says the organisation is unavailable, leaves the id as text and logs it, for an organisation id it could not look up', async () => {
      useFakeWorkItem({
        workItem: () =>
          reAccreditation({ operatorOrganisationId: 'org\u0007id' }),
        statuses: notInLegacy
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(PAGE)

      expect(panel($)[4]).toEqual(['Organisation', 'Unavailable'])
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(documentText($)).toContain(
        '"operatorOrganisationId": "org\\u0007id",\n'
      )
      expect(logs.filter(({ level }) => level === 'error')).toEqual([
        expect.objectContaining({
          fields: {
            record: { id: WORK_ITEM_ID },
            field: 'payload.operatorOrganisationId'
          },
          message:
            'Linked records: payload.operatorOrganisationId holds a value that is not one it can look up'
        })
      ])
    })

    test('leaves an operator application id that could not be one as text, says so in the banner and logs it', async () => {
      useFakeWorkItem({
        workItem: () => reAccreditation({ operatorApplicationId: 'not-an-id' }),
        statuses: notInLegacy
      })
      const backend = useLinkedRecords({
        operatorJourney: operatorJourneyBackend()
      })

      const { $ } = await get(PAGE)

      expect(documentLinksOf($)).not.toContainEqual(
        expect.arrayContaining(['not-an-id'])
      )
      expect(documentText($)).toContain(
        '"operatorApplicationId": "not-an-id"\n'
      )
      expect(bannerText($)).toContain('Some linked records are unavailable')
      expect(backend.legacy).toHaveLength(0)
      expect(errorLogs(logs)).toEqual([
        'Linked records: payload.operatorApplicationId holds a value that is not one it can look up'
      ])
    })

    test('says the Legacy application is unavailable, not "Not found", when Legacy cannot be read', async () => {
      useFakeWorkItem({
        workItem: () => reAccreditation(),
        statuses: () => new HttpResponse(null, { status: 500 })
      })
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: legacyHolding(storedApplication())
      })

      const { $ } = await get(PAGE)

      expect(panel($)[1]).toEqual(['Legacy application', 'Unavailable'])
    })

    test('says an accreditation number two accreditations hold is unavailable, and logs it', async () => {
      useFakeWorkItem({ workItem: () => reAccreditation() })
      const held = records()
      held.accreditations.push(
        row('6650f1c2a1b2c3d4e5f60898', {
          accreditationNumber: ACCREDITATION_NUMBER
        })
      )
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(held),
        legacy: legacyHolding(storedApplication())
      })

      const { $ } = await get(PAGE)

      expect(panel($)[2]).toEqual(['Accreditation', 'Unavailable'])
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET ${API}/accreditations returned more than one record for one accreditationNumber`
      ])
    })

    test('says the registration is unavailable, not "Not found", when its number cannot be searched for, and logs it', async () => {
      useFakeWorkItem({ workItem: () => reAccreditation() })
      const backend = operatorJourneyBackend()
      useLinkedRecords({
        operatorJourney: (request) =>
          request.url.includes('/registrations?')
            ? HttpResponse.json({ code: 'query_timeout' }, { status: 503 })
            : backend(request),
        legacy: legacyHolding(storedApplication())
      })

      const { $ } = await get(PAGE)

      expect(panel($)[3]).toEqual(['Registration', 'Unavailable'])
      expect(documentText($)).toContain(
        `"registrationNumber": "${REGISTRATION_NUMBER}",`
      )
      expect(documentText($)).not.toContain('Not found')
      expect(errorLogs(logs)).toEqual([
        `${BACKEND} GET ${API}/registrations returned 503`
      ])
    })

    test('links an overseas site change’s application id and last year’s accreditation number in its document', async () => {
      useFakeWorkItem({
        workItem: () =>
          HttpResponse.json(
            workItemResponse(
              { typeId: 'add-overseas-site' },
              {
                accreditationApplicationId: APPLICATION,
                lastYearsAccreditationNumber: {
                  year: 2026,
                  accreditationNumber: ACCREDITATION_NUMBER
                }
              }
            )
          )
      })
      useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: legacyHolding(storedApplication())
      })

      const { $ } = await get(PAGE)

      expect(documentLinksOf($)).toContainEqual([
        APPLICATION,
        `/accreditation-applications/${APPLICATION_REFERENCE}`
      ])
      expect(documentLinksOf($)).toContainEqual([
        ACCREDITATION_NUMBER,
        ojHref('accreditations', ACCREDITATION)
      ])
    })

    test('lists an overseas site change’s operator application by the id its payload names, not by its own id, and reads its numbers where its type keeps them', async () => {
      // As the backend stores it: the change's work item id is on the change
      // request, so no application holds it, and the application holds its
      // re-accreditation's work item id.
      useFakeWorkItem({
        workItem: () =>
          HttpResponse.json(
            workItemResponse(
              { id: OTHER_WORK_ITEM, typeId: 'add-overseas-site' },
              {
                accreditationApplicationId: APPLICATION,
                accreditationReference: ACCREDITATION_NUMBER,
                registrationReference: REGISTRATION_NUMBER,
                operatorOrganisationId: undefined
              }
            )
          )
      })
      const backend = useLinkedRecords({
        operatorJourney: operatorJourneyBackend(),
        legacy: legacyHolding(storedApplication())
      })

      const { $ } = await get(`/work-items/${OTHER_WORK_ITEM}`)

      expect(panel($)).toEqual([
        ['Operator application', APPLICATION_REFERENCE],
        ['Legacy application', APPLICATION_REFERENCE],
        ['Accreditation', ACCREDITATION_NUMBER],
        ['Registration', REGISTRATION_NUMBER],
        ['Organisation', 'None']
      ])
      expect(panelLinks($)).toEqual(
        expect.arrayContaining([
          [APPLICATION_REFERENCE, ojHref('applications', APPLICATION)],
          [
            APPLICATION_REFERENCE,
            `/accreditation-applications/${APPLICATION_REFERENCE}`
          ]
        ])
      )
      expect(
        backend.operatorJourney.some((request) =>
          new URL(request.url).searchParams.has('caseManagementWorkItemId')
        )
      ).toBe(false)
    })

    test('marks an overseas site change’s application "Not found" when no record has the id its payload names (AC05)', async () => {
      useFakeWorkItem({
        workItem: () =>
          HttpResponse.json(
            workItemResponse(
              { id: OTHER_WORK_ITEM, typeId: 'add-overseas-site' },
              { accreditationApplicationId: MISSING_APPLICATION }
            )
          )
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(`/work-items/${OTHER_WORK_ITEM}`)

      expect(panel($).slice(0, 2)).toEqual([
        ['Operator application', `${MISSING_APPLICATION} Not found`],
        ['Legacy application', `${MISSING_APPLICATION} Not found`]
      ])
      expect(documentText($)).toContain(
        `"accreditationApplicationId": "${MISSING_APPLICATION}" Not found`
      )
    })

    test('says None for an overseas site change’s application when its payload names none', async () => {
      useFakeWorkItem({
        workItem: () =>
          HttpResponse.json(
            workItemResponse(
              { id: OTHER_WORK_ITEM, typeId: 'add-overseas-site' },
              { accreditationApplicationId: undefined }
            )
          )
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(`/work-items/${OTHER_WORK_ITEM}`)

      expect(panel($).slice(0, 2)).toEqual([
        ['Operator application', 'None'],
        ['Legacy application', 'None']
      ])
    })

    test('says where its accreditation and registration are is not known for a work item type the Admin UI does not know', async () => {
      useFakeWorkItem({
        workItem: () =>
          HttpResponse.json(
            workItemResponse(
              { typeId: 'some-new-type' },
              { operatorOrganisationId: REEX_ORGANISATION }
            )
          )
      })
      useLinkedRecords({ operatorJourney: operatorJourneyBackend() })

      const { $ } = await get(PAGE)

      expect(panel($)).toEqual([
        ['Operator application', APPLICATION_REFERENCE],
        ['Legacy application', 'None'],
        ['Accreditation', 'Not known for this work item type'],
        ['Registration', 'Not known for this work item type'],
        ['Organisation', '500112']
      ])
    })
  })
})
