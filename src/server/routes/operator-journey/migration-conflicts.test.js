import * as cheerio from 'cheerio'
import { audit } from '@defra/cdp-auditing'
import { HttpResponse } from 'msw'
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
import { MOST_LOOKUPS_PER_LIST } from '#/server/common/helpers/linked-records.js'
import { recordLogs } from '#/test-helpers/record-logs.js'
import { signIn, supportUser, useFakeEntra } from '#/test-helpers/fake-entra.js'
import {
  legacyHolding,
  migrationConflictHolding,
  migrationConflictsHolding,
  resultsPage,
  storedApplication,
  storedMigrationConflict,
  useFakeOperatorJourney,
  useLinkedRecords
} from '#/test-helpers/fake-backend.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

// RA-823: a migration conflict's page, as a user sees it: what the stored
// conflict holds, its registration and applications linked to their record
// pages (RA-754), the kept application marked as kept (AC05).

const API = '/admin/operator-journey'
const CONFLICT_API = `${API}/migration-conflicts`

const CONFLICT = '6750a1b2c3d4e5f60718c001'
const PAGE = `/operator-journey/migration-conflicts/${CONFLICT}`
const REGISTRATION = '6650f1c2a1b2c3d4e5f60802'
const KEPT = '6716a3c09e4b2d1f8a5c7e30'
const NOT_KEPT = '6716a3c09e4b2d1f8a5c7e31'
// An application the migration never wrote: no record has it.
const NEVER_WRITTEN = '6716a3c09e4b2d1f8a5c7e32'

const organisation = {
  id: '6650f1c2a1b2c3d4e5f60718',
  name: 'Harbourside Plastics Ltd',
  number: 500112
}
const row = (id, fields) => ({
  id,
  status: 'Approved',
  organisation,
  updatedAt: '2026-11-20T09:14:03.123Z',
  ...fields
})

// The Operator journey records the conflict names, as their searches by id
// find them (q={id}&searchFields=id).
const records = {
  registrations: [
    row(REGISTRATION, { registrationNumber: 'R25ER5001120018PL' })
  ],
  applications: [
    row(KEPT, {
      applicationReference: 'AP27EA500500ABPL',
      applicationType: 'Accreditation'
    }),
    row(NOT_KEPT, {
      applicationReference: 'AP27EA500500ACPL',
      applicationType: 'Accreditation'
    })
  ]
}
const byId = (request) => {
  const url = new URL(request.url)
  const type = url.pathname.split('/').at(-1)
  const q = url.searchParams.get('q')
  return resultsPage((records[type] ?? []).filter(({ id }) => id === q))
}

const text = ($, selector) => $(selector).text().replaceAll(/\s+/g, ' ').trim()
const errorLogs = (logs) => logs.filter(({ level }) => level === 'error')
const warnLogs = (logs) =>
  logs.filter(({ level }) => level === 'warn').map(({ message }) => message)
const coreDetails = ($) =>
  $('[data-testid="core-details"] dt')
    .map((_i, dt) => {
      const dd = $(dt).next('dd').clone()
      dd.find('button').remove()
      return [[$(dt).text().trim(), dd.text().replaceAll(/\s+/g, ' ').trim()]]
    })
    .get()
// The Linked records panel as a user reads it: each kind of record, and its
// records one after another.
const squash = (node) => node.text().replaceAll(/\s+/g, ' ').trim()
const panel = ($) =>
  $('[data-testid="linked-records-row"]')
    .map((_i, item) => {
      const entries = $(item).find('dd li')
      const shown = entries.length
        ? entries
            .map((_j, entry) => squash($(entry)))
            .get()
            .join(' ')
        : squash($(item).find('dd'))
      return [[squash($(item).find('dt')), shown]]
    })
    .get()
const linksIn = ($, selector) =>
  $(`${selector} a`)
    .map((_i, link) => [[$(link).text(), $(link).attr('href')]])
    .get()
const viewAudits = () =>
  vi
    .mocked(audit)
    .mock.calls.map(([event]) => event)
    .filter((event) => event.event.action === 'view-operator-journey-record')

const UNAVAILABLE =
  'Important Operator journey migration conflicts are unavailable right now. Try again later.'

describe('Viewing a migration conflict', () => {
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

  let linked
  beforeEach(() => {
    logs.length = 0
    vi.mocked(audit).mockClear()
    linked = useLinkedRecords({
      operatorJourney: byId,
      legacy: legacyHolding(
        storedApplication({
          _id: { $oid: KEPT },
          applicationReference: 'AP27EA500500ABPL'
        }),
        storedApplication({
          _id: { $oid: NOT_KEPT },
          applicationReference: 'AP27EA500500ACPL'
        })
      )
    })
  })

  const get = async (url) => {
    const response = await server.inject({ url, headers: { cookie } })
    return { response, $: cheerio.load(response.payload) }
  }

  const serve = (conflict = storedMigrationConflict()) =>
    useFakeOperatorJourney(
      `${CONFLICT_API}/:id`,
      migrationConflictHolding(conflict)
    )

  test('a search row opens its conflict page, which shows what the stored conflict holds, never cached', async () => {
    const conflict = storedMigrationConflict({
      applicationIds: [{ $oid: NOT_KEPT }, { $oid: NEVER_WRITTEN }]
    })
    useFakeOperatorJourney(CONFLICT_API, migrationConflictsHolding([conflict]))
    serve(conflict)

    const search = await get('/search?type=migration-conflicts')
    const href = search.$('[data-testid="record-link"]').attr('href')
    const { response, $ } = await get(href)

    expect(href).toBe(PAGE)
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(text($, 'h1')).toBe('Overseas site details differ')
    expect(text($, '[data-testid="record-caption"]')).toBe(
      'Operator journey · migration conflict'
    )
    expect(text($, '.govuk-breadcrumbs')).toBe(
      'Search Overseas site details differ'
    )
    expect(coreDetails($)).toEqual([
      ['Conflict kind', 'Overseas site details differ'],
      ['ID', CONFLICT],
      ['ReEx registration ID', 'REX-REG-0042'],
      ['ORS ID', 'ORS-0001'],
      ['Site number', 'None'],
      ['Recorded', '1 Nov 2026, 09:00']
    ])
    // Not versioned: one document per conflict.
    expect($('.govuk-tabs')).toHaveLength(0)
    expect(text($, '[data-testid="document"]')).toContain(
      '"kind": "OrsDetailsDiffer"'
    )
    expect(errorLogs(logs)).toEqual([])
    expect(viewAudits()).toEqual([
      {
        event: { category: 'record', action: 'view-operator-journey-record' },
        context: {
          recordType: 'migration-conflicts',
          id: CONFLICT,
          outcome: 'found'
        },
        user: {
          id: supportUser.oid,
          email: supportUser.preferred_username
        }
      }
    ])
  })

  test('a direct link with the id in capitals opens the same conflict, under the lower-case id', async () => {
    const requests = serve()

    const { response, $ } = await get(
      `/operator-journey/migration-conflicts/${CONFLICT.toUpperCase()}`
    )

    expect(response.statusCode).toBe(200)
    expect(text($, 'h1')).toBe('Overseas site details differ')
    expect(coreDetails($)[1]).toEqual(['ID', CONFLICT])
    expect(new URL(requests[0].url).pathname).toBe(
      `${CONFLICT_API}/${CONFLICT}`
    )
  })

  describe('following a conflict to its records (AC05)', () => {
    test('links its registration and each application to its record page, and marks the kept application as kept', async () => {
      serve(
        storedMigrationConflict({
          applicationIds: [{ $oid: NOT_KEPT }, { $oid: NEVER_WRITTEN }]
        })
      )

      const { $ } = await get(PAGE)

      expect(panel($)).toEqual([
        ['Registration', 'R25ER5001120018PL'],
        ['Kept application', 'AP27EA500500ABPL'],
        ['Kept application (Legacy)', 'AP27EA500500ABPL'],
        [
          'Applications concerned',
          `AP27EA500500ACPL ${NEVER_WRITTEN} Not found`
        ],
        [
          'Applications concerned (Legacy)',
          `AP27EA500500ACPL ${NEVER_WRITTEN} Not found`
        ]
      ])
      expect(linksIn($, '[data-testid="linked-records"]')).toEqual([
        [
          'R25ER5001120018PL',
          `/operator-journey/registrations/${REGISTRATION}`
        ],
        ['AP27EA500500ABPL', `/operator-journey/applications/${KEPT}`],
        ['AP27EA500500ABPL', '/accreditation-applications/AP27EA500500ABPL'],
        ['AP27EA500500ACPL', `/operator-journey/applications/${NOT_KEPT}`],
        ['AP27EA500500ACPL', '/accreditation-applications/AP27EA500500ACPL']
      ])
      // The ids in the document link to the same pages.
      expect(linksIn($, '[data-testid="document"]')).toEqual([
        [
          `ObjectId("${REGISTRATION}")`,
          `/operator-journey/registrations/${REGISTRATION}`
        ],
        [`ObjectId("${KEPT}")`, `/operator-journey/applications/${KEPT}`],
        [
          `ObjectId("${NOT_KEPT}")`,
          `/operator-journey/applications/${NOT_KEPT}`
        ]
      ])
      expect(text($, '[data-testid="document"] .app-document__not-found')).toBe(
        'Not found'
      )
      expect($('[data-testid="unavailable"]')).toHaveLength(0)
    })

    test('a kept application that applicationIds names too is listed once, as kept', async () => {
      serve(
        storedMigrationConflict({
          applicationIds: [{ $oid: KEPT }, { $oid: NOT_KEPT }]
        })
      )

      const { $ } = await get(PAGE)

      expect(panel($).slice(1)).toEqual([
        ['Kept application', 'AP27EA500500ABPL'],
        ['Kept application (Legacy)', 'AP27EA500500ABPL'],
        ['Applications concerned', 'AP27EA500500ACPL'],
        ['Applications concerned (Legacy)', 'AP27EA500500ACPL']
      ])
      // The document still links every id it holds.
      expect(
        linksIn($, '[data-testid="document"]').filter(
          ([, href]) => href === `/operator-journey/applications/${KEPT}`
        )
      ).toHaveLength(2)
    })

    // RA-000: a list longer than MOST_LOOKUPS_PER_LIST is looked up as far
    // as that only, in the panel and the document alike.
    test('looks up the first MOST_LOOKUPS_PER_LIST applications it names besides the kept one, in the panel and the document alike, links the kept one wherever it is, and says so', async () => {
      const count = MOST_LOOKUPS_PER_LIST + 1
      const ids = Array.from(
        { length: count },
        (_v, i) => `6716a3c09e4b2d1f8a5c7f${String(i).padStart(2, '0')}`
      )
      const reference = (id) => `AP27EA5005${id.slice(-2)}PL`
      const held = [KEPT, ...ids]
      const requests = useLinkedRecords({
        // Its registration as the other tests find it; its applications.
        operatorJourney: (request) =>
          new URL(request.url).pathname.endsWith('/applications')
            ? resultsPage(
                held
                  .filter(
                    (id) => id === new URL(request.url).searchParams.get('q')
                  )
                  .map((id) =>
                    row(id, {
                      applicationReference: reference(id),
                      applicationType: 'Accreditation'
                    })
                  )
              )
            : byId(request),
        legacy: legacyHolding(
          ...held.map((id) =>
            storedApplication({
              _id: { $oid: id },
              applicationReference: reference(id)
            })
          )
        )
      })
      // The kept application among the first ones it names.
      serve(
        storedMigrationConflict({
          applicationIds: [...ids.slice(0, 5), KEPT, ...ids.slice(5)].map(
            (id) => ({ $oid: id })
          )
        })
      )

      const { $ } = await get(PAGE)

      const firstOnes = ids.slice(0, MOST_LOOKUPS_PER_LIST)
      const looked = [KEPT, ...firstOnes].toSorted()
      expect(
        requests.operatorJourney
          .map((request) => new URL(request.url))
          .filter(({ pathname }) => pathname.endsWith('/applications'))
          .map(({ searchParams }) => searchParams.get('q'))
          .toSorted()
      ).toEqual(looked)
      expect(
        requests.legacy
          .map((request) => new URL(request.url).pathname.split('/').at(-1))
          .toSorted()
      ).toEqual(looked)
      const shown = firstOnes.map(reference).join(' ')
      expect(panel($).slice(3)).toEqual([
        ['Applications concerned', shown],
        ['Applications concerned (Legacy)', shown]
      ])
      const cut = `${count} records, showing the first ${MOST_LOOKUPS_PER_LIST}`
      expect(
        $('[data-testid="linked-records-more"]')
          .map((_i, more) => squash($(more)))
          .get()
      ).toEqual([cut, cut])
      // The document links the same applications as the panel, the kept one
      // in both places it holds it, and leaves the last as text.
      const applicationHref = (id) => `/operator-journey/applications/${id}`
      const applicationLinks = (selector) =>
        linksIn($, selector)
          .map(([, href]) => href)
          .filter((href) => href.startsWith('/operator-journey/applications/'))
      expect(applicationLinks('[data-testid="document"]')).toEqual(
        [KEPT, ...ids.slice(0, 5), KEPT, ...ids.slice(5, -1)].map(
          applicationHref
        )
      )
      expect(
        new Set(applicationLinks('[data-testid="linked-records"]'))
      ).toEqual(new Set([KEPT, ...firstOnes].map(applicationHref)))
      expect(text($, '[data-testid="document"]')).toContain(
        `ObjectId("${ids.at(-1)}")`
      )
      expect(
        $('[data-testid="document"] .app-document__not-found')
      ).toHaveLength(0)
      expect($('[data-testid="unavailable"]')).toHaveLength(0)
      const listCut = (list) =>
        `Linked records: ${list} has ${count} records to look up for one record; looked up the first ${MOST_LOOKUPS_PER_LIST} only`
      expect(warnLogs(logs)).toEqual([
        listCut('Applications concerned'),
        listCut('Applications concerned (Legacy)')
      ])
    })

    test('a conflict that names no registration or kept application says None for them, and asks for neither', async () => {
      serve(
        storedMigrationConflict({
          kind: 'DuplicateLiveApplications',
          reExRegistrationId: '',
          registrationId: undefined,
          orsId: undefined,
          winnerApplicationId: undefined,
          applicationIds: [{ $oid: NOT_KEPT }]
        })
      )

      const { $ } = await get(PAGE)

      expect(text($, 'h1')).toBe('Duplicate live applications')
      expect(coreDetails($).slice(2, 5)).toEqual([
        ['ReEx registration ID', 'None'],
        ['ORS ID', 'None'],
        ['Site number', 'None']
      ])
      expect(panel($).slice(0, 4)).toEqual([
        ['Registration', 'None'],
        ['Kept application', 'None'],
        ['Kept application (Legacy)', 'None'],
        ['Applications concerned', 'AP27EA500500ACPL']
      ])
      expect(
        linked.operatorJourney.map((request) =>
          new URL(request.url).searchParams.get('q')
        )
      ).toEqual([NOT_KEPT])
    })

    test('a record that cannot be looked up says Unavailable, names it in a banner, and logs the failure', async () => {
      useLinkedRecords({
        operatorJourney: (request) =>
          new URL(request.url).pathname.endsWith('/registrations')
            ? HttpResponse.json({ code: 'query_timeout' }, { status: 503 })
            : byId(request)
      })
      serve(storedMigrationConflict({ applicationIds: [] }))

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(panel($)[0]).toEqual(['Registration', 'Unavailable'])
      expect(text($, '[data-testid="unavailable"]')).toBe(
        'Important Some linked records are unavailable right now, so they are not shown. Try again later.'
      )
      expect(errorLogs(logs).map(({ message }) => message)).toContain(
        `epr-register-enrol-backend GET ${API}/registrations returned 503`
      )
    })
  })

  test('nothing in a conflict is masked: it holds no personal data', async () => {
    serve(storedMigrationConflict({ siteNumber: '004' }))

    const { $ } = await get(PAGE)

    const document = text($, '[data-testid="document"]')
    expect(document).toContain('"reExRegistrationId": "REX-REG-0042"')
    expect(document).toContain('"orsId": "ORS-0001"')
    expect(document).toContain('"siteNumber": "004"')
    expect(coreDetails($)[4]).toEqual(['Site number', '004'])
  })

  test('a kind the page does not know is shown as stored, and logged once with the conflict’s id', async () => {
    serve(storedMigrationConflict({ kind: 'BrandNewKind' }))

    const { $ } = await get(PAGE)

    expect(text($, 'h1')).toBe('BrandNewKind')
    expect(coreDetails($)[0]).toEqual(['Conflict kind', 'BrandNewKind'])
    expect(errorLogs(logs)).toEqual([
      {
        level: 'error',
        fields: {
          record: { type: 'migration-conflicts', id: CONFLICT },
          kind: 'BrandNewKind'
        },
        message: `epr-register-enrol-backend GET ${CONFLICT_API}/{id} returned a conflict kind this page does not know`
      }
    ])
  })

  describe('a conflict that is not there', () => {
    test('is not found when the backend has no conflict with that id', async () => {
      useFakeOperatorJourney(`${CONFLICT_API}/:id`, migrationConflictHolding())

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(404)
      expect(text($, 'h1')).toBe('Record not found')
      expect(viewAudits()[0].context).toEqual({
        recordType: 'migration-conflicts',
        id: CONFLICT,
        outcome: 'not-found'
      })
    })

    test('is not found, without asking the backend, for an id that could not be one', async () => {
      const requests = serve()

      const { response, $ } = await get(
        '/operator-journey/migration-conflicts/not-a-conflict-id'
      )

      expect(response.statusCode).toBe(404)
      expect(text($, 'h1')).toBe('Record not found')
      expect(requests).toHaveLength(0)
    })

    test('has no versions to ask for', async () => {
      const requests = serve()

      const { response, $ } = await get(`${PAGE}?version=1`)

      expect(response.statusCode).toBe(404)
      expect(text($, 'h1')).toBe('Version not found')
      expect(requests).toHaveLength(0)
    })
  })

  describe('when the backend fails', () => {
    test('a 503 query timeout keeps the user on the page with a banner, audits it and logs the failure naming the backend', async () => {
      useFakeOperatorJourney(`${CONFLICT_API}/:id`, () =>
        HttpResponse.json({ code: 'query_timeout' }, { status: 503 })
      )

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(text($, '[data-testid="unavailable"]')).toBe(UNAVAILABLE)
      expect(text($, 'h1')).toBe(CONFLICT)
      expect(response.payload).not.toContain('query_timeout')
      expect(errorLogs(logs)).toEqual([
        {
          level: 'error',
          fields: {
            http: { response: { status_code: 503 } },
            error: { code: 'query_timeout' }
          },
          message: `epr-register-enrol-backend GET ${CONFLICT_API}/{id} returned 503`
        }
      ])
      expect(viewAudits()[0].context.outcome).toBe('unavailable')
    })

    // Every value the page reads from the stored conflict, missing or not
    // what the contract says it is.
    test.each([
      ['no kind', { kind: undefined }],
      ['no ReEx registration ID', { reExRegistrationId: undefined }],
      ['no applicationIds', { applicationIds: undefined }],
      ['no recordedAt', { recordedAt: undefined }],
      ['a recordedAt that is not a date', { recordedAt: { $date: 'soon' } }],
      ['a registrationId that is not an ObjectId', { registrationId: 'x' }],
      ['a null winnerApplicationId', { winnerApplicationId: null }]
    ])(
      'a stored conflict with %s is a response it cannot read: banner, error log, nothing made up',
      async (_what, overrides) => {
        serve(storedMigrationConflict(overrides))

        const { response, $ } = await get(PAGE)

        expect(response.statusCode).toBe(200)
        expect(text($, '[data-testid="unavailable"]')).toBe(UNAVAILABLE)
        expect($('[data-testid="core-details"]')).toHaveLength(0)
        expect(errorLogs(logs)).toEqual([
          {
            level: 'error',
            fields: { http: { response: { status_code: 200 } } },
            message: `epr-register-enrol-backend GET ${CONFLICT_API}/{id} returned a response it could not read`
          }
        ])
      }
    )
  })
})
