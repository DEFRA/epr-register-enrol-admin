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

import { accreditationYears } from '#/server/common/helpers/accreditation-years.js'
import { createServer } from '#/server/server.js'
import { recordLogs } from '#/test-helpers/record-logs.js'
import { signIn, supportUser, useFakeEntra } from '#/test-helpers/fake-entra.js'
import {
  operatorJourneyAccreditation,
  resultsPage,
  useFakeBackend,
  useFakeOperatorJourney
} from '#/test-helpers/fake-backend.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const API = '/admin/operator-journey'
const COUNTRIES = `${API}/overseas-site-countries`

const organisation = {
  id: '6650f1c2a1b2c3d4e5f60718',
  name: 'Harbourside Plastics Ltd',
  number: 500112
}

// One item of each type, as the backend's RA-753 contract gives them.
const items = {
  accreditations: operatorJourneyAccreditation,
  applications: (overrides = {}) => ({
    id: '6650f1c2a1b2c3d4e5f60901',
    applicationType: 'Accreditation',
    applicationReference: 'AP27EA500500ABPL',
    accreditationNumber: 'A27ER5001120018PL',
    status: 'DulyMade',
    year: 2027,
    registrationId: '6650f1c2a1b2c3d4e5f60802',
    registrationNumber: 'R25ER5001120018PL',
    material: 'Plastic',
    nation: 'England',
    organisation,
    updatedAt: '2026-11-20T09:14:03.123Z',
    ...overrides
  }),
  registrations: (overrides = {}) => ({
    id: '6650f1c2a1b2c3d4e5f60802',
    registrationNumber: 'R25ER5001120018PL',
    status: 'Created',
    material: 'Plastic',
    nation: 'England',
    wasteProcessingType: 'Reprocessor',
    organisation,
    updatedAt: '2026-11-20T09:14:03.123Z',
    ...overrides
  }),
  organisations: (overrides = {}) => ({
    id: '6650f1c2a1b2c3d4e5f60718',
    organisation,
    registrationCount: 2,
    updatedAt: '2026-11-20T09:14:03.123Z',
    ...overrides
  }),
  'overseas-sites': (overrides = {}) => ({
    id: '6650f1c2a1b2c3d4e5f60a01',
    orsId: 'ORS-0001',
    siteName: 'Rotterdam Polymer Works',
    country: 'Netherlands',
    status: 'Active',
    registrationId: '6650f1c2a1b2c3d4e5f60802',
    registrationNumber: 'R25EX5001120018PL',
    organisation,
    updatedAt: '2026-11-20T09:14:03.123Z',
    ...overrides
  })
}

const searchAudits = () =>
  vi
    .mocked(audit)
    .mock.calls.map(([event]) => event)
    .filter((event) =>
      event.event.action.startsWith('search-operator-journey-')
    )

const sentQuery = (request) => [...new URL(request.url).searchParams]

const text = ($, selector) => $(selector).text().replaceAll(/\s+/g, ' ').trim()

const checked = ($, name) =>
  $(`input[name="${name}"]:checked`)
    .map((_i, input) => $(input).val())
    .get()

const labels = ($, name) =>
  $(`input[name="${name}"]`)
    .map((_i, input) => text($, `label[for="${input.attribs.id}"]`))
    .get()

const tableHeadings = ($) =>
  $('[data-testid="results"] thead th')
    .map((_i, cell) => $(cell).text().trim())
    .get()

const tableRows = ($) =>
  $('[data-testid="results"] tbody tr')
    .map((_i, row) => [
      $(row)
        .find('td')
        .map((_j, cell) => $(cell).text().replaceAll(/\s+/g, ' ').trim())
        .get()
    ])
    .get()

const selectedTags = ($) =>
  $('[data-testid="selected-filters"] .app-filter-tag')
    .map((_i, tag) => ({
      text: $(tag).text().replaceAll(/\s+/g, ' ').trim(),
      href: $(tag).attr('href')
    }))
    .get()

const errorSummary = ($) =>
  $('.govuk-error-summary__list a, .govuk-error-summary__list li:not(:has(a))')
    .map((_i, entry) => ({
      text: $(entry).text().trim(),
      href: $(entry).attr('href')
    }))
    .get()

const banner = ($) => text($, '[data-testid="unavailable"]')

describe('Searching Operator journey records', () => {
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

  const get = async (url) => {
    const response = await server.inject({ url, headers: { cookie } })
    return { response, $: cheerio.load(response.payload) }
  }

  const errorLogs = () => logs.filter(({ level }) => level === 'error')

  const serveCountries = (countries = ['Germany', 'Netherlands']) =>
    useFakeOperatorJourney(COUNTRIES, () =>
      HttpResponse.json({ items: countries })
    )

  describe('the record type choice (AC01, AC02)', () => {
    test('offers the Legacy applications, the five Operator journey record types, migration conflicts and payments', async () => {
      useFakeOperatorJourney(`${API}/registrations`, () => resultsPage([]))

      const { response, $ } = await get('/search?type=registrations')

      expect(response.statusCode).toBe(200)
      expect(text($, 'title')).toBe(
        'Search Operator journey registrations | RREPW Reg-Accred GOV.UK'
      )
      expect($('h1').text()).toBe('Search Operator journey registrations')
      expect(text($, 'label[for="type"]')).toBe('Record type')
      expect(
        $('#type option')
          .map((_i, option) => ({
            value: $(option).val(),
            text: $(option).text().trim()
          }))
          .get()
      ).toEqual([
        {
          value: 'legacy-accreditation-applications',
          text: 'Legacy: accreditation applications'
        },
        { value: 'accreditations', text: 'Operator journey: accreditations' },
        {
          value: 'applications',
          text: 'Operator journey: applications'
        },
        { value: 'registrations', text: 'Operator journey: registrations' },
        { value: 'organisations', text: 'Operator journey: organisations' },
        {
          value: 'overseas-sites',
          text: 'Operator journey: overseas reprocessing sites'
        },
        { value: 'migration-conflicts', text: 'Migration conflicts' },
        { value: 'payments', text: 'Payments' }
      ])
      expect($('#type option:selected').val()).toBe('registrations')
      expect($('[data-testid="type-form"]').attr('method')).toBe('get')
      expect($('[data-testid="type-form"]').attr('action')).toBe('/search')
    })

    test.each([
      ['no type', '/search'],
      ['an empty type', '/search?type='],
      ['the Legacy type', '/search?type=legacy-accreditation-applications']
    ])(
      "with %s, searches the Legacy applications, so links made before the choice keep working (Tom's decision)",
      async (_case, url) => {
        const requests = useFakeBackend(() => resultsPage([]))

        const { response, $ } = await get(url)

        expect(response.statusCode).toBe(200)
        expect($('h1').text()).toBe('Search accreditation applications')
        expect($('#type option:selected').val()).toBe(
          'legacy-accreditation-applications'
        )
        expect(
          $('[data-testid="search-form"] input[name="type"]')
        ).toHaveLength(0)
        expect(requests).toHaveLength(1)
        expect(
          vi.mocked(audit).mock.calls.map(([event]) => event.event.action)
        ).toEqual(['search-legacy-accreditation-applications'])
      }
    )
  })

  describe("each record type's search box and filters (AC01, AC07)", () => {
    const years = accreditationYears().map(String)

    test.each([
      {
        type: 'accreditations',
        searchIn: [
          'ID',
          'Accreditation number',
          'Registration number',
          'Organisation number',
          'Organisation name'
        ],
        hint: 'The exact ID, or all or part of accreditation number, registration number, organisation number or organisation name',
        filters: {
          status: ['Approved', 'Suspended', 'Cancelled'],
          year: years,
          tonnageBand: [
            'Up to 500 tonnes',
            'Up to 5,000 tonnes',
            'Up to 10,000 tonnes',
            'Over 10,000 tonnes'
          ]
        },
        legends: 'Status Year Tonnage band'
      },
      {
        type: 'applications',
        searchIn: [
          'ID',
          'Application reference',
          'Accreditation number',
          'Registration number',
          'Organisation number',
          'Organisation name'
        ],
        hint: 'The exact ID, or all or part of application reference, accreditation number, registration number, organisation number or organisation name',
        filters: {
          applicationType: [
            'Accreditation',
            'ORS change',
            'Tonnage change',
            'New registration',
            'Annual charge'
          ],
          status: [
            'Saved',
            'Started',
            'Submitted',
            'Duly made',
            'Queried',
            'Updated',
            'Awaiting decision',
            'Approved',
            'Rejected',
            'Withdrawn'
          ],
          material: [
            'Aluminium',
            'Fibre',
            'Glass',
            'Paper',
            'Plastic',
            'Steel',
            'Wood',
            'Not known (no registration)'
          ],
          nation: [
            'England',
            'Northern Ireland',
            'Scotland',
            'Wales',
            'Not known (no registration or no nation)'
          ]
        },
        legends: 'Application type Status Material Nation'
      },
      {
        type: 'registrations',
        searchIn: [
          'ID',
          'Registration number',
          'Organisation number',
          'Organisation name'
        ],
        hint: 'The exact ID, or all or part of registration number, organisation number or organisation name',
        filters: {
          status: ['Created', 'Approved', 'Rejected', 'Cancelled'],
          material: [
            'Aluminium',
            'Fibre',
            'Glass',
            'Paper',
            'Plastic',
            'Steel',
            'Wood'
          ],
          nation: ['England', 'Northern Ireland', 'Scotland', 'Wales']
        },
        legends: 'Status Material Nation'
      },
      {
        type: 'organisations',
        searchIn: ['ID', 'Organisation number', 'Organisation name'],
        hint: 'The exact ID, or all or part of organisation number or organisation name',
        filters: {
          nation: ['England', 'Northern Ireland', 'Scotland', 'Wales'],
          hasRegistration: ['Has a registration', 'Has no registration']
        },
        legends: 'Nation Registration'
      },
      {
        type: 'overseas-sites',
        searchIn: [
          'ID',
          'ORS ID',
          'Registration number',
          'Organisation number',
          'Organisation name'
        ],
        hint: 'The exact ID, or all or part of ORS ID, registration number, organisation number or organisation name',
        filters: {
          status: ['Proposed', 'Active', 'Discarded'],
          country: ['Germany', 'Netherlands']
        },
        legends: 'Status Country'
      }
    ])(
      '$type: shows its search fields and filters, and lists every record of the type',
      async ({ type, searchIn, hint, filters, legends }) => {
        serveCountries()
        const requests = useFakeOperatorJourney(`${API}/${type}`, () =>
          resultsPage([items[type]()])
        )

        const { response, $ } = await get(`/search?type=${type}`)

        expect(response.statusCode).toBe(200)
        expect($('#type option:selected').val()).toBe(type)
        expect($('[data-testid="search-form"] input[name="type"]').val()).toBe(
          type
        )
        expect($('#q').val()).toBe('')
        expect(text($, '#q-hint')).toBe(hint)
        expect(labels($, 'searchFields')).toEqual(searchIn)
        expect(text($, '[data-testid="filters"] legend')).toBe(legends)
        for (const [name, options] of Object.entries(filters)) {
          expect(labels($, name), name).toEqual(options)
        }
        expect(tableRows($)).toHaveLength(1)
        expect($('[data-testid="selected-filters"]')).toHaveLength(0)
        expect(requests).toHaveLength(1)
        expect(sentQuery(requests[0])).toEqual([
          ['pageNumber', '1'],
          ['limit', '50']
        ])
      }
    )

    test('a year from a shared link that is not offered is still filtered on, and shown ticked', async () => {
      const requests = useFakeOperatorJourney(`${API}/accreditations`, () =>
        resultsPage([])
      )

      const { $ } = await get('/search?type=accreditations&year=2031')

      expect(checked($, 'year')).toEqual(['2031'])
      expect(labels($, 'year')).toEqual([...years, '2031'])
      expect(sentQuery(requests[0])).toContainEqual(['year', '2031'])
    })

    test('a country from a shared link that no site holds is still filtered on, and shown ticked', async () => {
      serveCountries(['Germany'])
      const requests = useFakeOperatorJourney(`${API}/overseas-sites`, () =>
        resultsPage([])
      )

      const { $ } = await get('/search?type=overseas-sites&country=Netherlands')

      expect(labels($, 'country')).toEqual(['Germany', 'Netherlands'])
      expect(checked($, 'country')).toEqual(['Netherlands'])
      expect(selectedTags($)).toEqual([
        {
          text: 'Remove country Netherlands',
          href: '/search?type=overseas-sites'
        }
      ])
      expect(sentQuery(requests[0])).toContainEqual(['country', 'Netherlands'])
    })
  })

  describe('each result (AC09)', () => {
    test.each([
      [
        'accreditations',
        'Accreditation number',
        ['A27ER5001120018PL', 'Approved']
      ],
      [
        'registrations',
        'Registration number',
        ['R25ER5001120018PL', 'Created']
      ],
      ['overseas-sites', 'ORS ID', ['ORS-0001', 'Active']]
    ])(
      '%s: shows its reference, status, organisation (its name masked) and when it last changed',
      async (type, referenceHeading, [reference, status]) => {
        serveCountries()
        useFakeOperatorJourney(`${API}/${type}`, () =>
          resultsPage([items[type]()])
        )

        const { $ } = await get(`/search?type=${type}`)

        expect(tableHeadings($)).toEqual([
          referenceHeading,
          'Status',
          'Organisation',
          'Last changed'
        ])
        expect(tableRows($)).toEqual([
          [
            reference,
            status,
            'H********** P******* L** 500112',
            '20 Nov 2026 09:14'
          ]
        ])
      }
    )

    test('organisations: shows the organisation number, with no status, as an organisation has none, and the name masked', async () => {
      useFakeOperatorJourney(`${API}/organisations`, () =>
        resultsPage([items.organisations()])
      )

      const { $ } = await get('/search?type=organisations')

      expect(tableHeadings($)).toEqual([
        'Organisation number',
        'Organisation',
        'Last changed'
      ])
      expect(tableRows($)).toEqual([
        ['500112', 'H********** P******* L** 500112', '20 Nov 2026 09:14']
      ])
    })

    test.each([
      ['accreditations', { accreditationNumber: null }],
      ['applications', { applicationReference: null }],
      ['registrations', { registrationNumber: null }],
      ['overseas-sites', { orsId: null }],
      ['overseas-sites', { orsId: '' }],
      ['registrations', { registrationNumber: '   ' }]
    ])(
      '%s: shows the ID of a record with no reference yet (%o), as the backend says to',
      async (type, overrides) => {
        serveCountries()
        useFakeOperatorJourney(`${API}/${type}`, () =>
          resultsPage([items[type](overrides)])
        )

        const { $ } = await get(`/search?type=${type}`)

        expect(tableRows($)[0][0]).toBe(items[type]().id)
      }
    )

    test('an organisation with no number is shown by its ID, with its name and number not held', async () => {
      useFakeOperatorJourney(`${API}/organisations`, () =>
        resultsPage([
          items.organisations({
            organisation: { ...organisation, name: null, number: null }
          })
        ])
      )

      const { $ } = await get('/search?type=organisations')

      expect(tableRows($)).toEqual([
        ['6650f1c2a1b2c3d4e5f60718', 'Not held Not held', '20 Nov 2026 09:14']
      ])
    })

    test.each(['', '   '])(
      'an organisation name that is blank (%o) is not held, and the search still shows',
      async (name) => {
        useFakeOperatorJourney(`${API}/organisations`, () =>
          resultsPage([
            items.organisations({ organisation: { ...organisation, name } })
          ])
        )

        const { $ } = await get('/search?type=organisations')

        expect(tableRows($)).toEqual([
          ['500112', 'Not held 500112', '20 Nov 2026 09:14']
        ])
      }
    )

    test('rows are in the order the backend gives, most recently changed first', async () => {
      useFakeOperatorJourney(`${API}/registrations`, () =>
        resultsPage([
          items.registrations({
            registrationNumber: 'R25ER0000000002PL',
            updatedAt: '2026-11-21T10:00:00Z'
          }),
          items.registrations({
            registrationNumber: 'R25ER0000000001PL',
            updatedAt: '2026-11-19T10:00:00Z'
          })
        ])
      )

      const { $ } = await get('/search?type=registrations')

      expect(tableRows($).map((row) => row[0])).toEqual([
        'R25ER0000000002PL',
        'R25ER0000000001PL'
      ])
      expect(text($, '.app-results-heading')).toBe(
        '2 registrations Most recently changed first'
      )
    })

    test.each([
      ['accreditations', 'A27ER5001120018PL', '6650f1c2a1b2c3d4e5f60801'],
      ['applications', 'AP27EA500500ABPL', '6650f1c2a1b2c3d4e5f60901'],
      ['registrations', 'R25ER5001120018PL', '6650f1c2a1b2c3d4e5f60802'],
      ['organisations', '500112', '6650f1c2a1b2c3d4e5f60718'],
      ['overseas-sites', 'ORS-0001', '6650f1c2a1b2c3d4e5f60a01']
    ])(
      '%s: each reference links to its record page, by type and ID (AC10)',
      async (type, reference, id) => {
        serveCountries()
        useFakeOperatorJourney(`${API}/${type}`, () =>
          resultsPage([items[type]()])
        )

        const { $ } = await get(`/search?type=${type}`)

        const links = $('[data-testid="results"] a')
        expect(links).toHaveLength(1)
        expect($('[data-testid="record-link"]').text()).toBe(reference)
        expect($('[data-testid="record-link"]').attr('href')).toBe(
          `/operator-journey/${type}/${id}`
        )
      }
    )

    test('a record ID is encoded in its link', async () => {
      useFakeOperatorJourney(`${API}/registrations`, () =>
        resultsPage([items.registrations({ id: 'a/b?c' })])
      )

      const { $ } = await get('/search?type=registrations')

      expect($('[data-testid="record-link"]').attr('href')).toBe(
        '/operator-journey/registrations/a%2Fb%3Fc'
      )
    })

    test('never shows anything from the item but those columns, and its ID in the link (AC14)', async () => {
      serveCountries()
      useFakeOperatorJourney(`${API}/overseas-sites`, () =>
        resultsPage([items['overseas-sites']()])
      )

      const { response } = await get('/search?type=overseas-sites')

      expect(response.payload).not.toContain('Rotterdam Polymer Works')
      expect(response.payload).not.toContain('Harbourside Plastics Ltd')
      expect(response.payload).not.toContain('R25EX5001120018PL')
      expect(response.headers['referrer-policy']).toBe('no-referrer')
    })
  })

  describe('a search term and fields (AC03 to AC06)', () => {
    test('is sent as typed, trimmed, with the ticked fields, and stays in the form', async () => {
      const requests = useFakeOperatorJourney(`${API}/accreditations`, () =>
        resultsPage([operatorJourneyAccreditation()])
      )

      const { $ } = await get(
        '/search?type=accreditations&q=%20HarbourSide%20&searchFields=organisationName&searchFields=id'
      )

      expect(sentQuery(requests[0])).toEqual([
        ['q', 'HarbourSide'],
        ['searchFields', 'organisationName'],
        ['searchFields', 'id'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect($('#q').val()).toBe('HarbourSide')
      expect(checked($, 'searchFields')).toEqual(['id', 'organisationName'])
    })

    test('fields are not sent without a search term, but stay ticked', async () => {
      const requests = useFakeOperatorJourney(`${API}/accreditations`, () =>
        resultsPage([])
      )

      const { $ } = await get(
        '/search?type=accreditations&searchFields=organisationName'
      )

      expect(sentQuery(requests[0])).toEqual([
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(checked($, 'searchFields')).toEqual(['organisationName'])
    })
  })

  describe('search and filters together (AC07, AC08, AC13)', () => {
    const url =
      '/search?type=applications&q=harbour&searchFields=organisationName&applicationType=Accreditation&status=Submitted&status=DulyMade&year=2027&material=Plastic&nation=Wales'

    test('are all sent, each value of a filter repeated, and the form shows them all', async () => {
      const requests = useFakeOperatorJourney(`${API}/applications`, () =>
        resultsPage([items['applications']()])
      )

      const { $ } = await get(url)

      expect(sentQuery(requests[0])).toEqual([
        ['q', 'harbour'],
        ['searchFields', 'organisationName'],
        ['applicationType', 'Accreditation'],
        ['status', 'Submitted'],
        ['status', 'DulyMade'],
        ['year', '2027'],
        ['material', 'Plastic'],
        ['nation', 'Wales'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect($('#type option:selected').val()).toBe('applications')
      expect($('#q').val()).toBe('harbour')
      expect(checked($, 'applicationType')).toEqual(['Accreditation'])
      expect(checked($, 'status')).toEqual(['Submitted', 'DulyMade'])
      expect(checked($, 'year')).toEqual(['2027'])
      expect(checked($, 'material')).toEqual(['Plastic'])
      expect(checked($, 'nation')).toEqual(['Wales'])
    })

    test('each shows as a tag that removes it, back on the first page of the same type', async () => {
      useFakeOperatorJourney(`${API}/applications`, () => resultsPage([]))

      const { $ } = await get(`${url}&page=2`)

      const base = '/search?type=applications'
      const search = 'q=harbour&searchFields=organisationName'
      const type = 'applicationType=Accreditation'
      const statuses = 'status=Submitted&status=DulyMade'
      const filters = `${type}&${statuses}&year=2027&material=Plastic&nation=Wales`
      expect(selectedTags($)).toEqual([
        {
          text: 'Remove search harbour',
          href: `${base}&searchFields=organisationName&${filters}`
        },
        {
          text: 'Remove search in Organisation name',
          href: `${base}&q=harbour&${filters}`
        },
        {
          // RA-824 AC03: the accreditation year goes with it, as it applies
          // to Accreditation applications only, so the link is not a search
          // in error.
          text: 'Remove application type Accreditation',
          href: `${base}&${search}&${statuses}&material=Plastic&nation=Wales`
        },
        {
          text: 'Remove status Submitted',
          href: `${base}&${search}&${type}&status=DulyMade&year=2027&material=Plastic&nation=Wales`
        },
        {
          text: 'Remove status Duly made',
          href: `${base}&${search}&${type}&status=Submitted&year=2027&material=Plastic&nation=Wales`
        },
        {
          text: 'Remove accreditation year 2027',
          href: `${base}&${search}&${type}&${statuses}&material=Plastic&nation=Wales`
        },
        {
          text: 'Remove material Plastic',
          href: `${base}&${search}&${type}&${statuses}&year=2027&nation=Wales`
        },
        {
          text: 'Remove nation Wales',
          href: `${base}&${search}&${type}&${statuses}&year=2027&material=Plastic`
        }
      ])
      expect($('[data-testid="clear-filters"]').attr('href')).toBe(base)
    })

    test("another type's filter in the URL is not sent, as the backend would refuse it", async () => {
      const requests = useFakeOperatorJourney(`${API}/accreditations`, () =>
        resultsPage([])
      )

      const { response } = await get(
        '/search?type=accreditations&nation=Wales&status=Approved'
      )

      expect(response.statusCode).toBe(200)
      expect(sentQuery(requests[0])).toEqual([
        ['status', 'Approved'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
    })

    test('are recorded in the audit log under the record type, with who searched, and no results', async () => {
      useFakeOperatorJourney(`${API}/applications`, () =>
        resultsPage([items['applications']()])
      )

      await get(url)

      expect(searchAudits()).toEqual([
        {
          event: {
            category: 'search',
            action: 'search-operator-journey-accreditation-applications'
          },
          context: {
            q: 'harbour',
            searchFields: ['organisationName'],
            applicationType: ['Accreditation'],
            status: ['Submitted', 'DulyMade'],
            year: ['2027'],
            material: ['Plastic'],
            nation: ['Wales'],
            page: 1
          },
          user: {
            id: supportUser.oid,
            email: supportUser.preferred_username
          }
        }
      ])
    })

    test('the search form submits by GET with its type, so the URL holds the whole search', async () => {
      useFakeOperatorJourney(`${API}/organisations`, () => resultsPage([]))

      const { $ } = await get('/search?type=organisations')

      const form = $('[data-testid="search-form"]')
      expect(form.attr('method')).toBe('get')
      expect(form.attr('action')).toBe('/search')
      expect(
        form
          .find('[name]')
          .map((_i, field) => field.attribs.name)
          .get()
      ).toEqual([
        'type',
        'q',
        ...Array(3).fill('searchFields'),
        ...Array(4).fill('nation'),
        ...Array(2).fill('hasRegistration')
      ])
    })
  })

  describe('paging (AC11)', () => {
    test('shows 50 a page, the total, and links to the other pages with the same search', async () => {
      const requests = useFakeOperatorJourney(`${API}/registrations`, () =>
        resultsPage(
          Array.from({ length: 50 }, () => items.registrations()),
          { totalItems: 120, pageNumber: 2 }
        )
      )

      const { $ } = await get(
        '/search?type=registrations&status=Approved&page=2'
      )

      expect(sentQuery(requests[0])).toContainEqual(['pageNumber', '2'])
      expect(tableRows($)).toHaveLength(50)
      expect(text($, '[data-testid="results-heading"]')).toBe(
        '120 registrations'
      )
      expect(text($, '[data-testid="showing"]')).toBe(
        'Showing 51 to 100 of 120 registrations'
      )
      const base = '/search?type=registrations&status=Approved'
      expect($('.govuk-pagination__prev a').attr('href')).toBe(base)
      expect($('.govuk-pagination__next a').attr('href')).toBe(`${base}&page=3`)
      expect(
        $('.govuk-pagination__item a')
          .map((_i, link) => $(link).attr('href'))
          .get()
      ).toEqual([base, `${base}&page=2`, `${base}&page=3`])
    })

    test('a page past the last one says how many pages there are, and links to the last', async () => {
      useFakeOperatorJourney(`${API}/registrations`, () =>
        resultsPage([], { totalItems: 120, pageNumber: 9 })
      )

      const { $ } = await get('/search?type=registrations&page=9')

      expect(text($, '[data-testid="past-end"]')).toBe(
        'There are only 3 pages of results. Go to page 3'
      )
      expect($('[data-testid="past-end"] a').attr('href')).toBe(
        '/search?type=registrations&page=3'
      )
      expect($('[data-testid="no-results"]')).toHaveLength(0)
    })

    test('with one record, says so in the singular, with no paging', async () => {
      useFakeOperatorJourney(`${API}/overseas-sites`, () =>
        resultsPage([items['overseas-sites']()])
      )
      serveCountries()

      const { $ } = await get('/search?type=overseas-sites')

      expect(text($, '[data-testid="results-heading"]')).toBe(
        '1 overseas reprocessing site'
      )
      expect(text($, '[data-testid="showing"]')).toBe(
        'Showing 1 to 1 of 1 overseas reprocessing site'
      )
      expect($('.govuk-pagination')).toHaveLength(0)
    })
  })

  describe('when nothing matches (AC12)', () => {
    test('says No records found', async () => {
      useFakeOperatorJourney(`${API}/accreditations`, () => resultsPage([]))

      const { $ } = await get('/search?type=accreditations&q=zzz')

      expect(text($, '[data-testid="results-heading"]')).toBe(
        '0 accreditations'
      )
      expect(text($, '[data-testid="no-results"]')).toBe('No records found')
      expect($('[data-testid="results"]')).toHaveLength(0)
    })
  })

  describe('with input that is not valid', () => {
    test('a record type that is not one of the list asks for one from the list, and searches nothing', async () => {
      const { response, $ } = await get('/search?type=unknown-records&q=calder')

      expect(response.statusCode).toBe(400)
      expect(text($, 'title')).toBe(
        'Error: Search records | RREPW Reg-Accred GOV.UK'
      )
      expect(errorSummary($)).toEqual([
        { text: 'Select a record type from the list', href: '#type' }
      ])
      expect(text($, '#type-error')).toBe(
        'Error: Select a record type from the list'
      )
      expect($('#type option[selected]')).toHaveLength(0)
      expect($('[data-testid="search-form"]')).toHaveLength(0)
      expect(vi.mocked(audit)).not.toHaveBeenCalled()
    })

    test('with an empty type, shows the Legacy form again with what was wrong', async () => {
      const { response, $ } = await get('/search?type=&status=Lapsed')

      expect(response.statusCode).toBe(400)
      expect(errorSummary($)).toEqual([
        { text: 'Select statuses from the list', href: '#status' }
      ])
      expect($('h1').text()).toBe('Search accreditation applications')
      expect(checked($, 'year')).toEqual([''])
    })

    test('a record type sent twice asks for one from the list', async () => {
      const { response, $ } = await get(
        '/search?type=accreditations&type=registrations'
      )

      expect(response.statusCode).toBe(400)
      expect(errorSummary($)).toEqual([
        { text: 'Select a record type from the list', href: '#type' }
      ])
    })

    test("values that are not the type's options each say what is wrong, and the form shows the type again", async () => {
      const { response, $ } = await get(
        `/search?type=accreditations&q=${'a'.repeat(101)}&searchFields=orsId&status=Submitted&status=Approved&year=1999&tonnageBand=huge&page=0`
      )

      expect(response.statusCode).toBe(400)
      expect(errorSummary($)).toEqual([
        { text: 'Search must be 100 characters or fewer', href: '#q' },
        {
          text: 'Select fields to search from the list',
          href: '#searchFields'
        },
        { text: 'Select status from the list', href: '#status' },
        { text: 'Select year from the list', href: '#year' },
        { text: 'Select tonnage band from the list', href: '#tonnageBand' },
        { text: 'Page must be a whole number, 1 or more', href: undefined }
      ])
      expect($('#type option:selected').val()).toBe('accreditations')
      expect($('#q').val()).toBe('a'.repeat(101))
      expect(checked($, 'status')).toEqual(['Approved'])
      expect(checked($, 'year')).toEqual([])
      expect(labels($, 'year')).toEqual(accreditationYears().map(String))
      expect($('[data-testid="results-heading"]')).toHaveLength(0)
      expect(searchAudits()).toEqual([])
    })

    test('a search term with a line break inside asks for one without', async () => {
      const { response, $ } = await get('/search?type=registrations&q=a%0Ab')

      expect(response.statusCode).toBe(400)
      expect(errorSummary($)).toEqual([
        {
          text: 'Search must not include line breaks, tabs or other hidden characters',
          href: '#q'
        }
      ])
    })

    test('a country with a hidden character is refused, still offering the countries sites are in', async () => {
      serveCountries(['Germany'])

      const { response, $ } = await get(
        '/search?type=overseas-sites&country=Spa%09in'
      )

      expect(response.statusCode).toBe(400)
      expect(errorSummary($)).toEqual([
        { text: 'Select country from the list', href: '#country' }
      ])
      expect(labels($, 'country')).toEqual(['Germany'])
    })
  })

  describe('when the backend cannot be reached', () => {
    test('a 503 keeps the user on the page with a banner, and logs an error naming the backend', async () => {
      useFakeOperatorJourney(`${API}/registrations`, () =>
        HttpResponse.json(
          { code: 'query_timeout', detail: 'Stopped' },
          { status: 503 }
        )
      )

      const { response, $ } = await get(
        '/search?type=registrations&q=harbour&nation=Wales'
      )

      expect(response.statusCode).toBe(200)
      expect(banner($)).toBe(
        'Important Operator journey registrations are unavailable right now. Try again later.'
      )
      expect($('#q').val()).toBe('harbour')
      expect(checked($, 'nation')).toEqual(['Wales'])
      expect(selectedTags($)).toHaveLength(2)
      expect($('[data-testid="results-heading"]')).toHaveLength(0)
      expect(response.payload).not.toContain('query_timeout')
      expect(errorLogs()).toEqual([
        {
          level: 'error',
          fields: {
            http: { response: { status_code: 503 } },
            error: { code: 'query_timeout' }
          },
          message:
            'epr-register-enrol-backend GET /admin/operator-journey/registrations returned 503'
        }
      ])
      expect(JSON.stringify(logs)).not.toContain('harbour')
      expect(searchAudits()).toHaveLength(1)
    })

    test('a stored record the backend cannot link shows the banner and logs its code', async () => {
      useFakeOperatorJourney(`${API}/accreditations`, () =>
        HttpResponse.json({ code: 'invalid_stored_record' }, { status: 500 })
      )

      const { $ } = await get('/search?type=accreditations')

      expect(banner($)).toBe(
        'Important Operator journey accreditations are unavailable right now. Try again later.'
      )
      expect(errorLogs()[0].fields.error).toEqual({
        code: 'invalid_stored_record'
      })
    })

    // Every value the page reads from an item, missing, for each type.
    const missing = (field) => [`with no ${field}`, { [field]: undefined }]
    const unreadable = {
      accreditations: [
        missing('accreditationNumber'),
        missing('status'),
        ['with an empty status', { status: '' }]
      ],
      applications: [
        missing('applicationType'),
        ['with an empty application type', { applicationType: '' }],
        missing('applicationReference'),
        missing('status'),
        ['with an empty status', { status: '' }]
      ],
      registrations: [
        missing('registrationNumber'),
        missing('status'),
        ['with an empty status', { status: '' }]
      ],
      organisations: [
        [
          'with no organisation number',
          { organisation: { id: organisation.id, name: organisation.name } }
        ],
        [
          'with no organisation name',
          { organisation: { id: organisation.id, number: organisation.number } }
        ]
      ],
      'overseas-sites': [
        missing('orsId'),
        missing('status'),
        ['with an empty status', { status: '' }]
      ]
    }
    const nouns = {
      accreditations: 'accreditations',
      applications: 'applications',
      registrations: 'registrations',
      organisations: 'organisations',
      'overseas-sites': 'overseas reprocessing sites'
    }

    test.each(
      Object.entries(unreadable).flatMap(([type, cases]) =>
        [
          missing('id'),
          missing('updatedAt'),
          missing('organisation'),
          [
            'with no organisation ID',
            {
              organisation: {
                name: organisation.name,
                number: organisation.number
              }
            }
          ],
          ...cases
        ].map(([what, overrides]) => [type, what, overrides])
      )
    )(
      '%s: a record %s is a response it cannot read: banner, error log, no made-up row',
      async (type, _what, overrides) => {
        serveCountries()
        useFakeOperatorJourney(`${API}/${type}`, () =>
          resultsPage([items[type](overrides)])
        )

        const { response, $ } = await get(`/search?type=${type}`)

        expect(response.statusCode).toBe(200)
        expect(banner($)).toBe(
          `Important Operator journey ${nouns[type]} are unavailable right now. Try again later.`
        )
        expect($('[data-testid="results"]')).toHaveLength(0)
        expect(errorLogs()).toEqual([
          {
            level: 'error',
            fields: { http: { response: { status_code: 200 } } },
            message: `epr-register-enrol-backend GET /admin/operator-journey/${type} returned a response it could not read`
          }
        ])
      }
    )

    test.each([
      ['accreditations', '6650f1c2a1b2c3d4e5f60801'],
      ['registrations', '6650f1c2a1b2c3d4e5f60802'],
      ['overseas-sites', '6650f1c2a1b2c3d4e5f60a01']
    ])(
      "%s: a status the page doesn't know is shown as stored, in grey, and logged at Error (Tom's decision)",
      async (type, id) => {
        serveCountries()
        useFakeOperatorJourney(`${API}/${type}`, () =>
          resultsPage([items[type]({ status: 'Lapsed' })])
        )

        const { response, $ } = await get(`/search?type=${type}`)

        expect(response.statusCode).toBe(200)
        expect($('[data-testid="unavailable"]')).toHaveLength(0)
        expect(tableRows($)[0][1]).toBe('Lapsed')
        expect(
          $('[data-testid="results"] tbody td')
            .eq(1)
            .find('.govuk-tag')
            .attr('class')
        ).toBe('govuk-tag govuk-tag--grey')
        expect(tableRows($)[0]).toHaveLength(4)
        expect(errorLogs()).toEqual([
          {
            level: 'error',
            fields: { record: { type, id }, status: 'Lapsed' },
            message: `epr-register-enrol-backend GET /admin/operator-journey/${type} returned a status this page does not know`
          }
        ])
      }
    )

    test('without the countries, still searches, offers only the countries in the search, and says why', async () => {
      useFakeOperatorJourney(COUNTRIES, () =>
        HttpResponse.json({ code: 'rate_limited' }, { status: 429 })
      )
      useFakeOperatorJourney(`${API}/overseas-sites`, () =>
        resultsPage([items['overseas-sites']()])
      )

      const { response, $ } = await get(
        '/search?type=overseas-sites&country=Spain'
      )

      expect(response.statusCode).toBe(200)
      expect(banner($)).toBe(
        'Important Overseas site countries are unavailable right now, so Country offers only the countries in the search. Try again later.'
      )
      expect(labels($, 'country')).toEqual(['Spain'])
      expect(checked($, 'country')).toEqual(['Spain'])
      expect(tableRows($)).toHaveLength(1)
      expect(errorLogs()).toEqual([
        {
          level: 'error',
          fields: {
            http: { response: { status_code: 429 } },
            error: { code: 'rate_limited' }
          },
          message:
            'epr-register-enrol-backend GET /admin/operator-journey/overseas-site-countries returned 429'
        }
      ])
    })

    test('a countries list it cannot read is a failure too', async () => {
      useFakeOperatorJourney(COUNTRIES, () => HttpResponse.json({ items: [1] }))
      useFakeOperatorJourney(`${API}/overseas-sites`, () => resultsPage([]))

      const { $ } = await get('/search?type=overseas-sites')

      expect(banner($)).toContain('Overseas site countries are unavailable')
      expect(labels($, 'country')).toEqual([])
    })
  })

  describe('Operator journey applications of every type (RA-824)', () => {
    const APPLICATIONS = `${API}/applications`
    const yearsOffered = accreditationYears().map(String)
    const yearError =
      'Select only Accreditation as the application type, or remove the accreditation year'

    // One application of each type, most recently changed first, as the
    // backend sends them: only an Accreditation application holds an
    // accreditation number and year.
    const ofEachType = () =>
      [
        ['Accreditation', 'AP27EA500500ABPL', 'DulyMade'],
        ['OrsChange', 'AP27OC500500ABPL', 'Submitted'],
        ['TonnageChange', 'AP27TC500500ABPL', 'Approved'],
        ['NewRegistration', 'AP27NR500500ABPL', 'Started'],
        ['AnnualCharge', 'AP27AC500500ABPL', 'Queried']
      ].map(([applicationType, applicationReference, status], i) =>
        items.applications({
          id: `6650f1c2a1b2c3d4e5f6090${i}`,
          applicationType,
          applicationReference,
          status,
          ...(applicationType !== 'Accreditation' && {
            accreditationNumber: null,
            year: null
          }),
          updatedAt: `2026-11-2${5 - i}T09:14:03.123Z`
        })
      )

    test('the record type is called Applications (AC01)', async () => {
      useFakeOperatorJourney(APPLICATIONS, () => resultsPage([]))

      const { $ } = await get('/search?type=applications')

      expect(text($, '#type option:selected')).toBe(
        'Operator journey: applications'
      )
      expect($('h1').text()).toBe('Search Operator journey applications')
    })

    test('the application type filter offers the five types (AC02)', async () => {
      useFakeOperatorJourney(APPLICATIONS, () => resultsPage([]))

      const { $ } = await get('/search?type=applications')

      expect(
        $('input[name="applicationType"]')
          .closest('fieldset')
          .find('legend')
          .text()
          .trim()
      ).toBe('Application type')
      expect(
        $('input[name="applicationType"]')
          .map((_i, input) => ({
            value: $(input).val(),
            label: text($, `label[for="${input.attribs.id}"]`)
          }))
          .get()
      ).toEqual([
        { value: 'Accreditation', label: 'Accreditation' },
        { value: 'OrsChange', label: 'ORS change' },
        { value: 'TonnageChange', label: 'Tonnage change' },
        { value: 'NewRegistration', label: 'New registration' },
        { value: 'AnnualCharge', label: 'Annual charge' }
      ])
      expect(checked($, 'applicationType')).toEqual([])
    })

    test('with no application type ticked, searches every type and shows each (AC01)', async () => {
      const requests = useFakeOperatorJourney(APPLICATIONS, () =>
        resultsPage(ofEachType())
      )

      const { $ } = await get('/search?type=applications')

      expect(sentQuery(requests[0])).toEqual([
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(tableRows($).map((row) => row[1])).toEqual([
        'Accreditation',
        'ORS change',
        'Tonnage change',
        'New registration',
        'Annual charge'
      ])
    })

    test('with application types ticked, sends each and shows applications of any of them, each as a tag that removes it (AC01)', async () => {
      const [, orsChange, , newRegistration] = ofEachType()
      const requests = useFakeOperatorJourney(APPLICATIONS, () =>
        resultsPage([orsChange, newRegistration])
      )

      const { response, $ } = await get(
        '/search?type=applications&applicationType=OrsChange&applicationType=NewRegistration'
      )

      expect(response.statusCode).toBe(200)
      expect(sentQuery(requests[0])).toEqual([
        ['applicationType', 'OrsChange'],
        ['applicationType', 'NewRegistration'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(checked($, 'applicationType')).toEqual([
        'OrsChange',
        'NewRegistration'
      ])
      expect(tableRows($).map((row) => row[1])).toEqual([
        'ORS change',
        'New registration'
      ])
      expect(selectedTags($)).toEqual([
        {
          text: 'Remove application type ORS change',
          href: '/search?type=applications&applicationType=NewRegistration'
        },
        {
          text: 'Remove application type New registration',
          href: '/search?type=applications&applicationType=OrsChange'
        }
      ])
    })

    test('an application type that is not one of the five is a form error, with no search', async () => {
      const { response, $ } = await get(
        '/search?type=applications&applicationType=Reprocessing'
      )

      expect(response.statusCode).toBe(400)
      expect(errorSummary($)).toEqual([
        {
          text: 'Select application type from the list',
          href: '#applicationType'
        }
      ])
      expect(searchAudits()).toEqual([])
    })

    test.each([
      ['no application type', ''],
      ['ORS change', '&applicationType=OrsChange'],
      [
        'Accreditation and Annual charge',
        '&applicationType=Accreditation&applicationType=AnnualCharge'
      ]
    ])(
      'with %s ticked, the accreditation year filter is not offered (AC03)',
      async (_case, types) => {
        useFakeOperatorJourney(APPLICATIONS, () => resultsPage([]))

        const { response, $ } = await get(`/search?type=applications${types}`)

        expect(response.statusCode).toBe(200)
        expect(text($, '[data-testid="filters"] legend')).toBe(
          'Application type Status Material Nation'
        )
        expect($('input[name="year"]')).toHaveLength(0)
      }
    )

    test('with only Accreditation ticked, the accreditation year filter is offered, and a year is sent with it (AC03)', async () => {
      const requests = useFakeOperatorJourney(APPLICATIONS, () =>
        resultsPage([ofEachType()[0]])
      )

      const { $ } = await get(
        '/search?type=applications&applicationType=Accreditation&year=2027'
      )

      expect(text($, '[data-testid="filters"] legend')).toBe(
        'Application type Status Accreditation year Material Nation'
      )
      expect(labels($, 'year')).toEqual(yearsOffered)
      expect(checked($, 'year')).toEqual(['2027'])
      expect(sentQuery(requests[0])).toEqual([
        ['applicationType', 'Accreditation'],
        ['year', '2027'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
    })

    test.each([
      ['no application type', ''],
      ['ORS change', '&applicationType=OrsChange'],
      [
        'Accreditation and Tonnage change',
        '&applicationType=Accreditation&applicationType=TonnageChange'
      ]
    ])(
      'a year with %s ticked is an error, never a search that silently leaves applications out (AC03)',
      async (_case, types) => {
        const { response, $ } = await get(
          `/search?type=applications${types}&year=2027`
        )

        expect(response.statusCode).toBe(400)
        expect(text($, 'title')).toBe(
          'Error: Search Operator journey applications | RREPW Reg-Accred GOV.UK'
        )
        expect(errorSummary($)).toEqual([{ text: yearError, href: '#year' }])
        // Shown with its error, so it can be removed.
        expect(text($, '#year-error')).toBe(`Error: ${yearError}`)
        expect(checked($, 'year')).toEqual(['2027'])
        expect($('[data-testid="results"]')).toHaveLength(0)
        expect(searchAudits()).toEqual([])
      }
    )

    test('a year with another type and a form error elsewhere shows the other error first, as Joi finds it', async () => {
      const { response, $ } = await get(
        `/search?type=applications&q=${'a'.repeat(101)}&applicationType=OrsChange&year=2027`
      )

      expect(response.statusCode).toBe(400)
      expect(errorSummary($)).toEqual([
        { text: 'Search must be 100 characters or fewer', href: '#q' }
      ])
      expect(checked($, 'year')).toEqual(['2027'])
    })

    test('each row shows its reference, application type, status, organisation (name masked, and number) and last changed, most recently changed first (AC05, AC06)', async () => {
      useFakeOperatorJourney(APPLICATIONS, () => resultsPage(ofEachType()))

      const { response, $ } = await get('/search?type=applications')

      expect(tableHeadings($)).toEqual([
        'Application reference',
        'Application type',
        'Status',
        'Organisation',
        'Last changed'
      ])
      expect(tableRows($)).toEqual([
        [
          'AP27EA500500ABPL',
          'Accreditation',
          'Duly made',
          'H********** P******* L** 500112',
          '25 Nov 2026 09:14'
        ],
        [
          'AP27OC500500ABPL',
          'ORS change',
          'Submitted',
          'H********** P******* L** 500112',
          '24 Nov 2026 09:14'
        ],
        [
          'AP27TC500500ABPL',
          'Tonnage change',
          'Approved',
          'H********** P******* L** 500112',
          '23 Nov 2026 09:14'
        ],
        [
          'AP27NR500500ABPL',
          'New registration',
          'Started',
          'H********** P******* L** 500112',
          '22 Nov 2026 09:14'
        ],
        [
          'AP27AC500500ABPL',
          'Annual charge',
          'Queried',
          'H********** P******* L** 500112',
          '21 Nov 2026 09:14'
        ]
      ])
      expect($('[data-testid="record-link"]').eq(1).attr('href')).toBe(
        '/operator-journey/applications/6650f1c2a1b2c3d4e5f60901'
      )
      expect(text($, '.app-results-heading')).toBe(
        '5 applications Most recently changed first'
      )
      expect(response.payload).not.toContain('Harbourside')
    })

    describe('material and nation Not known: no application left out by either (AC03)', () => {
      const NOT_KNOWN = {
        material: 'Not known (no registration)',
        nation: 'Not known (no registration or no nation)'
      }

      const lastOption = ($, name) => {
        const input = $(`input[name="${name}"]`).last()
        return {
          value: input.val(),
          label: text($, `label[for="${input.attr('id')}"]`)
        }
      }

      test('each is offered as the last choice of an applications search, unticked', async () => {
        useFakeOperatorJourney(APPLICATIONS, () => resultsPage([]))

        const { $ } = await get('/search?type=applications')

        expect(lastOption($, 'material')).toEqual({
          value: 'NotKnown',
          label: NOT_KNOWN.material
        })
        expect(lastOption($, 'nation')).toEqual({
          value: 'NotKnown',
          label: NOT_KNOWN.nation
        })
        expect(checked($, 'material')).toEqual([])
        expect(checked($, 'nation')).toEqual([])
      })

      test('a registrations search does not offer it, as a registration holds its own material and nation', async () => {
        useFakeOperatorJourney(`${API}/registrations`, () => resultsPage([]))

        const { $ } = await get('/search?type=registrations')

        expect(labels($, 'material')).not.toContain(NOT_KNOWN.material)
        expect(labels($, 'nation')).not.toContain(NOT_KNOWN.nation)
        expect($('input[value="NotKnown"]')).toHaveLength(0)
      })

      test.each(['material', 'nation'])(
        'ticked alone, %s Not known is sent as NotKnown, stays ticked, and its tag removes it',
        async (name) => {
          const requests = useFakeOperatorJourney(APPLICATIONS, () =>
            resultsPage(ofEachType())
          )

          const { response, $ } = await get(
            `/search?type=applications&${name}=NotKnown`
          )

          expect(response.statusCode).toBe(200)
          expect(sentQuery(requests[0])).toEqual([
            [name, 'NotKnown'],
            ['pageNumber', '1'],
            ['limit', '50']
          ])
          expect(checked($, name)).toEqual(['NotKnown'])
          expect(tableRows($)).toHaveLength(5)
          expect(selectedTags($)).toEqual([
            {
              text: `Remove ${name} ${NOT_KNOWN[name]}`,
              href: '/search?type=applications'
            }
          ])
        }
      )

      test.each([
        ['material', 'Plastic', 'Plastic'],
        ['nation', 'Wales', 'Wales']
      ])(
        'ticked with a real %s, both are sent, both stay ticked, and each tag removes only itself (RA-753 AC07, AC08, AC13)',
        async (name, value, label) => {
          const requests = useFakeOperatorJourney(APPLICATIONS, () =>
            resultsPage(ofEachType())
          )

          const { response, $ } = await get(
            `/search?type=applications&${name}=${value}&${name}=NotKnown`
          )

          expect(response.statusCode).toBe(200)
          expect(sentQuery(requests[0])).toEqual([
            [name, value],
            [name, 'NotKnown'],
            ['pageNumber', '1'],
            ['limit', '50']
          ])
          expect(checked($, name)).toEqual([value, 'NotKnown'])
          expect(selectedTags($)).toEqual([
            {
              text: `Remove ${name} ${label}`,
              href: `/search?type=applications&${name}=NotKnown`
            },
            {
              text: `Remove ${name} ${NOT_KNOWN[name]}`,
              href: `/search?type=applications&${name}=${value}`
            }
          ])
        }
      )

      test('the URL holds it: a next page link keeps material and nation Not known (RA-753 AC13)', async () => {
        useFakeOperatorJourney(APPLICATIONS, () =>
          resultsPage(ofEachType(), { totalItems: 120 })
        )

        const { $ } = await get(
          '/search?type=applications&material=NotKnown&nation=NotKnown'
        )

        expect(checked($, 'material')).toEqual(['NotKnown'])
        expect(checked($, 'nation')).toEqual(['NotKnown'])
        expect($('.govuk-pagination__next a').attr('href')).toBe(
          '/search?type=applications&material=NotKnown&nation=NotKnown&page=2'
        )
      })

      test.each([
        ['applications', 'material=Unknown'],
        ['applications', 'nation=notknown'],
        ['registrations', 'material=NotKnown'],
        ['registrations', 'nation=NotKnown']
      ])(
        'on a %s search, %s is not one of its choices: a form error, with no search',
        async (type, filter) => {
          const name = filter.split('=')[0]

          const { response, $ } = await get(`/search?type=${type}&${filter}`)

          expect(response.statusCode).toBe(400)
          expect(errorSummary($)).toEqual([
            { text: `Select ${name} from the list`, href: `#${name}` }
          ])
          expect(searchAudits()).toEqual([])
        }
      )
    })

    test('a search by reference sends the term with the ticked types, and shows the matching applications of each (AC04)', async () => {
      const [, orsChange, , , annualCharge] = ofEachType()
      const requests = useFakeOperatorJourney(APPLICATIONS, () =>
        resultsPage([orsChange, annualCharge])
      )

      const { $ } = await get(
        '/search?type=applications&q=500112&searchFields=organisationNumber&applicationType=OrsChange&applicationType=AnnualCharge'
      )

      expect(sentQuery(requests[0])).toEqual([
        ['q', '500112'],
        ['searchFields', 'organisationNumber'],
        ['applicationType', 'OrsChange'],
        ['applicationType', 'AnnualCharge'],
        ['pageNumber', '1'],
        ['limit', '50']
      ])
      expect(tableRows($).map((row) => row.slice(0, 2))).toEqual([
        ['AP27OC500500ABPL', 'ORS change'],
        ['AP27AC500500ABPL', 'Annual charge']
      ])
    })

    test("an application type the page doesn't know is shown as stored and logged at Error, as an unknown status is (RA-753)", async () => {
      useFakeOperatorJourney(APPLICATIONS, () =>
        resultsPage([items.applications({ applicationType: 'Reprocessing' })])
      )

      const { response, $ } = await get('/search?type=applications')

      expect(response.statusCode).toBe(200)
      expect($('[data-testid="unavailable"]')).toHaveLength(0)
      expect(tableRows($)[0][1]).toBe('Reprocessing')
      expect(errorLogs()).toEqual([
        {
          level: 'error',
          fields: {
            record: { type: 'applications', id: '6650f1c2a1b2c3d4e5f60901' },
            applicationType: 'Reprocessing'
          },
          message: `epr-register-enrol-backend GET ${APPLICATIONS} returned an application type this page does not know`
        }
      ])
    })

    test("a status the page doesn't know is shown as stored, in grey, and logged at Error (RA-753)", async () => {
      useFakeOperatorJourney(APPLICATIONS, () =>
        resultsPage([items.applications({ status: 'Lapsed' })])
      )

      const { $ } = await get('/search?type=applications')

      expect(tableRows($)[0][2]).toBe('Lapsed')
      expect(
        $('[data-testid="results"] tbody td')
          .eq(2)
          .find('.govuk-tag')
          .attr('class')
      ).toBe('govuk-tag govuk-tag--grey')
      expect(errorLogs()).toEqual([
        {
          level: 'error',
          fields: {
            record: { type: 'applications', id: '6650f1c2a1b2c3d4e5f60901' },
            status: 'Lapsed'
          },
          message: `epr-register-enrol-backend GET ${APPLICATIONS} returned a status this page does not know`
        }
      ])
    })

    test('a link made before the rename shows exactly what it showed: the Accreditation applications, every other parameter kept (RA-824)', async () => {
      const { response } = await get(
        '/search?type=accreditation-applications&q=harbour&status=Submitted&year=2027&page=2'
      )

      expect(response.statusCode).toBe(302)
      expect(response.headers.location).toBe(
        '/search?type=applications&q=harbour&status=Submitted&year=2027&page=2&applicationType=Accreditation'
      )
      expect(searchAudits()).toEqual([])

      const requests = useFakeOperatorJourney(APPLICATIONS, () =>
        resultsPage([])
      )
      const { response: followed } = await get(response.headers.location)

      expect(followed.statusCode).toBe(200)
      expect(sentQuery(requests[0])).toEqual([
        ['q', 'harbour'],
        ['applicationType', 'Accreditation'],
        ['status', 'Submitted'],
        ['year', '2027'],
        ['pageNumber', '2'],
        ['limit', '50']
      ])
    })

    test('a link made before the rename searches Accreditation applications only, whatever application type it carries, as it always did', async () => {
      const { response } = await get(
        '/search?type=accreditation-applications&applicationType=OrsChange&applicationType=AnnualCharge'
      )

      expect(response.statusCode).toBe(302)
      expect(response.headers.location).toBe(
        '/search?type=applications&applicationType=Accreditation'
      )
    })

    test('a search is recorded in the audit log under the action it had before the rename, so searches of the log for it still find it', async () => {
      useFakeOperatorJourney(APPLICATIONS, () => resultsPage([]))

      await get('/search?type=applications&applicationType=OrsChange')

      expect(
        searchAudits().map(({ event, context }) => [event, context])
      ).toEqual([
        [
          {
            category: 'search',
            action: 'search-operator-journey-accreditation-applications'
          },
          {
            q: '',
            searchFields: [],
            applicationType: ['OrsChange'],
            status: [],
            year: [],
            material: [],
            nation: [],
            page: 1
          }
        ]
      ])
    })
  })
})
