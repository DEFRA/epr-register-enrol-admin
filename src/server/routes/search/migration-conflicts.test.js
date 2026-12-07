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
import { recordLogs } from '#/test-helpers/record-logs.js'
import { signIn, supportUser, useFakeEntra } from '#/test-helpers/fake-entra.js'
import {
  migrationConflictRow,
  migrationConflictsHolding,
  resultsPage,
  storedMigrationConflict,
  useFakeOperatorJourney
} from '#/test-helpers/fake-backend.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

// RA-823: finding the conflicts the Operator journey migration recorded, on
// the search page, as a user sees them.

const API = '/admin/operator-journey/migration-conflicts'
const SEARCH = '/search?type=migration-conflicts'

const KEPT = '6716a3c09e4b2d1f8a5c7e30'
const NOT_KEPT = '6716a3c09e4b2d1f8a5c7e31'
const REGISTRATION = '6650f1c2a1b2c3d4e5f60802'

// Three conflicts, the newest last, so the order shown is the backend's.
const orsConflict = storedMigrationConflict()
const duplicates = storedMigrationConflict({
  _id: { $oid: '6750a1b2c3d4e5f60718c002' },
  kind: 'DuplicateLiveApplications',
  reExRegistrationId: '',
  registrationId: undefined,
  orsId: undefined,
  winnerApplicationId: undefined,
  applicationIds: [{ $oid: NOT_KEPT }, { $oid: '6716a3c09e4b2d1f8a5c7e33' }],
  recordedAt: { $date: '2026-11-02T10:30:00Z' }
})
const renumbered = storedMigrationConflict({
  _id: { $oid: '6750a1b2c3d4e5f60718c003' },
  kind: 'InterimSiteRenumbered',
  reExRegistrationId: 'REX-REG-0077',
  orsId: 'ORS-0002',
  siteNumber: '004',
  winnerApplicationId: undefined,
  applicationIds: [{ $oid: KEPT }],
  recordedAt: { $date: '2026-11-03T14:05:00Z' }
})
const conflicts = [orsConflict, duplicates, renumbered]

const sentQuery = (request) => [...new URL(request.url).searchParams]
const text = ($, selector) => $(selector).text().replaceAll(/\s+/g, ' ').trim()
const tableRows = ($) =>
  $('[data-testid="results"] tbody tr')
    .map((_i, row) => [
      $(row)
        .find('td')
        .map((_j, cell) => $(cell).text().replaceAll(/\s+/g, ' ').trim())
        .get()
    ])
    .get()
const checked = ($, name) =>
  $(`input[name="${name}"]:checked`)
    .map((_i, input) => $(input).val())
    .get()
const labels = ($, name) =>
  $(`input[name="${name}"]`)
    .map((_i, input) => text($, `label[for="${input.attribs.id}"]`))
    .get()
const selectedTags = ($) =>
  $('[data-testid="selected-filters"] .app-filter-tag')
    .map((_i, tag) => text($, tag))
    .get()
const banner = ($) => text($, '[data-testid="unavailable"]')

describe('Searching migration conflicts', () => {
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
  })

  const errorLogs = () => logs.filter(({ level }) => level === 'error')

  const get = async (url) => {
    const response = await server.inject({ url, headers: { cookie } })
    return { response, $: cheerio.load(response.payload) }
  }

  const serve = (held = conflicts) =>
    useFakeOperatorJourney(API, migrationConflictsHolding(held))

  describe('choosing migration conflicts (AC01)', () => {
    test('"Migration conflicts" is a record type to choose', async () => {
      useFakeOperatorJourney('/admin/accreditation-applications', () =>
        resultsPage([])
      )

      const { $ } = await get('/search')

      expect(
        $('#type option')
          .map((_i, option) => $(option).text().trim())
          .get()
      ).toContain('Migration conflicts')
      expect($('#type option:contains("Migration conflicts")').val()).toBe(
        'migration-conflicts'
      )
    })

    test('shows the search box and the conflict kind filter, and with no search or filters lists every conflict', async () => {
      const requests = serve()

      const { response, $ } = await get(SEARCH)

      expect(response.statusCode).toBe(200)
      expect($('h1').text().trim()).toBe('Search migration conflicts')
      expect($('#type option:selected').text().trim()).toBe(
        'Migration conflicts'
      )
      expect(text($, 'label[for="q"]')).toBe('Search migration conflicts')
      expect(text($, '#q-hint')).toBe(
        'The exact conflict ID, ReEx registration ID, registration ID, application ID or ORS ID'
      )
      expect(labels($, 'searchFields')).toEqual([
        'ID',
        'ReEx registration ID',
        'Registration ID',
        'Application ID',
        'ORS ID'
      ])
      expect(text($, '#kind legend, [data-testid="filters"] legend')).toBe(
        'Conflict kind'
      )
      expect(labels($, 'kind')).toEqual([
        'Overseas site details differ',
        'Interim site details differ',
        'ORS ID missing',
        'Interim site renumbered',
        'Duplicate live applications',
        'Registration number differs',
        'Accreditation number missing',
        'Accreditation already exists',
        'ReEx details differ from accredited site',
        'Organisation or registration details differ',
        'Site approval dates differ',
        'Accreditation number differs'
      ])
      expect(sentQuery(requests[0])).toEqual([
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(tableRows($)).toHaveLength(3)
      expect(text($, '[data-testid="results-heading"]')).toBe(
        '3 migration conflicts'
      )
    })

    test('records the search in the audit, by its record type', async () => {
      serve()

      await get(`${SEARCH}&q=REX-REG-0042&kind=OrsDetailsDiffer`)

      expect(vi.mocked(audit)).toHaveBeenCalledWith({
        event: {
          category: 'search',
          action: 'search-operator-journey-migration-conflicts'
        },
        context: {
          q: 'REX-REG-0042',
          searchFields: [],
          kind: ['OrsDetailsDiffer'],
          page: 1
        },
        user: {
          id: supportUser.oid,
          email: supportUser.preferred_username
        }
      })
    })

    test('is refused to a user who is not signed in', async () => {
      const response = await server.inject({ url: SEARCH })

      expect(response.statusCode).toBe(302)
      expect(response.headers.location).toMatch(/^\/auth\/sign-in/)
    })
  })

  describe('searching by ID (AC02)', () => {
    test.each([
      ['a ReEx registration ID', 'REX-REG-0077', [renumbered]],
      ['a registration entity ID', REGISTRATION, [renumbered, orsConflict]],
      ['an application ID, kept or not', NOT_KEPT, [duplicates, orsConflict]],
      ['the kept application’s ID', KEPT, [renumbered, orsConflict]],
      ['an ORS ID', 'ORS-0001', [orsConflict]],
      ['a conflict ID', duplicates._id.$oid, [duplicates]]
    ])('finds every conflict that names %s', async (_what, q, expected) => {
      const requests = serve()

      const { $ } = await get(`${SEARCH}&q=${q}`)

      expect(sentQuery(requests[0])).toEqual([
        ['q', q],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(
        $('[data-testid="record-link"]')
          .map((_i, link) => $(link).attr('href'))
          .get()
      ).toEqual(
        expected.map(
          ({ _id }) => `/operator-journey/migration-conflicts/${_id.$oid}`
        )
      )
    })

    test('finds a conflict by an ID typed in capitals, as the backend matches an ObjectId whatever its case, but a ReEx registration or ORS ID only in its own case', async () => {
      const requests = serve()

      const capitals = await get(`${SEARCH}&q=${NOT_KEPT.toUpperCase()}`)
      const ors = await get(`${SEARCH}&q=ors-0001`)

      expect(sentQuery(requests[0])[0]).toEqual(['q', NOT_KEPT.toUpperCase()])
      expect(
        capitals
          .$('[data-testid="record-link"]')
          .map((_i, link) => capitals.$(link).attr('href'))
          .get()
      ).toEqual(
        [duplicates, orsConflict].map(
          ({ _id }) => `/operator-journey/migration-conflicts/${_id.$oid}`
        )
      )
      expect(text(ors.$, '[data-testid="no-results"]')).toBe('No records found')
    })

    test('searches only the fields ticked', async () => {
      const requests = serve()

      const { $ } = await get(
        `${SEARCH}&q=${NOT_KEPT}&searchFields=applicationId&searchFields=registrationId`
      )

      expect(sentQuery(requests[0])).toEqual([
        ['q', NOT_KEPT],
        ['searchFields', 'applicationId'],
        ['searchFields', 'registrationId'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(checked($, 'searchFields')).toEqual([
        'registrationId',
        'applicationId'
      ])
      expect(tableRows($)).toHaveLength(2)
    })
  })

  describe('filtering by kind (AC03)', () => {
    test('shows conflicts of any of the kinds selected', async () => {
      const requests = serve()

      const { $ } = await get(
        `${SEARCH}&kind=OrsDetailsDiffer&kind=InterimSiteRenumbered`
      )

      expect(sentQuery(requests[0])).toEqual([
        ['kind', 'OrsDetailsDiffer'],
        ['kind', 'InterimSiteRenumbered'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(tableRows($).map(([kind]) => kind)).toEqual([
        'Interim site renumbered',
        'Overseas site details differ'
      ])
      expect(checked($, 'kind')).toEqual([
        'OrsDetailsDiffer',
        'InterimSiteRenumbered'
      ])
      expect(selectedTags($)).toEqual([
        'Remove conflict kind Overseas site details differ',
        'Remove conflict kind Interim site renumbered'
      ])
    })

    test('a kind that is not one of the list is a form error, and the backend is not asked', async () => {
      const requests = serve()

      const { response, $ } = await get(`${SEARCH}&kind=SomethingElse`)

      expect(response.statusCode).toBe(400)
      expect(
        $('.govuk-error-summary__list a')
          .map((_i, link) => ({
            text: $(link).text().trim(),
            href: $(link).attr('href')
          }))
          .get()
      ).toEqual([{ text: 'Select conflict kind from the list', href: '#kind' }])
      expect(checked($, 'kind')).toEqual([])
      expect(requests).toHaveLength(0)
    })
  })

  describe('viewing results (AC04)', () => {
    test('each row shows the kind, ReEx registration ID, ORS ID, site number, number of applications and date recorded, most recent first', async () => {
      serve()

      const { $ } = await get(SEARCH)

      expect(text($, '.app-results-heading .govuk-hint')).toBe(
        'Most recently recorded first'
      )
      expect(
        $('[data-testid="results"] thead th')
          .map((_i, cell) => $(cell).text().trim())
          .get()
      ).toEqual([
        'Conflict kind',
        'ReEx registration ID',
        'ORS ID',
        'Site number',
        'Applications',
        'Recorded'
      ])
      expect(tableRows($)).toEqual([
        [
          'Interim site renumbered',
          'REX-REG-0077',
          'ORS-0002',
          '004',
          '1',
          '3 Nov 2026 14:05'
        ],
        [
          'Duplicate live applications',
          'Not held',
          'Not held',
          'Not held',
          '2',
          '2 Nov 2026 10:30'
        ],
        // The kept application counts as one concerned.
        [
          'Overseas site details differ',
          'REX-REG-0042',
          'ORS-0001',
          'Not held',
          '3',
          '1 Nov 2026 09:00'
        ]
      ])
    })

    test('each kind links to its conflict page', async () => {
      serve([orsConflict])

      const { $ } = await get(SEARCH)

      const link = $('[data-testid="record-link"]')
      expect(link.text().trim()).toBe('Overseas site details differ')
      expect(link.attr('href')).toBe(
        `/operator-journey/migration-conflicts/${orsConflict._id.$oid}`
      )
    })

    test('a kind the page does not know is shown as stored, and logged with the conflict’s id', async () => {
      useFakeOperatorJourney(API, () =>
        resultsPage([
          { ...migrationConflictRow(orsConflict), kind: 'BrandNewKind' }
        ])
      )

      const { $ } = await get(SEARCH)

      expect(tableRows($)[0][0]).toBe('BrandNewKind')
      expect(errorLogs()).toEqual([
        {
          level: 'error',
          fields: {
            record: {
              type: 'migration-conflicts',
              id: orsConflict._id.$oid
            },
            kind: 'BrandNewKind'
          },
          message: `epr-register-enrol-backend GET ${API} returned a conflict kind this page does not know`
        }
      ])
    })
  })

  describe('paging (AC06)', () => {
    test('shows 50 a page, the total, and links to the other pages with the same search', async () => {
      const many = Array.from({ length: 120 }, (_v, i) =>
        storedMigrationConflict({
          _id: { $oid: `6750a1b2c3d4e5f6071${String(i).padStart(5, '0')}` },
          recordedAt: {
            $date: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString()
          }
        })
      )
      const requests = serve(many)

      const { $ } = await get(`${SEARCH}&kind=OrsDetailsDiffer&page=2`)

      expect(sentQuery(requests[0])).toEqual([
        ['kind', 'OrsDetailsDiffer'],
        ['pageNumber', '2'],
        ['limit', '50']
      ])
      expect(tableRows($)).toHaveLength(50)
      expect(text($, '[data-testid="results-heading"]')).toBe(
        '120 migration conflicts'
      )
      expect(text($, '[data-testid="showing"]')).toBe(
        'Showing 51 to 100 of 120 conflicts'
      )
      const base = '/search?type=migration-conflicts&kind=OrsDetailsDiffer'
      expect($('.govuk-pagination__prev a').attr('href')).toBe(base)
      expect($('.govuk-pagination__next a').attr('href')).toBe(`${base}&page=3`)
    })

    test('one conflict is counted as one', async () => {
      serve([orsConflict])

      const { $ } = await get(SEARCH)

      expect(text($, '[data-testid="results-heading"]')).toBe(
        '1 migration conflict'
      )
      expect(text($, '[data-testid="showing"]')).toBe(
        'Showing 1 to 1 of 1 conflict'
      )
    })
  })

  test('says "No records found" when nothing matches (AC07)', async () => {
    serve()

    const { response, $ } = await get(`${SEARCH}&q=REX-REG-9999`)

    expect(response.statusCode).toBe(200)
    expect(text($, '[data-testid="no-results"]')).toBe('No records found')
    expect($('[data-testid="results"]')).toHaveLength(0)
  })

  test('the same URL opened anywhere shows the same record type, search, filters and page (AC08)', async () => {
    const requests = useFakeOperatorJourney(API, () =>
      resultsPage([migrationConflictRow(orsConflict)], {
        totalItems: 51,
        pageNumber: 2
      })
    )
    const url = `${SEARCH}&q=ORS-0001&searchFields=orsId&kind=OrsDetailsDiffer&kind=SeededDetailsDiffer&page=2`

    const { $ } = await get(url)

    expect($('#type option:selected').val()).toBe('migration-conflicts')
    expect($('#q').val()).toBe('ORS-0001')
    expect(checked($, 'searchFields')).toEqual(['orsId'])
    expect(checked($, 'kind')).toEqual([
      'OrsDetailsDiffer',
      'SeededDetailsDiffer'
    ])
    expect(sentQuery(requests[0])).toEqual([
      ['q', 'ORS-0001'],
      ['searchFields', 'orsId'],
      ['kind', 'OrsDetailsDiffer'],
      ['kind', 'SeededDetailsDiffer'],
      ['pageNumber', '2'],
      ['limit', '50']
    ])
    expect(text($, '[data-testid="showing"]')).toBe(
      'Showing 51 to 51 of 51 conflicts'
    )
    expect($('.govuk-pagination__prev a').attr('href')).toBe(
      '/search?type=migration-conflicts&q=ORS-0001&searchFields=orsId&kind=OrsDetailsDiffer&kind=SeededDetailsDiffer'
    )
  })

  describe('when the backend fails', () => {
    test('a 503 query timeout keeps the search on the page with a banner, and logs an error naming the backend', async () => {
      useFakeOperatorJourney(API, () =>
        HttpResponse.json(
          { code: 'query_timeout', detail: 'Stopped' },
          { status: 503 }
        )
      )

      const { response, $ } = await get(`${SEARCH}&kind=OrsIdMissing`)

      expect(response.statusCode).toBe(200)
      expect(banner($)).toBe(
        'Important Migration conflicts are unavailable right now. Try again later.'
      )
      expect(checked($, 'kind')).toEqual(['OrsIdMissing'])
      expect($('[data-testid="results-heading"]')).toHaveLength(0)
      expect(response.payload).not.toContain('query_timeout')
      expect(errorLogs()).toEqual([
        {
          level: 'error',
          fields: {
            http: { response: { status_code: 503 } },
            error: { code: 'query_timeout' }
          },
          message: `epr-register-enrol-backend GET ${API} returned 503`
        }
      ])
    })

    test('a 500 shows the banner and logs the error', async () => {
      useFakeOperatorJourney(API, () => new HttpResponse(null, { status: 500 }))

      const { $ } = await get(SEARCH)

      expect(banner($)).toBe(
        'Important Migration conflicts are unavailable right now. Try again later.'
      )
      expect(errorLogs()).toHaveLength(1)
    })

    // Every value the page reads from a row, missing, and the ones that
    // must hold text, empty.
    const row = migrationConflictRow(orsConflict)
    test.each([
      ['id', { id: undefined }],
      ['kind', { kind: undefined }],
      ['an empty kind', { kind: '' }],
      ['reExRegistrationId', { reExRegistrationId: undefined }],
      ['orsId', { orsId: undefined }],
      ['siteNumber', { siteNumber: undefined }],
      ['applicationCount', { applicationCount: undefined }],
      ['recordedAt', { recordedAt: undefined }],
      ['a recordedAt that is not a date', { recordedAt: 'yesterday' }]
    ])(
      'a row with no %s is a response it cannot read: banner, error log, no made-up row',
      async (_what, overrides) => {
        useFakeOperatorJourney(API, () =>
          resultsPage([{ ...row, ...overrides }])
        )

        const { response, $ } = await get(SEARCH)

        expect(response.statusCode).toBe(200)
        expect(banner($)).toBe(
          'Important Migration conflicts are unavailable right now. Try again later.'
        )
        expect($('[data-testid="results"]')).toHaveLength(0)
        expect(errorLogs()).toEqual([
          {
            level: 'error',
            fields: { http: { response: { status_code: 200 } } },
            message: `epr-register-enrol-backend GET ${API} returned a response it could not read`
          }
        ])
      }
    )
  })
})
