import * as cheerio from 'cheerio'
import { audit } from '@defra/cdp-auditing'
import { HttpResponse, delay } from 'msw'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { recordLogs } from '#/test-helpers/record-logs.js'
import {
  signIn,
  supportUser,
  useFakeEntra,
  userWithoutRole
} from '#/test-helpers/fake-entra.js'
import {
  CHANGED_BY_USER_ID,
  accreditationVersions,
  comparedApplication,
  comparisonHolding,
  unexplainedValue,
  resultsPage,
  storedAccreditationVersion,
  storedOrganisation,
  useFakeOperatorJourney,
  versionItem,
  versionsResponse,
  useLinkedRecords
} from '#/test-helpers/fake-backend.js'
import { useLinkedWorkItems } from '#/test-helpers/fake-management-be.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const VIEW_AUDIT = 'view-operator-journey-record'
const UPSTREAM = 'epr-register-enrol-backend'
const API = '/admin/operator-journey'
const ENTITY = '6650f1c2a1b2c3d4e5f60801'
const REGISTRATION = '6650f1c2a1b2c3d4e5f60802'
const APPLICATION = '6650f1c2a1b2c3d4e5f60901'
const PAGE = `/operator-journey/accreditations/${ENTITY}`
const ORGANISATION = '6650f1c2a1b2c3d4e5f60718'

const viewAudits = () =>
  vi
    .mocked(audit)
    .mock.calls.map(([event]) => event)
    .filter((event) => event.event.action === VIEW_AUDIT)

const text = ($, selector) => $(selector).text().replaceAll(/\s+/g, ' ').trim()
const errorLogs = (logs) => logs.filter(({ level }) => level === 'error')
const texts = ($, selector) =>
  $(selector)
    .map((_i, el) => $(el).text().replaceAll(/\s+/g, ' ').trim())
    .get()

// The core details as [label, value] pairs, as a user reads them (without the
// copy buttons' hidden labels).
const coreDetails = ($) =>
  $('[data-testid="core-details"] dt')
    .map((_i, dt) => {
      const dd = $(dt).next('dd').clone()
      dd.find('button').remove()
      return [[$(dt).text().trim(), dd.text().replaceAll(/\s+/g, ' ').trim()]]
    })
    .get()

const row = (id, overrides) => ({
  id,
  status: 'Approved',
  organisation: {
    id: ORGANISATION,
    name: 'Harbourside Plastics Ltd',
    number: 1
  },
  updatedAt: '2026-11-20T09:14:03.123Z',
  ...overrides
})

// What a version's document is, from its list item.
const documentOf = (item) =>
  storedAccreditationVersion({
    _id: { $oid: item.id },
    version: item.version,
    isCurrent: item.isCurrent,
    status: item.status,
    lastChange: {
      reason: item.lastChange.reason,
      ...(item.lastChange.changedBy && { changedBy: item.lastChange.changedBy })
    }
  })

/**
 * Serve the backend's side of an accreditation's page, and return what it was
 * asked. Each part can be replaced by a test.
 */
function serve({
  versions = () => versionsResponse(),
  document = (item) => HttpResponse.json(documentOf(item)),
  registrations = () =>
    resultsPage([
      row(REGISTRATION, { registrationNumber: 'R25ER5001120018PL' })
    ]),
  applications = () =>
    resultsPage([
      row(APPLICATION, {
        applicationType: 'Accreditation',
        applicationReference: 'AP27EA500500ABPL'
      })
    ])
} = {}) {
  const documents = []
  for (const item of accreditationVersions()) {
    useFakeOperatorJourney(`${API}/accreditations/${item.id}`, () => {
      documents.push(item.id)
      return document(item)
    })
  }
  return {
    versions: useFakeOperatorJourney(
      `${API}/accreditations/${ENTITY}/versions`,
      versions
    ),
    documents,
    registrations: useFakeOperatorJourney(
      `${API}/registrations`,
      registrations
    ),
    applications: useFakeOperatorJourney(`${API}/applications`, applications)
  }
}

const problem = (status, code) =>
  HttpResponse.json({ code, traceId: undefined }, { status })

describe('Viewing an Operator journey record', () => {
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
    vi.mocked(audit).mockClear()
    // Nothing linked unless a test says otherwise (RA-755).
    useLinkedRecords()
    useLinkedWorkItems()
  })

  const get = async (url, headers = {}) => {
    const response = await server.inject({
      url,
      headers: { cookie, ...headers }
    })
    return { response, $: cheerio.load(response.payload) }
  }

  describe('opening the page', () => {
    test('from a search result: the row links to the record, which shows its current version (AC01)', async () => {
      useFakeOperatorJourney(`${API}/accreditations`, () =>
        resultsPage([
          {
            ...row(ENTITY, {
              accreditationNumber: 'A27ER5001120018PL',
              year: 2027,
              tonnageBand: 'up_to_5000',
              registrationId: REGISTRATION,
              registrationNumber: 'R25ER5001120018PL',
              material: 'Plastic'
            })
          }
        ])
      )
      serve()

      const search = await get('/search?type=accreditations')
      const href = search.$('[data-testid="record-link"]').attr('href')
      const { response, $ } = await get(href)

      expect(href).toBe(PAGE)
      expect(response.statusCode).toBe(200)
      expect(text($, 'h1')).toBe('A27ER5001120018PL')
      expect(text($, '[data-testid="version-caption"]')).toBe(
        'version 4 of 4 (current)'
      )
    })

    test('from a direct link: shows the record, never cached (AC02)', async () => {
      const backend = serve()

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(text($, 'h1')).toBe('A27ER5001120018PL')
      expect(text($, '[data-testid="record-caption"]')).toBe(
        'Operator journey · accreditation'
      )
      expect($('title').text()).toContain('A27ER5001120018PL')
      expect(backend.documents).toEqual(['6650f1c2a1b2c3d4e5f60a04'])
      expect(errorLogs(logs)).toEqual([])
    })

    test('from a direct link with the id in capitals: is the same record, and the page uses the lower-case id the backend states', async () => {
      const backend = serve()

      const { response, $ } = await get(
        `/operator-journey/accreditations/${ENTITY.toUpperCase()}`
      )

      expect(response.statusCode).toBe(200)
      expect(text($, 'h1')).toBe('A27ER5001120018PL')
      expect($('[data-testid="unavailable"]')).toHaveLength(0)
      expect(backend.versions.map(({ url }) => new URL(url).pathname)).toEqual([
        `${API}/accreditations/${ENTITY}/versions`
      ])
      expect(
        $('[data-testid="version-row"] a')
          .map((_i, a) => $(a).attr('href'))
          .get()
      ).toEqual([
        `${PAGE}#document`,
        `${PAGE}?version=3#document`,
        `${PAGE}?version=2#document`,
        `${PAGE}?version=1#document`
      ])
      expect(errorLogs(logs)).toEqual([])
      expect(viewAudits()).toEqual([
        expect.objectContaining({
          context: {
            recordType: 'accreditations',
            id: ENTITY,
            outcome: 'found'
          }
        })
      ])
    })

    test('offers "Copy link to this page", hidden until the browser can copy (AC03)', async () => {
      serve()

      const { $ } = await get(PAGE)

      const button = $('[data-copy-page-link]')
      expect(button).toHaveLength(1)
      expect(text($, '[data-copy-page-link]')).toBe('Copy link to this page')
      expect(button.attr('hidden')).toBeDefined()
    })

    test.each([
      ['an unknown record', problem(404, 'record_not_found')],
      ['a record in another collection', problem(404, 'record_not_found')]
    ])(
      'says %s is not found, with a 404, and audits it (AC04)',
      async (_case, response) => {
        useFakeOperatorJourney(
          `${API}/accreditations/${ENTITY}/versions`,
          () => response
        )

        const { response: result, $ } = await get(PAGE)

        expect(result.statusCode).toBe(404)
        expect(result.headers['cache-control']).toBe('no-store')
        expect(text($, 'h1')).toBe('Record not found')
        expect(text($, '[data-testid="not-found"]')).toBe(
          `No Operator journey record has the ID ${ENTITY}.`
        )
        expect(errorLogs(logs)).toEqual([])
        expect(viewAudits()).toEqual([
          expect.objectContaining({
            context: {
              recordType: 'accreditations',
              id: ENTITY,
              outcome: 'not-found'
            }
          })
        ])
      }
    )

    test.each([
      ['a record type that is not one', '/operator-journey/widgets/' + ENTITY],
      [
        'the Legacy type, which has its own pages',
        `/operator-journey/legacy-accreditation-applications/${ENTITY}`
      ],
      ['an id that is not an ObjectId', '/operator-journey/accreditations/abc'],
      [
        'an id with characters that could change the backend path',
        '/operator-journey/accreditations/..%2F..%2Fhealth'
      ]
    ])(
      'says %s is not found, without asking the backend',
      async (_case, url) => {
        const { response, $ } = await get(url)

        expect(response.statusCode).toBe(404)
        expect($('h1').text()).toBe('Record not found')
      }
    )

    test('is refused to a user without the role', async () => {
      const other = await signIn(server, useFakeEntra(), userWithoutRole)

      const { response } = await get(PAGE, { cookie: other.cookie })

      expect(response.statusCode).toBe(403)
    })
  })

  describe('the core details', () => {
    test('show an accreditation’s number, status and when it changed, entity ID, registration number and application reference (AC05)', async () => {
      const backend = serve()

      const { $ } = await get(PAGE)

      expect(coreDetails($)).toEqual([
        ['Accreditation number', 'A27ER5001120018PL'],
        ['Status', 'Approved Changed 20 Oct 2026, 10:00'],
        ['Entity ID', ENTITY],
        ['Registration number', 'R25ER5001120018PL'],
        ['Application reference', 'AP27EA500500ABPL']
      ])
      expect(
        $('[data-testid="core-details"] .govuk-tag').attr('class')
      ).toContain('govuk-tag--green')
      const asked = (requests) => [...new URL(requests[0].url).searchParams]
      expect(asked(backend.registrations)).toEqual(
        expect.arrayContaining([
          ['q', REGISTRATION],
          ['searchFields', 'id']
        ])
      )
      expect(asked(backend.applications)).toEqual(
        expect.arrayContaining([
          ['q', APPLICATION],
          ['searchFields', 'id']
        ])
      )
    })

    test('give each value a copy button that copies that value (AC06)', async () => {
      serve()

      const { $ } = await get(PAGE)

      const copied = $('[data-testid="core-details"] [data-copy]')
        .map((_i, button) => $(button).attr('data-copy'))
        .get()
      expect(copied).toEqual([
        'A27ER5001120018PL',
        'Approved',
        ENTITY,
        'R25ER5001120018PL',
        'AP27EA500500ABPL'
      ])
      expect(
        text($, '[data-testid="core-details"] [data-copy="Approved"]')
      ).toBe('Copy status')
      expect($('[data-copy]').first().attr('hidden')).toBeDefined()
    })

    test('say None for an accreditation approved without an application, and ask for none', async () => {
      const backend = serve({
        document: (item) =>
          HttpResponse.json({ ...documentOf(item), applicationId: undefined })
      })

      const { $ } = await get(PAGE)

      expect(coreDetails($)).toContainEqual(['Application reference', 'None'])
      expect(backend.applications).toHaveLength(0)
    })

    test('name an accreditation with no number yet by its entity ID, as its search row does', async () => {
      serve({
        document: (item) =>
          HttpResponse.json({
            ...documentOf(item),
            accreditationNumber: undefined
          })
      })

      const { $ } = await get(PAGE)

      expect(text($, 'h1')).toBe(ENTITY)
      expect(coreDetails($)).toContainEqual(['Accreditation number', 'None'])
    })

    test('treat a blank number as not held, as the search does: the heading is the entity ID and the detail is None', async () => {
      serve({
        document: (item) =>
          HttpResponse.json({ ...documentOf(item), accreditationNumber: '  ' }),
        registrations: () =>
          resultsPage([row(REGISTRATION, { registrationNumber: '' })])
      })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(text($, 'h1')).toBe(ENTITY)
      expect(coreDetails($)).toEqual(
        expect.arrayContaining([
          ['Accreditation number', 'None'],
          ['Registration number', 'None']
        ])
      )
      expect(errorLogs(logs)).toEqual([])
    })

    test('say None for a registration number or application reference the record does not hold yet', async () => {
      serve({
        registrations: () =>
          resultsPage([row(REGISTRATION, { registrationNumber: null })]),
        applications: () =>
          resultsPage([
            row(APPLICATION, {
              applicationType: 'Accreditation',
              applicationReference: null
            })
          ])
      })

      const { $ } = await get(PAGE)

      expect(coreDetails($)).toEqual(
        expect.arrayContaining([
          ['Registration number', 'None'],
          ['Application reference', 'None']
        ])
      )
      expect(errorLogs(logs)).toEqual([])
    })

    test('date a status from the start of the unbroken run of versions that hold it', async () => {
      const items = accreditationVersions()
      items[3].status = 'Cancelled'
      items[2].status = 'Approved'
      items[2].lastChange.reason = 'TonnageBandChanged'
      serve({
        versions: () => versionsResponse(items),
        document: (item) => HttpResponse.json(documentOf(item))
      })

      const { $ } = await get(PAGE)

      expect(coreDetails($)[1]).toEqual([
        'Status',
        'Approved Changed 10 Oct 2026, 10:00'
      ])
    })

    test.each([
      [
        'registrations',
        {
          _id: { $oid: '6650f1c2a1b2c3d4e5f60b02' },
          registrationNumber: 'R25ER5001120018PL',
          status: 'Created',
          material: 'Plastic',
          nation: 'NorthernIreland'
        },
        [
          ['Registration number', 'R25ER5001120018PL'],
          ['Status', 'Created Changed 1 Nov 2026, 10:00'],
          ['Entity ID', ENTITY],
          ['Material', 'Plastic'],
          ['Nation', 'Northern Ireland']
        ]
      ],
      [
        'applications',
        {
          _id: { $oid: '6650f1c2a1b2c3d4e5f60b02' },
          applicationType: 'TonnageChange',
          registrationId: { $oid: REGISTRATION },
          applicationReference: 'AP27EA500500ABPL',
          status: 'DulyMade'
        },
        [
          ['Application reference', 'AP27EA500500ABPL'],
          ['Status', 'Duly made Changed 1 Nov 2026, 10:00'],
          ['Entity ID', ENTITY],
          ['Application type', 'Tonnage change'],
          ['Registration number', 'R25ER5001120018PL']
        ]
      ],
      [
        'overseas-sites',
        {
          _id: { $oid: '6650f1c2a1b2c3d4e5f60b02' },
          orsId: 'ORS-0001',
          siteName: 'Rotterdam Polymer Works',
          country: 'Netherlands',
          status: 'Approved'
        },
        [
          ['ORS ID', 'ORS-0001'],
          ['Status', 'Approved Changed 1 Nov 2026, 10:00'],
          ['Entity ID', ENTITY],
          ['Site name', 'Rotterdam Polymer Works'],
          ['Country', 'Netherlands']
        ]
      ]
    ])('for %s, show that type’s own', async (type, fields, expected) => {
      const item = versionItem({
        id: '6650f1c2a1b2c3d4e5f60b02',
        status: fields.status
      })
      useFakeOperatorJourney(`${API}/${type}/${ENTITY}/versions`, () =>
        versionsResponse([item])
      )
      useFakeOperatorJourney(`${API}/${type}/${item.id}`, () =>
        HttpResponse.json({
          entityId: { $oid: ENTITY },
          version: 4,
          ...fields
        })
      )
      useFakeOperatorJourney(`${API}/registrations`, () =>
        resultsPage([
          row(REGISTRATION, { registrationNumber: 'R25ER5001120018PL' })
        ])
      )

      const { response, $ } = await get(`/operator-journey/${type}/${ENTITY}`)

      expect(response.statusCode).toBe(200)
      expect(coreDetails($)).toEqual(expected)
    })

    test('show an unknown status as stored, in grey, and log it', async () => {
      const items = accreditationVersions().map((item) => ({
        ...item,
        status: 'Paused'
      }))
      serve({
        versions: () => versionsResponse(items),
        document: (item) =>
          HttpResponse.json({ ...documentOf(item), status: 'Paused' })
      })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(coreDetails($)[1]).toEqual([
        'Status',
        'Paused Changed 1 Oct 2026, 10:00'
      ])
      expect(
        $('[data-testid="core-details"] .govuk-tag').attr('class')
      ).toContain('govuk-tag--grey')
      expect(errorLogs(logs)).toEqual([
        expect.objectContaining({
          message: `${UPSTREAM} GET ${API}/accreditations returned a status this page does not know`
        })
      ])
    })
  })

  describe('the versions', () => {
    test('the Current version tab shows the current document as formatted JSON, and which version it is (AC07)', async () => {
      serve()

      const { $ } = await get(PAGE)

      expect(
        $('.govuk-tabs__tab')
          .map((_i, tab) => $(tab).text())
          .get()
      ).toEqual(['Current version', 'Versions', 'Legacy vs model'])
      expect(text($, '#document [data-testid="version-caption"]')).toBe(
        'version 4 of 4 (current)'
      )
      const document = text($, '[data-testid="document"]')
      expect(document).toContain('"accreditationNumber": "A27ER5001120018PL"')
      expect(document).toContain('"version": 4')
      expect(document).toContain('ObjectId("6650f1c2a1b2c3d4e5f60a04")')
      expect(document).toContain('"status": "Approved"')
    })

    test('the Versions tab lists every version, newest first, with the current one marked and who changed it as stored (AC08)', async () => {
      serve()

      const { $ } = await get(PAGE)

      const headings = $('[data-testid="versions"] thead th')
        .map((_i, th) => $(th).text().trim())
        .get()
      const rows = $('[data-testid="version-row"]')
        .map((_i, tr) => [
          $(tr)
            .find('td')
            .map((_j, td) => $(td).text().replaceAll(/\s+/g, ' ').trim())
            .get()
        ])
        .get()
      expect(headings).toEqual([
        'Version',
        'Valid from',
        'Valid to',
        'Change reason',
        'Changed by',
        'Action'
      ])
      expect(rows).toEqual([
        [
          '4 Current',
          '1 Nov 2026, 10:00',
          'Not ended',
          'TonnageBandChanged',
          'Sam Support',
          'View version 4'
        ],
        [
          '3',
          '20 Oct 2026, 10:00',
          '1 Nov 2026, 10:00',
          'Reinstated',
          CHANGED_BY_USER_ID,
          'View version 3'
        ],
        [
          '2',
          '10 Oct 2026, 10:00',
          '20 Oct 2026, 10:00',
          'Suspended',
          'Not recorded',
          'View version 2'
        ],
        [
          '1',
          '1 Oct 2026, 10:00',
          '10 Oct 2026, 10:00',
          'ApplicationApproved',
          'Not recorded',
          'View version 1'
        ]
      ])
      expect($('[data-testid="version-row"] .govuk-tag')).toHaveLength(1)
    })

    test('View on an earlier version shows that version’s document, with the core details still the current ones (AC09)', async () => {
      const backend = serve()

      const { $ } = await get(PAGE)
      const links = $('[data-testid="version-row"] a')
        .map((_i, a) => $(a).attr('href'))
        .get()
      const { response, $: earlier } = await get(
        links[2].replace('#document', '')
      )

      expect(links).toEqual([
        `${PAGE}#document`,
        `${PAGE}?version=3#document`,
        `${PAGE}?version=2#document`,
        `${PAGE}?version=1#document`
      ])
      expect(response.statusCode).toBe(200)
      expect(text(earlier, '#document [data-testid="version-caption"]')).toBe(
        'version 2 of 4'
      )
      expect(text(earlier, '.govuk-tabs__tab:first')).toBe('Version 2')
      const document = text(earlier, '[data-testid="document"]')
      expect(document).toContain('"version": 2')
      expect(document).toContain('"status": "Suspended"')
      expect(coreDetails(earlier)[1]).toEqual([
        'Status',
        'Approved Changed 20 Oct 2026, 10:00'
      ])
      // Both documents, each once. The route fetches them together and
      // keeps its results in its own order, so the order the requests
      // reach the backend in varies from machine to machine.
      expect(backend.documents.slice(1).toSorted()).toEqual([
        '6650f1c2a1b2c3d4e5f60a02',
        '6650f1c2a1b2c3d4e5f60a04'
      ])
      expect(viewAudits().at(-1).context).toEqual({
        recordType: 'accreditations',
        id: ENTITY,
        version: 2,
        outcome: 'found'
      })
    })

    test('asking for the current version by number reads its document once', async () => {
      const backend = serve()

      const { $ } = await get(`${PAGE}?version=4`)

      expect(backend.documents).toEqual(['6650f1c2a1b2c3d4e5f60a04'])
      expect(text($, '[data-testid="version-caption"]')).toBe(
        'version 4 of 4 (current)'
      )
      expect(text($, '.govuk-tabs__tab:first')).toBe('Current version')
    })

    test('a record with one version shows it as version 1 of 1', async () => {
      const [, , , first] = accreditationVersions()
      const only = {
        ...first,
        isCurrent: true,
        validTo: '9999-12-31T23:59:59.999Z'
      }
      serve({ versions: () => versionsResponse([only]) })

      const { $ } = await get(PAGE)

      expect(text($, '[data-testid="version-caption"]')).toBe(
        'version 1 of 1 (current)'
      )
      expect($('[data-testid="version-row"]')).toHaveLength(1)
    })

    test.each([
      ['a version the record does not have', '?version=9'],
      ['a version that is not a number', '?version=abc'],
      ['version 0', '?version=0'],
      ['a half version', '?version=1.5'],
      ['a parameter the page does not take', '?page=2']
    ])('says %s is not found', async (_case, query) => {
      serve()

      const { response, $ } = await get(`${PAGE}${query}`)

      expect(response.statusCode).toBe(404)
      expect(text($, 'h1')).toBe('Version not found')
      expect(text($, '[data-testid="not-found"]')).toBe(
        'This record has no such version.'
      )
    })
  })

  describe('a record that is not versioned', () => {
    const ORG_PAGE = `/operator-journey/organisations/${ORGANISATION}`

    test('shows the document and core details with no Versions tab, and never asks for versions (AC10)', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json(storedOrganisation())
      )

      const { response, $ } = await get(ORG_PAGE)

      expect(response.statusCode).toBe(200)
      expect(text($, 'h1')).toBe('500112')
      // Its only tabs are its document and, by its organisation number, its
      // Legacy applications compared with the model (RA-931).
      expect(texts($, '.govuk-tabs__tab')).toEqual([
        'Document',
        'Legacy vs model'
      ])
      expect($('#versions')).toHaveLength(0)
      expect(text($, 'body')).not.toContain('Versions')
      expect(text($, '[data-testid="document"]')).toContain(
        '"organisationNumber": 500112'
      )
      expect(coreDetails($)).toEqual([
        ['Organisation number', '500112'],
        ['ID', ORGANISATION],
        ['ReEx organisation ID', 'a7d1c2e3-0000-4000-8000-000000000718']
      ])
      expect(viewAudits()).toEqual([
        expect.objectContaining({
          context: {
            recordType: 'organisations',
            id: ORGANISATION,
            outcome: 'found'
          }
        })
      ])
    })

    test('is named by its ID when it has no organisation number', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json(storedOrganisation({ organisationNumber: undefined }))
      )

      const { $ } = await get(ORG_PAGE)

      expect(text($, 'h1')).toBe(ORGANISATION)
      expect(coreDetails($)[0]).toEqual(['Organisation number', 'None'])
    })

    test('is not found when the backend has no such organisation', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        problem(404, 'record_not_found')
      )

      const { response } = await get(ORG_PAGE)

      expect(response.statusCode).toBe(404)
    })

    test('has no versions to ask for', async () => {
      const { response, $ } = await get(`${ORG_PAGE}?version=1`)

      expect(response.statusCode).toBe(404)
      expect($('h1').text()).toBe('Version not found')
    })
  })

  describe('personal data', () => {
    const personal = [
      'Mary Clarke',
      'mary.clarke@example.com',
      'Sam Support',
      'Pat Lee',
      'Jo Bloggs',
      'jo.bloggs@example.com',
      'Ann Lee',
      'ann@example.org'
    ]

    // Who made each version's change, as the versions list holds it: shown
    // as stored in the Versions tab's Changed by column, and nowhere else
    // (AC08 over AC11, PO decision).
    const changedBy = ['Sam Support', CHANGED_BY_USER_ID]

    test.each([
      [
        'the Current version tab and the Versions tab',
        '',
        '"changedBy": "S** S******"'
      ],
      [
        'an earlier version',
        '?version=3',
        `"changedBy": "b${'*'.repeat(CHANGED_BY_USER_ID.length - 1)}"`
      ]
    ])(
      'is masked in %s, but for who changed each version in the Versions tab (AC08, AC11)',
      async (_where, query, maskedChangedBy) => {
        serve()

        const { response, $ } = await get(`${PAGE}${query}`)

        for (const value of personal.filter((v) => !changedBy.includes(v))) {
          expect(response.payload).not.toContain(value)
        }
        expect(
          $('[data-testid="version-row"] td:nth-child(5)')
            .map((_i, td) => $(td).text().trim())
            .get()
        ).toEqual([...changedBy, 'Not recorded', 'Not recorded'])
        for (const value of changedBy) {
          // Once: its Changed by cell.
          expect(response.payload.split(value)).toHaveLength(2)
        }
        const document = text($, '[data-testid="document"]')
        expect(document).toContain('"fullName": "M*** C*****"')
        expect(document).toContain('"email": "m***@e******.com"')
        expect(document).toContain(maskedChangedBy)
        expect(text($, '[data-testid="core-details"]')).not.toMatch(
          /Sam Support|b7d2e9f0/
        )
      }
    )

    test('is masked in an organisation’s trading name, contacts, users and partners, but its own name is shown in full', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json(storedOrganisation())
      )

      const { response, $ } = await get(
        `/operator-journey/organisations/${ORGANISATION}`
      )

      for (const value of personal) {
        expect(response.payload).not.toContain(value)
      }
      const document = text($, '[data-testid="document"]')
      expect(document).toContain('"name": "Harbourside Plastics Ltd"')
      expect(document).toContain('"tradingName": "H**********"')
      expect(document).toContain('"name": "P** L**"')
    })

    // Every field admin-api.yaml marks x-personal-data (AC11, Tom's decision):
    // each string under it is masked, keeping its keys.
    test.each([
      [
        'an accreditation’s signatories',
        'accreditations',
        {
          status: 'Approved',
          registrationId: { $oid: REGISTRATION },
          signatories: [{ fullName: 'Kim Signer', phone: '01632 960001' }]
        },
        ['"fullName": "K** S*****"', '"phone": "0**** 9*****"'],
        ['Kim Signer', '01632 960001']
      ],
      [
        'an application’s submittedBy, query and details',
        'applications',
        {
          applicationType: 'Accreditation',
          status: 'Queried',
          submittedBy: { fullName: 'Ann Submitter', jobTitle: 'Director' },
          query: { note: 'Ring 01632 960002' },
          details: { sections: [{ name: 'Site details', status: 'Completed' }] }
        },
        [
          '"fullName": "A** S********"',
          '"jobTitle": "D*******"',
          '"note": "R*** 0**** 9*****"',
          '"name": "S*** d******"',
          '"status": "C********"'
        ],
        ['Ann Submitter', 'Director', '01632 960002', 'Site details']
      ],
      [
        'a registration’s site, notice address and postcode, and contacts',
        'registrations',
        {
          status: 'Approved',
          material: 'Plastic',
          site: {
            address: { line1: '9 Dock Road', postcode: 'L1 0AA' },
            formattedAddress: '9 Dock Road, L1 0AA'
          },
          noticeAddress: { townOrCity: 'Liverpool', postcode: 'L2 0BB' },
          contactDetails: {
            fullName: 'Lee Contact',
            phone: '01632 960003',
            jobTitle: 'Manager'
          }
        },
        [
          '"line1": "9 D*** R***"',
          '"postcode": "L* 0**"',
          '"formattedAddress": "9 D*** R***, L* 0**"',
          '"townOrCity": "L********"',
          '"townOrCity": "L********"',
          '"phone": "0**** 9*****"',
          '"jobTitle": "M******"'
        ],
        [
          'Dock Road',
          'L1 0AA',
          'Liverpool',
          'L2 0BB',
          'Lee Contact',
          '01632 960003'
        ]
      ],
      [
        'an overseas site’s address and contact',
        'overseas-sites',
        {
          status: 'Active',
          address: { line1: '1 Haven Street', postcode: '3011 AA' },
          formattedAddress: '1 Haven Street, Rotterdam',
          contact: { fullName: 'Joost Contact', email: 'joost@example.nl' }
        },
        [
          '"line1": "1 H**** S*****"',
          '"postcode": "3*** A*"',
          '"formattedAddress": "1 H**** S*****, R********"',
          '"fullName": "J**** C******"',
          '"email": "j***@e******.nl"'
        ],
        ['Haven Street', '3011 AA', 'Rotterdam', 'Joost Contact', 'joost@']
      ]
    ])(
      'is masked in %s (AC11)',
      async (_case, type, fields, masked, stored) => {
        const item = versionItem({
          id: '6650f1c2a1b2c3d4e5f60b02',
          status: fields.status
        })
        useFakeOperatorJourney(`${API}/${type}/${ENTITY}/versions`, () =>
          versionsResponse([item])
        )
        useFakeOperatorJourney(`${API}/${type}/${item.id}`, () =>
          HttpResponse.json({
            _id: { $oid: item.id },
            entityId: { $oid: ENTITY },
            version: 4,
            ...fields
          })
        )
        useFakeOperatorJourney(`${API}/registrations`, () =>
          resultsPage([
            row(REGISTRATION, { registrationNumber: 'R25ER5001120018PL' })
          ])
        )

        const { response, $ } = await get(`/operator-journey/${type}/${ENTITY}`)

        expect(response.statusCode).toBe(200)
        const document = text($, '[data-testid="document"]')
        for (const value of masked) {
          expect(document).toContain(value)
        }
        for (const value of stored) {
          expect(response.payload).not.toContain(value)
        }
      }
    )

    test('is masked in an organisation’s own address, postcode, contacts and users, roles included (AC11), but its registered office address is shown in full', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json(
          storedOrganisation({
            registeredAddress: { line1: '2 Quay Side', postcode: 'BS1 4AA' },
            formattedRegisteredAddress: '2 Quay Side, Bristol BS1 4AA',
            address: { line1: '9 Mill Lane', postcode: 'HX7 8AA' },
            managementContactDetails: { phone: '01632 960004' },
            users: [
              { contactId: 'c-1', fullName: 'Ann Lee', roles: ['Approver'] }
            ]
          })
        )
      )

      const { response, $ } = await get(
        `/operator-journey/organisations/${ORGANISATION}`
      )

      expect(text($, '[data-testid="document-intro"]')).toBe(
        'The document as stored. Personal data, such as people’s names, email addresses, phone numbers and addresses, is masked; an organisation’s name and registered office address, public on Companies House, are not.'
      )
      const document = text($, '[data-testid="document"]')
      for (const value of [
        '"registeredAddress": { "line1": "2 Quay Side", "postcode": "BS1 4AA" }',
        '"formattedRegisteredAddress": "2 Quay Side, Bristol BS1 4AA"',
        '"address": { "line1": "9 M*** L***", "postcode": "H** 8**" }',
        '"phone": "0**** 9*****"',
        '"contactId": "c**"',
        '"roles": [ "A*******" ]'
      ]) {
        expect(document).toContain(value)
      }
      for (const value of [
        'Mill Lane',
        'HX7 8AA',
        '01632 960004',
        'Approver'
      ]) {
        expect(response.payload).not.toContain(value)
      }
    })

    test('is kept out of the audit', async () => {
      serve()

      await get(PAGE)

      const recorded = JSON.stringify(viewAudits())
      for (const value of personal) {
        expect(recorded).not.toContain(value)
      }
    })
  })

  describe('when the backend fails', () => {
    const unavailable =
      'Important Operator journey accreditations are unavailable right now. Try again later.'

    test('keeps the user on the page with a banner, audits it, and logs the failure naming the upstream', async () => {
      useFakeOperatorJourney(`${API}/accreditations/${ENTITY}/versions`, () =>
        HttpResponse.json(
          { code: 'query_timeout', detail: 'Mary Clarke' },
          { status: 503 }
        )
      )

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
      expect(text($, 'h1')).toBe(ENTITY)
      expect($('[data-testid="document"]')).toHaveLength(0)
      expect(errorLogs(logs)).toEqual([
        {
          level: 'error',
          fields: {
            http: { response: { status_code: 503 } },
            error: { code: 'query_timeout' }
          },
          message: `${UPSTREAM} GET ${API}/accreditations/{entityId}/versions returned 503`
        }
      ])
      expect(JSON.stringify(logs)).not.toContain('Mary Clarke')
      expect(response.payload).not.toContain('Mary Clarke')
      expect(viewAudits()).toEqual([
        expect.objectContaining({
          context: {
            recordType: 'accreditations',
            id: ENTITY,
            outcome: 'unavailable'
          }
        })
      ])
    })

    test('a 404 with another code is a failure, not a missing record', async () => {
      useFakeOperatorJourney(`${API}/accreditations/${ENTITY}/versions`, () =>
        problem(404, 'not_versioned')
      )

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
      expect(errorLogs(logs)).toHaveLength(1)
    })

    test('a stored record the backend cannot list (500 invalid_stored_record) is a failure, with its code logged', async () => {
      useFakeOperatorJourney(`${API}/accreditations/${ENTITY}/versions`, () =>
        problem(500, 'invalid_stored_record')
      )

      const { $ } = await get(PAGE)

      expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
      expect(errorLogs(logs)).toEqual([
        expect.objectContaining({
          fields: {
            http: { response: { status_code: 500 } },
            error: { code: 'invalid_stored_record' }
          }
        })
      ])
    })

    test('a backend that cannot be reached shows the banner and logs the error', async () => {
      useFakeOperatorJourney(`${API}/accreditations/${ENTITY}/versions`, () =>
        HttpResponse.error()
      )

      const { $ } = await get(PAGE)

      expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
      expect(errorLogs(logs)).toEqual([
        expect.objectContaining({
          message: `${UPSTREAM} GET ${API}/accreditations/{entityId}/versions failed (TypeError)`
        })
      ])
    })

    describe('in time', () => {
      const timeout = config.get('backendApi.timeoutMs')

      beforeEach(() => {
        config.set('backendApi.timeoutMs', 20)
      })

      afterEach(() => {
        config.set('backendApi.timeoutMs', timeout)
      })

      test('a backend that is too slow shows the banner and logs the error', async () => {
        serve({
          versions: async () => {
            await delay(200)
            return versionsResponse()
          }
        })

        const { $ } = await get(PAGE)

        expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
        expect(errorLogs(logs)).toEqual([
          expect.objectContaining({
            message: `${UPSTREAM} GET ${API}/accreditations/{entityId}/versions timed out after 20ms`
          })
        ])
      })
    })

    test('a current version whose document cannot be read shows the banner, and no version', async () => {
      serve({ document: () => problem(503, 'query_timeout') })

      const { $ } = await get(PAGE)

      expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
      expect($('[data-testid="document"]')).toHaveLength(0)
      expect(errorLogs(logs)).toEqual([
        expect.objectContaining({
          message: `${UPSTREAM} GET ${API}/accreditations/{id} returned 503`
        })
      ])
    })

    test('a version the list names but the backend does not have is a failure that is logged', async () => {
      serve({ document: () => problem(404, 'record_not_found') })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
      expect(errorLogs(logs)).toEqual([
        {
          level: 'error',
          fields: { record: { type: 'accreditations', id: ENTITY } },
          message: `${UPSTREAM} GET ${API}/accreditations/{id} found no document for a version it listed`
        }
      ])
    })

    test('an earlier version that cannot be read does not show the current one in its place', async () => {
      serve({
        document: (item) =>
          item.version === 2
            ? problem(503, 'query_timeout')
            : HttpResponse.json(documentOf(item))
      })

      const { $ } = await get(`${PAGE}?version=2`)

      expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
      expect($('[data-testid="document"]')).toHaveLength(0)
    })

    describe('a response it cannot show', () => {
      const [, ...older] = accreditationVersions()
      const missing = (field) => {
        const [current, ...rest] = accreditationVersions()
        const { [field]: _removed, ...without } = current
        return [without, ...rest]
      }

      test.each([
        ['has no validFrom', () => versionsResponse(missing('validFrom'))],
        ['has no validTo', () => versionsResponse(missing('validTo'))],
        ['has no version number', () => versionsResponse(missing('version'))],
        ['has no isCurrent', () => versionsResponse(missing('isCurrent'))],
        ['has no status', () => versionsResponse(missing('status'))],
        ['has no lastChange', () => versionsResponse(missing('lastChange'))],
        [
          'has a lastChange with no reason',
          () =>
            versionsResponse([
              { ...accreditationVersions()[0], lastChange: {} },
              ...accreditationVersions().slice(1)
            ])
        ],
        ['has no versions', () => versionsResponse([])],
        [
          'has no current version',
          () =>
            versionsResponse(
              accreditationVersions().map((item) => ({
                ...item,
                isCurrent: false
              }))
            )
        ],
        [
          'has two current versions',
          () =>
            versionsResponse(
              accreditationVersions().map((item) => ({
                ...item,
                isCurrent: true
              }))
            )
        ],
        [
          'counts a different number of versions than it lists',
          () => versionsResponse(accreditationVersions(), { totalVersions: 5 })
        ],
        [
          'repeats a version number',
          () =>
            versionsResponse([
              accreditationVersions()[0],
              { ...older[0], version: 4 },
              ...older.slice(1)
            ])
        ],
        [
          'is for another record',
          () =>
            versionsResponse(accreditationVersions(), {
              entityId: '6650f1c2a1b2c3d4e5f60999'
            })
        ],
        ['is not JSON', () => new HttpResponse('Mary Clarke <html>')]
      ])(
        'a version list that %s shows the banner and logs an error, and shows no made-up version',
        async (_case, versions) => {
          serve({ versions })

          const { response, $ } = await get(PAGE)

          expect(response.statusCode).toBe(200)
          expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
          expect($('[data-testid="document"]')).toHaveLength(0)
          expect($('[data-testid="versions"]')).toHaveLength(0)
          expect(errorLogs(logs)).toHaveLength(1)
          expect(errorLogs(logs)[0].message).toMatch(
            new RegExp(
              `^${UPSTREAM} GET ${API}/accreditations/{entityId}/versions `
            )
          )
          expect(JSON.stringify(logs)).not.toContain('Mary Clarke')
        }
      )

      test.each([
        ['has no status', { status: undefined }],
        ['has no version number', { version: undefined }],
        ['has no entity ID', { entityId: undefined }],
        ['has no registration', { registrationId: undefined }],
        ['is another document', { _id: { $oid: '6650f1c2a1b2c3d4e5f60fff' } }],
        [
          'is another record’s',
          { entityId: { $oid: '6650f1c2a1b2c3d4e5f60999' } }
        ],
        ['is another version', { version: 3 }],
        ['has another status than its list item', { status: 'Cancelled' }]
      ])(
        'a document that %s shows the banner and logs an error, not a made-up value',
        async (_case, overrides) => {
          serve({
            document: (item) =>
              HttpResponse.json({ ...documentOf(item), ...overrides })
          })

          const { response, $ } = await get(PAGE)

          expect(response.statusCode).toBe(200)
          expect(text($, '[data-testid="unavailable"]')).toBe(unavailable)
          expect($('[data-testid="document"]')).toHaveLength(0)
          expect(errorLogs(logs)).toHaveLength(1)
          expect(JSON.stringify(logs)).not.toContain('Mary Clarke')
        }
      )

      test('an organisation that has no ReEx organisation ID is not shown', async () => {
        useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
          HttpResponse.json(
            storedOrganisation({ reExOrganisationId: undefined })
          )
        )

        const { $ } = await get(
          `/operator-journey/organisations/${ORGANISATION}`
        )

        expect(text($, '[data-testid="unavailable"]')).toBe(
          'Important Operator journey organisations are unavailable right now. Try again later.'
        )
        expect(errorLogs(logs)).toHaveLength(1)
      })
    })

    describe('when a number held by another record cannot be had', () => {
      test('names it in a banner, keeps the rest of the page, and logs the failure', async () => {
        serve({ registrations: () => problem(503, 'query_timeout') })

        const { response, $ } = await get(PAGE)

        expect(response.statusCode).toBe(200)
        expect(text($, '[data-testid="unavailable"]')).toBe(
          'Important Registration number is unavailable right now, so it is not shown. Try again later. Some linked records are unavailable right now, so they are not shown. Try again later.'
        )
        expect(coreDetails($)).toContainEqual([
          'Registration number',
          'Unavailable'
        ])
        expect(coreDetails($)).toContainEqual([
          'Application reference',
          'AP27EA500500ABPL'
        ])
        expect(text($, '[data-testid="document"]')).toContain('"version": 4')
        expect(errorLogs(logs)).toEqual([
          expect.objectContaining({
            message: `${UPSTREAM} GET ${API}/registrations returned 503`
          })
        ])
      })

      test.each([
        ['finds no record with the id', () => resultsPage([])],
        [
          'finds a different record',
          () =>
            resultsPage([
              row('6650f1c2a1b2c3d4e5f60abc', { registrationNumber: 'R1' })
            ])
        ],
        [
          'finds two records',
          () =>
            resultsPage([
              row(REGISTRATION, { registrationNumber: 'R1' }),
              row(REGISTRATION, { registrationNumber: 'R2' })
            ])
        ]
      ])(
        'a lookup that %s is shown as unavailable, never blank, and logged',
        async (_case, registrations) => {
          serve({ registrations })

          const { $ } = await get(PAGE)

          expect(coreDetails($)).toContainEqual([
            'Registration number',
            'Unavailable'
          ])
          expect(errorLogs(logs)).toEqual([
            {
              level: 'error',
              fields: { record: { type: 'registrations', id: REGISTRATION } },
              message: `${UPSTREAM} GET ${API}/registrations did not return the one record asked for by id`
            }
          ])
        }
      )
    })
  })

  describe('an application of any type (RA-824)', () => {
    const APPLICATION_PAGE = `/operator-journey/applications/${ENTITY}`
    const VERSION = '6650f1c2a1b2c3d4e5f60b02'

    // An application's current version, and its registration's number.
    function serveApplication(fields) {
      useFakeOperatorJourney(`${API}/applications/${ENTITY}/versions`, () =>
        versionsResponse([versionItem({ id: VERSION, status: 'Submitted' })])
      )
      useFakeOperatorJourney(`${API}/applications/${VERSION}`, () =>
        HttpResponse.json({
          _id: { $oid: VERSION },
          entityId: { $oid: ENTITY },
          version: 4,
          applicationReference: 'AP27EA500500ABPL',
          status: 'Submitted',
          ...fields
        })
      )
    }

    test.each([
      ['Accreditation', 'Accreditation'],
      ['OrsChange', 'ORS change'],
      ['TonnageChange', 'Tonnage change'],
      ['NewRegistration', 'New registration'],
      ['AnnualCharge', 'Annual charge']
    ])(
      'an application of type %s shows its type, "%s", in its core details',
      async (applicationType, label) => {
        serveApplication({ applicationType })

        const { response, $ } = await get(APPLICATION_PAGE)

        expect(response.statusCode).toBe(200)
        expect(text($, '.govuk-caption-l')).toBe(
          'Operator journey · application'
        )
        expect(coreDetails($)).toEqual([
          ['Application reference', 'AP27EA500500ABPL'],
          ['Status', 'Submitted Changed 1 Nov 2026, 10:00'],
          ['Entity ID', ENTITY],
          ['Application type', label],
          ['Registration number', 'None']
        ])
        expect(errorLogs(logs)).toEqual([])
      }
    )

    test("an application type the page doesn't know is shown as stored and logged at Error, as an unknown status is (RA-753)", async () => {
      serveApplication({ applicationType: 'Reprocessing' })

      const { response, $ } = await get(APPLICATION_PAGE)

      expect(response.statusCode).toBe(200)
      expect(coreDetails($)[3]).toEqual(['Application type', 'Reprocessing'])
      expect(errorLogs(logs)).toEqual([
        {
          level: 'error',
          fields: {
            record: { type: 'applications', id: ENTITY },
            applicationType: 'Reprocessing'
          },
          message: `${UPSTREAM} GET ${API}/applications returned an application type this page does not know`
        }
      ])
    })

    test.each([
      ['no application type', { applicationType: undefined }],
      ['an empty application type', { applicationType: '' }]
    ])(
      'a document with %s is a response it cannot show: banner, error log, no made-up type',
      async (_case, fields) => {
        serveApplication(fields)

        const { response, $ } = await get(APPLICATION_PAGE)

        expect(response.statusCode).toBe(200)
        expect(text($, '[data-testid="unavailable"]')).toBe(
          'Important Operator journey applications are unavailable right now. Try again later.'
        )
        expect($('[data-testid="core-details"]')).toHaveLength(0)
        expect(errorLogs(logs)).toEqual([
          expect.objectContaining({
            message: `${UPSTREAM} GET ${API}/applications/{id} returned a response it could not read`
          })
        ])
      }
    )

    test.each([
      [
        `/operator-journey/accreditation-applications/${ENTITY}`,
        `/operator-journey/applications/${ENTITY}`
      ],
      [
        `/operator-journey/accreditation-applications/${ENTITY}?version=2`,
        `/operator-journey/applications/${ENTITY}?version=2`
      ]
    ])(
      "a link made before the rename, %s, goes to the same record's page, %s (RA-824)",
      async (oldUrl, newUrl) => {
        const { response } = await get(oldUrl)

        expect(response.statusCode).toBe(302)
        expect(response.headers.location).toBe(newUrl)
        expect(viewAudits()).toEqual([])
      }
    )
  })

  describe('the Legacy vs model tab (RA-931)', () => {
    const VERSION = '6650f1c2a1b2c3d4e5f60b02'
    const LEGACY = '6716a3c09e4b2d1f8a5c7e30'
    const SIBLING = '6716a3c09e4b2d1f8a5c7e31'
    const CONFLICT = '6750a1b2c3d4e5f60718c001'
    const panel = '[data-testid="legacy-vs-model-panel"]'
    const askedBy = (requests) =>
      requests.map((request) => [...new URL(request.url).searchParams])

    // A versioned record's one version, and its document.
    function serveVersioned(type, fields) {
      useFakeOperatorJourney(`${API}/${type}/${ENTITY}/versions`, () =>
        versionsResponse([versionItem({ id: VERSION, status: 'Approved' })])
      )
      useFakeOperatorJourney(`${API}/${type}/${VERSION}`, () =>
        HttpResponse.json({
          _id: { $oid: VERSION },
          entityId: { $oid: ENTITY },
          version: 4,
          status: 'Approved',
          ...fields
        })
      )
    }

    const serveApplicationRecord = () =>
      serveVersioned('applications', {
        applicationType: 'Accreditation',
        applicationReference: 'AP27EA500500ABPL'
      })

    test("an application's tab compares it by its entity ID, its Legacy application's _id, and sits after Versions", async () => {
      serveApplicationRecord()
      const linked = useLinkedRecords({
        modelComparison: comparisonHolding([
          comparedApplication({
            applicationId: LEGACY,
            outcome: 'withDifferences',
            modelOnly: [
              unexplainedValue(),
              unexplainedValue('registration.country'),
              {
                ...unexplainedValue('registration.nation'),
                reason: 'SeededFromReEx',
                explained: true
              }
            ]
          }),
          comparedApplication({
            applicationId: SIBLING,
            conflicts: [{ id: CONFLICT, kind: 'DuplicateLiveApplications' }]
          })
        ])
      })

      const { response, $ } = await get(
        `/operator-journey/applications/${ENTITY}`
      )

      expect(response.statusCode).toBe(200)
      expect(askedBy(linked.modelComparison)).toEqual([
        [['applicationId', ENTITY]]
      ])
      expect(texts($, '.govuk-tabs__tab')).toEqual([
        'Current version',
        'Versions',
        'Legacy vs model'
      ])
      expect(
        $(`${panel} tbody tr`)
          .map((_i, tr) => [
            $(tr)
              .find('th, td')
              .map((_j, cell) => $(cell).text().replaceAll(/\s+/g, ' ').trim())
              .get()
          ])
          .get()
      ).toEqual([
        [
          `${LEGACY} Treated as newest`,
          'With differences',
          '2 unexplained',
          'None'
        ],
        [SIBLING, 'Matching', 'None', `Duplicate live applications ${CONFLICT}`]
      ])
      // A matching application's conflict is listed, linked to its page.
      expect(
        $(`${panel} [data-testid="legacy-vs-model-conflict"]`)
          .map((_i, a) => $(a).attr('href'))
          .get()
      ).toEqual([`/operator-journey/migration-conflicts/${CONFLICT}`])
      expect(text($, `${panel} caption`)).toContain(
        'approved first, then most recently updated'
      )
      expect(text($, `${panel} caption`)).not.toContain('newest first')
      expect($(`${panel} tbody th[scope="row"]`)).toHaveLength(2)
      expect(
        $(`${panel} [data-testid="legacy-vs-model-application"]`)
          .map((_i, a) => $(a).attr('href'))
          .get()
      ).toEqual([
        `/accreditation-applications/${LEGACY}`,
        `/accreditation-applications/${SIBLING}`
      ])
      expect(
        $('[data-testid="legacy-vs-model-unexplained"]').attr('class')
      ).toContain('govuk-tag--red')
      expect($('[data-testid="legacy-vs-model-all-as-expected"]')).toHaveLength(
        0
      )
      expect($('[data-testid="legacy-vs-model-full"]').attr('href')).toBe(
        `/legacy-vs-model?applicationId=${ENTITY}`
      )
    })

    test("a registration's tab compares it by its registration number, and says all is as expected when every application matches", async () => {
      serveVersioned('registrations', {
        registrationNumber: 'R25ER5001120018PL',
        material: 'Plastic'
      })
      const linked = useLinkedRecords({
        modelComparison: comparisonHolding([comparedApplication()])
      })

      const { $ } = await get(`/operator-journey/registrations/${ENTITY}`)

      expect(askedBy(linked.modelComparison)).toEqual([
        [['registrationNumber', 'R25ER5001120018PL']]
      ])
      expect(text($, '[data-testid="legacy-vs-model-all-as-expected"]')).toBe(
        'All as expected'
      )
      expect($('[data-testid="legacy-vs-model-full"]').attr('href')).toBe(
        '/legacy-vs-model?registrationNumber=R25ER5001120018PL'
      )
    })

    test.each([
      ['no registration number', undefined],
      ['a blank registration number', ' ']
    ])(
      'a registration with %s has no tab, and the comparison is not asked',
      async (_case, number) => {
        serveVersioned('registrations', {
          registrationNumber: number,
          material: 'Plastic'
        })
        const linked = useLinkedRecords()

        const { response, $ } = await get(
          `/operator-journey/registrations/${ENTITY}`
        )

        expect(response.statusCode).toBe(200)
        expect(texts($, '.govuk-tabs__tab')).toEqual([
          'Current version',
          'Versions'
        ])
        expect($(panel)).toHaveLength(0)
        expect(linked.modelComparison).toHaveLength(0)
      }
    )

    test("an organisation's tab compares it by its organisation number, and says when none were found", async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json(storedOrganisation())
      )
      const linked = useLinkedRecords()

      const { $ } = await get(`/operator-journey/organisations/${ORGANISATION}`)

      expect(askedBy(linked.modelComparison)).toEqual([
        [['organisationNumber', '500112']]
      ])
      expect(text($, '[data-testid="legacy-vs-model-none"]')).toBe(
        'No Legacy applications found.'
      )
      expect($('[data-testid="legacy-vs-model-all-as-expected"]')).toHaveLength(
        0
      )
    })

    test('an organisation with no organisation number has no tabs, and the comparison is not asked', async () => {
      useFakeOperatorJourney(`${API}/organisations/${ORGANISATION}`, () =>
        HttpResponse.json(storedOrganisation({ organisationNumber: undefined }))
      )
      const linked = useLinkedRecords()

      const { $ } = await get(`/operator-journey/organisations/${ORGANISATION}`)

      expect($('[data-testid="core-details"]')).toHaveLength(1)
      expect($('.govuk-tabs')).toHaveLength(0)
      expect(texts($, 'h2.govuk-heading-m')).toContain('Document')
      expect(linked.modelComparison).toHaveLength(0)
    })

    test("an accreditation's tab compares it by its approving application's _id, held as the document's applicationId", async () => {
      serve()
      const linked = useLinkedRecords({
        modelComparison: comparisonHolding([comparedApplication()])
      })

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(askedBy(linked.modelComparison)).toEqual([
        [['applicationId', APPLICATION]]
      ])
      expect(texts($, '.govuk-tabs__tab')).toEqual([
        'Current version',
        'Versions',
        'Legacy vs model'
      ])
      expect($('[data-testid="legacy-vs-model-full"]').attr('href')).toBe(
        `/legacy-vs-model?applicationId=${APPLICATION}`
      )
    })

    test('an accreditation approved without an application has no tab, and the comparison is not asked', async () => {
      serve({
        document: (item) =>
          HttpResponse.json({ ...documentOf(item), applicationId: undefined })
      })
      const linked = useLinkedRecords()

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(texts($, '.govuk-tabs__tab')).toEqual([
        'Current version',
        'Versions'
      ])
      expect(linked.modelComparison).toHaveLength(0)
    })

    test.each([
      ['notMigrated', {}],
      ['unreadable', { unreadableKind: 'LegacyInvalid' }]
    ])(
      'an application whose outcome is %s was not compared, so the tab says so rather than that nothing is unexplained',
      async (outcome, extra) => {
        serveApplicationRecord()
        useLinkedRecords({
          modelComparison: comparisonHolding([
            comparedApplication({ applicationId: LEGACY, outcome, ...extra })
          ])
        })

        const { $ } = await get(`/operator-journey/applications/${ENTITY}`)

        expect(text($, `${panel} tbody tr td:nth-child(3)`)).toBe(
          'Not compared'
        )
        expect($('[data-testid="legacy-vs-model-unexplained"]')).toHaveLength(0)
      }
    )

    test('a matching list with applications left out is not all as expected, and says how many were not compared', async () => {
      serveVersioned('registrations', {
        registrationNumber: 'R25ER5001120018PL',
        material: 'Plastic'
      })
      useLinkedRecords({
        modelComparison: comparisonHolding([comparedApplication()], {
          applicationsLeftOut: 3
        })
      })

      const { $ } = await get(`/operator-journey/registrations/${ENTITY}`)

      expect($('[data-testid="legacy-vs-model-all-as-expected"]')).toHaveLength(
        0
      )
      expect(text($, '[data-testid="legacy-vs-model-left-out"]')).toBe(
        '3 applications were found but not compared: a lookup compares at most 50 applications and stops at a time limit.'
      )
      expect(text($, `${panel} tbody tr td:nth-child(2)`)).toBe('Matching')
    })

    test('conflicts that could not be read say so in the tab, and the list is not all as expected', async () => {
      serveApplicationRecord()
      useLinkedRecords({
        modelComparison: comparisonHolding([
          comparedApplication({
            applicationId: LEGACY,
            conflictsUnreadableKind: 'MongoBsonInvalid'
          })
        ])
      })

      const { $ } = await get(`/operator-journey/applications/${ENTITY}`)

      expect(
        text($, '[data-testid="legacy-vs-model-conflicts-unreadable"]')
      ).toBe('Could not be read')
      expect($('[data-testid="legacy-vs-model-conflicts"]')).toHaveLength(0)
      expect($('[data-testid="legacy-vs-model-all-as-expected"]')).toHaveLength(
        0
      )
    })

    test('the unexplained count is the model-only values not explained, whatever their reason', async () => {
      serveApplicationRecord()
      useLinkedRecords({
        modelComparison: comparisonHolding([
          comparedApplication({
            applicationId: LEGACY,
            outcome: 'withDifferences',
            modelOnly: [
              // No source, but explained (a later change accounts for it).
              { ...unexplainedValue('registration.a'), explained: true },
              // Another reason, unexplained.
              {
                ...unexplainedValue('registration.b'),
                reason: 'DerivedFromFlag'
              }
            ]
          })
        ])
      })

      const { $ } = await get(`/operator-journey/applications/${ENTITY}`)

      expect(text($, '[data-testid="legacy-vs-model-unexplained"]')).toBe(
        '1 unexplained'
      )
    })

    test('only the first application of each registration group is tagged as treated as newest', async () => {
      serveApplicationRecord()
      const group = (registrationId, ids) => ({
        organisationId: '8f3b2c1a-6d4e-4f5a-9b7c-2e1d0a9f8c76',
        registrationId,
        applications: ids.map((applicationId) =>
          comparedApplication({ applicationId })
        )
      })
      useLinkedRecords({
        modelComparison: (request) => {
          const [[lookupBy, lookupValue]] = new URL(request.url).searchParams
          return HttpResponse.json({
            lookupBy,
            lookupValue,
            legacyState: 'current',
            applicationsLeftOut: 0,
            groups: [
              group(REGISTRATION, [LEGACY, SIBLING]),
              group(null, ['x1'])
            ]
          })
        }
      })

      const { $ } = await get(`/operator-journey/applications/${ENTITY}`)

      expect(
        $(`${panel} tbody tr`)
          .map(
            (_i, tr) =>
              $(tr).find('[data-testid="legacy-vs-model-newest"]').length
          )
          .get()
      ).toEqual([1, 0, 1])
      expect(texts($, '[data-testid="legacy-vs-model-newest"]')).toEqual([
        'Treated as newest',
        'Treated as newest'
      ])
    })

    test.each([
      ['frozen', 'Legacy writes are switched off in this environment'],
      ['notDualWritten', 'Dual write is switched off in this environment']
    ])(
      'when Legacy is %s, the tab warns that differences may be expected edits',
      async (legacyState, start) => {
        serveApplicationRecord()
        useLinkedRecords({
          modelComparison: comparisonHolding([comparedApplication()], {
            legacyState
          })
        })

        const { $ } = await get(`/operator-journey/applications/${ENTITY}`)

        const warning = text($, '[data-testid="legacy-vs-model-legacy-state"]')
        expect(warning).toContain(start)
        expect(warning).toContain('not migration problems')
      }
    )

    test('when Legacy is current, the tab says nothing about its state', async () => {
      serveApplicationRecord()
      useLinkedRecords({
        modelComparison: comparisonHolding([comparedApplication()])
      })

      const { $ } = await get(`/operator-journey/applications/${ENTITY}`)

      expect($('[data-testid="legacy-vs-model-legacy-state"]')).toHaveLength(0)
    })

    describe('when the comparison is slow', () => {
      const tabTimeout = config.get('backendApi.comparisonTabTimeoutMs')

      beforeEach(() => {
        config.set('backendApi.comparisonTabTimeoutMs', 20)
      })

      afterEach(() => {
        config.set('backendApi.comparisonTabTimeoutMs', tabTimeout)
      })

      test("is given less time than the backend's usual wait by default", () => {
        expect(tabTimeout).toBe(3000)
        expect(tabTimeout).toBeLessThan(config.get('backendApi.timeoutMs'))
      })

      test('the tab says it is unavailable, the rest of the page still shows with a 200, and the timeout is logged', async () => {
        serveApplicationRecord()
        useLinkedRecords({
          modelComparison: async () => {
            await delay(300)
            return HttpResponse.json({})
          }
        })

        const { response, $ } = await get(
          `/operator-journey/applications/${ENTITY}`
        )

        expect(response.statusCode).toBe(200)
        expect(text($, '[data-testid="legacy-vs-model-unavailable"]')).toBe(
          'The comparison with the domain model is unavailable right now. Try again later.'
        )
        expect($('[data-testid="unavailable"]')).toHaveLength(0)
        expect($('[data-testid="core-details"]')).toHaveLength(1)
        expect(errorLogs(logs).map(({ message }) => message)).toEqual([
          `${UPSTREAM} GET ${API}/model-comparisons timed out after 20ms`
        ])
      })
    })

    test.each([
      [
        'fails',
        () => HttpResponse.json({ code: 'boom' }, { status: 500 }),
        'The comparison with the domain model is unavailable right now. Try again later.',
        1
      ],
      [
        'is not switched on',
        () => HttpResponse.json({ code: 'domain_model_off' }, { status: 404 }),
        'The domain model is not switched on in this environment, so there is nothing to compare with.',
        0
      ]
    ])(
      'when the comparison %s, only the tab says so: the rest of the page still shows',
      async (_case, respond, message, errorCount) => {
        serveApplicationRecord()
        useLinkedRecords({ modelComparison: respond })

        const { response, $ } = await get(
          `/operator-journey/applications/${ENTITY}`
        )

        expect(response.statusCode).toBe(200)
        expect(text($, '[data-testid="legacy-vs-model-unavailable"]')).toBe(
          message
        )
        expect($('[data-testid="unavailable"]')).toHaveLength(0)
        expect($('[data-testid="core-details"]')).toHaveLength(1)
        expect(text($, '[data-testid="document"]')).toContain(
          'AP27EA500500ABPL'
        )
        expect($(`${panel} table`)).toHaveLength(0)
        expect($('[data-testid="legacy-vs-model-full"]').attr('href')).toBe(
          `/legacy-vs-model?applicationId=${ENTITY}`
        )
        expect(
          errorLogs(logs).filter(({ message: logged }) =>
            logged.includes('model-comparisons')
          )
        ).toHaveLength(errorCount)
      }
    )
  })
})
