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
import {
  signIn,
  supportUser,
  useFakeEntra,
  userWithoutRole
} from '#/test-helpers/fake-entra.js'
import { useFakeOperatorJourney } from '#/test-helpers/fake-backend.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const SEARCH_AUDIT = 'search-legacy-vs-model'
const PAGE = '/legacy-vs-model'
const API = '/admin/operator-journey/model-comparisons'
const UPSTREAM = 'epr-register-enrol-backend'

const APPLICATION = '6716a3c09e4b2d1f8a5c7e30'
const SIBLING = '6716a3c09e4b2d1f8a5c7e31'
const OLDER = '6716a3c09e4b2d1f8a5c7e32'
const ORGANISATION = '8f3b2c1a-6d4e-4f5a-9b7c-2e1d0a9f8c76'
const REGISTRATION = '6650f1c2a1b2c3d4e5f60802'
const CONFLICT = '6750a1b2c3d4e5f60718c001'
const OTHER_CONFLICT = '6750a1b2c3d4e5f60718c002'

const UNAVAILABLE =
  'Important Legacy and model comparison is unavailable right now. Try again later.'

/** One application as the backend compares it (RA-931 contract). */
const compared = (overrides = {}) => ({
  applicationId: APPLICATION,
  applicationStatus: 'Approved',
  updatedAt: '2026-12-03T15:12:00Z',
  registrationReference: 'R25ER5003180009GL',
  accreditationReference: 'A27ER5003180009GL',
  outcome: 'matching',
  unreadableKind: null,
  differences: [],
  modelOnly: [],
  conflicts: [],
  conflictsUnreadableKind: null,
  ...overrides
})

/** A model-only field, held by the registration, explained by a sibling. */
const registrationField = (overrides = {}) => ({
  path: 'registration.siteName',
  reason: 'SiblingHoldsValue',
  explained: true,
  level: 'registration',
  personal: false,
  modelValue: 'Furnace Works',
  siblings: [
    { applicationId: SIBLING, value: 'same' },
    { applicationId: OLDER, value: 'blank' }
  ],
  registrationHistory: {
    registrationId: REGISTRATION,
    firstSet: {
      version: 1,
      validFrom: '2026-10-01T09:00:00Z',
      reason: 'ApplicationApproved',
      change: 'set'
    },
    laterChanges: [
      {
        version: 3,
        validFrom: '2026-11-01T10:00:00Z',
        reason: 'SiteRenamed',
        change: 'changed'
      },
      {
        version: 4,
        validFrom: '2026-11-20T09:14:00Z',
        reason: 'SiteRemoved',
        change: 'cleared'
      }
    ]
  },
  organisationSource: null,
  ...overrides
})

/** A model-only field held by the organisation, which has no history. */
const organisationField = (overrides = {}) => ({
  path: 'organisation.tradingName',
  reason: 'SeededFromReEx',
  explained: true,
  level: 'organisation',
  personal: true,
  modelValue: null,
  siblings: [],
  registrationHistory: null,
  organisationSource: {
    system: 'ReEx',
    importedAt: '2026-09-01T08:00:00Z',
    updatedAt: '2026-11-20T09:14:03.123Z',
    versioned: false
  },
  ...overrides
})

const comparison = (overrides = {}) => ({
  lookupBy: 'applicationId',
  lookupValue: APPLICATION,
  legacyState: 'current',
  applicationsLeftOut: 0,
  groups: [
    {
      organisationId: ORGANISATION,
      registrationId: REGISTRATION,
      applications: [compared()]
    }
  ],
  ...overrides
})

// The comparison of one application, in a group of its own.
const comparisonOf = (application) =>
  comparison({
    groups: [
      {
        organisationId: ORGANISATION,
        registrationId: REGISTRATION,
        applications: [application]
      }
    ]
  })

const problem = (status, code) => HttpResponse.json({ code }, { status })

const text = ($, selector) => $(selector).text().replaceAll(/\s+/g, ' ').trim()
const texts = ($, selector) =>
  $(selector)
    .map((_i, el) => $(el).text().replaceAll(/\s+/g, ' ').trim())
    .get()
const hrefs = ($, selector) =>
  $(selector)
    .map((_i, a) => $(a).attr('href'))
    .get()

// A summary list as [key, value] pairs, as a user reads it.
const summary = ($, list) =>
  $(list)
    .find('.govuk-summary-list__row')
    .map((_i, row) => [
      [
        text($, $(row).find('dt')),
        $(row).find('dd').text().replaceAll(/\s+/g, ' ').trim()
      ]
    ])
    .get()

// A table body's rows, each as its cells' text.
const tableRows = ($, table) =>
  $(table)
    .find('tbody tr')
    .map((_i, tr) => [
      $(tr)
        .find('th, td')
        .map((_j, td) => $(td).text().trim())
        .get()
    ])
    .get()

const searchAudits = () =>
  vi
    .mocked(audit)
    .mock.calls.map(([event]) => event)
    .filter((event) => event.event.action === SEARCH_AUDIT)

const errorLogs = (logs) => logs.filter(({ level }) => level === 'error')

describe('Comparing Legacy applications with the model (RA-931)', () => {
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

  const get = async (url, headers = {}) => {
    const response = await server.inject({
      url,
      headers: { cookie, ...headers }
    })
    return { response, $: cheerio.load(response.payload) }
  }

  const serve = (respond = () => HttpResponse.json(comparison())) =>
    useFakeOperatorJourney(API, respond)

  describe('the form', () => {
    test('with nothing asked, offers the five identifiers and a box for the value, asks the backend nothing and audits nothing', async () => {
      const requests = serve()

      const { response, $ } = await get(PAGE)

      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(text($, 'h1')).toBe('Legacy vs model')
      expect(
        texts($, '[data-testid="lookup-form"] .govuk-radios__label')
      ).toEqual([
        'Application ID',
        'Registration number',
        'Accreditation number',
        'Organisation number',
        'Organisation ID (ReEx)'
      ])
      expect($('[data-testid="lookup-form"] .govuk-radios')).toHaveLength(1)
      expect(
        $('[data-testid="lookup-form"] .govuk-radios').hasClass(
          'govuk-radios--inline'
        )
      ).toBe(false)
      expect($('input[name="by"]:checked')).toHaveLength(0)
      expect($('input#value').attr('name')).toBe('value')
      expect($('[data-testid="looked-up"]')).toHaveLength(0)
      expect(requests).toHaveLength(0)
      expect(searchAudits()).toEqual([])
    })

    test('looks up by the identifier chosen, keeping the choice and the value on the page', async () => {
      const requests = serve()

      const { response, $ } = await get(
        `${PAGE}?by=registrationNumber&value=+R25ER5003180009GL+`
      )

      expect(response.statusCode).toBe(200)
      expect([...new URL(requests[0].url).searchParams]).toEqual([
        ['registrationNumber', 'R25ER5003180009GL']
      ])
      expect($('input[name="by"]:checked').val()).toBe('registrationNumber')
      expect($('input#value').val()).toBe('R25ER5003180009GL')
      expect(text($, '[data-testid="looked-up"]')).toBe(
        'Results for registration number R25ER5003180009GL'
      )
    })

    test.each([
      [
        'applicationId',
        APPLICATION.toUpperCase(),
        APPLICATION,
        'application ID'
      ],
      [
        'registrationNumber',
        'R25ER5003180009GL',
        'R25ER5003180009GL',
        'registration number'
      ],
      [
        'accreditationNumber',
        'A27ER5003180009GL',
        'A27ER5003180009GL',
        'accreditation number'
      ],
      ['organisationNumber', '500318', '500318', 'organisation number'],
      // The largest whole number the backend holds.
      ['organisationNumber', '2147483647', '2147483647', 'organisation number'],
      [
        'organisationId',
        'a7d1c2e3-0000-4000-8000-000000000718',
        'a7d1c2e3-0000-4000-8000-000000000718',
        'organisation ID (ReEx)'
      ]
    ])(
      'a link by %s asks the backend by that identifier alone, and audits the lookup as a search',
      async (by, sent, asked, words) => {
        const requests = serve()

        const { response, $ } = await get(
          `${PAGE}?${new URLSearchParams([[by, sent]])}`
        )

        expect(response.statusCode).toBe(200)
        expect(response.headers['cache-control']).toBe('no-store')
        expect(requests).toHaveLength(1)
        expect([...new URL(requests[0].url).searchParams]).toEqual([
          [by, asked]
        ])
        expect(requests[0].headers.get('x-cdp-client-id')).toBeTruthy()
        expect(text($, '[data-testid="looked-up"]')).toBe(
          `Results for ${words} ${asked}`
        )
        expect($('input[name="by"]:checked').val()).toBe(by)
        expect(searchAudits()).toEqual([
          {
            event: { category: 'search', action: SEARCH_AUDIT },
            context: { lookupBy: by, lookupValue: asked },
            user: {
              id: supportUser.oid,
              email: supportUser.preferred_username
            }
          }
        ])
      }
    )

    test.each([
      [
        'no identifier chosen',
        '?value=R25ER5003180009GL',
        [['Select what to look up by', '#by']],
        { by: undefined, value: 'R25ER5003180009GL' }
      ],
      [
        'an identifier the page does not offer',
        '?by=postcode&value=HX7',
        [['Select what to look up by', '#by']],
        { by: undefined, value: 'HX7' }
      ],
      [
        'an application ID that is not 24 hex characters',
        '?by=applicationId&value=not-an-id',
        [
          [
            'Enter an application ID: 24 characters, the digits 0 to 9 and the letters a to f',
            '#value'
          ]
        ],
        { by: 'applicationId', value: 'not-an-id' }
      ],
      [
        'an empty registration number',
        '?by=registrationNumber&value=',
        [['Enter a registration number', '#value']],
        { by: 'registrationNumber', value: '' }
      ],
      [
        'an accreditation number of hidden characters',
        '?by=accreditationNumber&value=A27%07ER',
        [['Enter an accreditation number', '#value']],
        { by: 'accreditationNumber', value: 'A27\u0007ER' }
      ],
      [
        'an organisation number with letters',
        '?by=organisationNumber&value=50031A',
        [
          [
            'Enter an organisation number: digits only, no larger than 2147483647',
            '#value'
          ]
        ],
        { by: 'organisationNumber', value: '50031A' }
      ],
      [
        'an organisation number above the largest the backend holds',
        '?by=organisationNumber&value=2147483648',
        [
          [
            'Enter an organisation number: digits only, no larger than 2147483647',
            '#value'
          ]
        ],
        { by: 'organisationNumber', value: '2147483648' }
      ],
      [
        'an organisation number of more digits than a number can have',
        '?organisationNumber=99999999999999999999',
        [
          [
            'Enter an organisation number: digits only, no larger than 2147483647',
            '#value'
          ]
        ],
        { by: 'organisationNumber', value: '99999999999999999999' }
      ],
      [
        'an organisation ID of more than 100 characters',
        `?by=organisationId&value=${'a'.repeat(101)}`,
        [['Enter an organisation ID', '#value']],
        { by: 'organisationId', value: 'a'.repeat(101) }
      ],
      [
        'two values in the one box',
        '?by=registrationNumber&value=R1&value=R2',
        [['Enter a registration number', '#value']],
        { by: 'registrationNumber', value: 'R1' }
      ],
      [
        'a link with an application ID that could not be one',
        '?applicationId=xyz',
        [
          [
            'Enter an application ID: 24 characters, the digits 0 to 9 and the letters a to f',
            '#value'
          ]
        ],
        { by: 'applicationId', value: 'xyz' }
      ],
      [
        'a link with two identifiers',
        `?applicationId=${APPLICATION}&organisationNumber=500318`,
        [['Look up by one identifier at a time', '#by']],
        { by: undefined, value: undefined }
      ],
      [
        'a link with a parameter the page does not take',
        '?postcode=HX7',
        [['Look up by one identifier at a time', '#by']],
        { by: undefined, value: undefined }
      ],
      [
        'an identifier chosen with no box',
        '?by=applicationId',
        [['Select what to look up by', '#by']],
        { by: undefined, value: undefined }
      ]
    ])(
      '%s shows the form again with what is wrong, and asks the backend nothing',
      async (_case, query, expected, form) => {
        const requests = serve()

        const { response, $ } = await get(`${PAGE}${query}`)

        expect(response.statusCode).toBe(400)
        expect(response.headers['cache-control']).toBe('no-store')
        expect($('title').text().trim()).toMatch(/^Error: Legacy vs model/)
        expect(
          $('.govuk-error-summary__list a')
            .map((_i, a) => [[$(a).text().trim(), $(a).attr('href')]])
            .get()
        ).toEqual(expected)
        expect($('input[name="by"]:checked').val()).toBe(form.by)
        expect($('input#value').val()).toBe(form.value)
        expect(requests).toHaveLength(0)
        expect(searchAudits()).toEqual([])
      }
    )
  })

  describe('the comparison', () => {
    test('shows each registration group, headed by its registration and organisation, with its applications as the backend orders them: the first, treated as newest, tagged', async () => {
      serve(() =>
        HttpResponse.json(
          comparison({
            groups: [
              {
                organisationId: ORGANISATION,
                registrationId: REGISTRATION,
                applications: [
                  compared(),
                  compared({
                    applicationId: SIBLING,
                    applicationStatus: 'Withdrawn',
                    outcome: 'notMigrated'
                  })
                ]
              },
              {
                // A Legacy document with no organisation id (RA-931).
                organisationId: null,
                registrationId: null,
                applications: [
                  compared({
                    applicationId: OLDER,
                    applicationStatus: null,
                    updatedAt: null,
                    registrationReference: null,
                    accreditationReference: ''
                  })
                ]
              }
            ]
          })
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(texts($, '[data-testid="group-heading"]')).toEqual([
        `Registration ${REGISTRATION}`,
        'No registration ID: a group of one'
      ])
      expect(texts($, '[data-testid="group-organisation"]')).toEqual([
        `Organisation ID ${ORGANISATION}`,
        'Organisation ID not held: the Legacy application holds none'
      ])
      expect(texts($, '[data-testid="application-link"]')).toEqual([
        APPLICATION,
        SIBLING,
        OLDER
      ])
      // The first of each group, and no other, is the one the migration
      // treats as newest.
      expect(
        $('[data-testid="application"]')
          .map((_i, app) => $(app).find('[data-testid="newest"]').length)
          .get()
      ).toEqual([1, 0, 1])
      expect(texts($, '[data-testid="newest"]')).toEqual([
        'Treated as newest',
        'Treated as newest'
      ])
      expect(
        text($, 'main > .govuk-grid-row p.govuk-body, main p.govuk-body')
      ).toContain('approved first, then most recently updated')
      expect(text($, 'body')).not.toContain('newest first')
      expect(hrefs($, '[data-testid="application-link"]')).toEqual([
        `/accreditation-applications/${APPLICATION}`,
        `/accreditation-applications/${SIBLING}`,
        `/accreditation-applications/${OLDER}`
      ])
      const [first, second, third] = $('[data-testid="application-details"]')
      expect(summary($, first)).toEqual([
        ['Status', 'Approved'],
        ['Registration number', 'R25ER5003180009GL'],
        ['Accreditation number', 'A27ER5003180009GL'],
        ['Last updated', '3 Dec 2026, 15:12']
      ])
      expect($(first).find('.govuk-tag').attr('class')).toContain(
        'govuk-tag--green'
      )
      expect(summary($, second)[0]).toEqual(['Status', 'Withdrawn'])
      expect(summary($, third)).toEqual([
        ['Status', 'None'],
        ['Registration number', 'None'],
        ['Accreditation number', 'None'],
        ['Last updated', 'Not recorded']
      ])
    })

    test.each([
      ['matching', 'Matching', 'govuk-tag--green'],
      ['acceptedConflicts', 'Accepted conflicts', 'govuk-tag--blue'],
      ['withDifferences', 'With differences', 'govuk-tag--red'],
      ['notMigrated', 'Not migrated', 'govuk-tag--grey'],
      ['unreadable', 'Unreadable', 'govuk-tag--orange']
    ])(
      'an application whose outcome is %s is tagged "%s" in its colour',
      async (outcome, words, colour) => {
        serve(() => HttpResponse.json(comparisonOf(compared({ outcome }))))

        const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

        expect(text($, '[data-testid="outcome"]')).toBe(words)
        expect($('[data-testid="outcome"]').attr('class')).toContain(colour)
        expect($('[data-testid="all-as-expected"]')).toHaveLength(
          outcome === 'matching' ? 1 : 0
        )
      }
    )

    test('headings go down a level at a time: the results, each group within them, each application within its group, and its sections within it', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              modelOnly: [registrationField()],
              conflicts: [{ id: CONFLICT, kind: 'InterimSiteRenumbered' }]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(
        $('main')
          .find('h1, h2, h3, h4, h5, h6')
          .map((_i, h) => [
            [h.tagName, $(h).text().replaceAll(/\s+/g, ' ').trim()]
          ])
          .get()
      ).toEqual([
        ['h1', 'Legacy vs model'],
        ['h2', `Results for application ID ${APPLICATION}`],
        ['h3', `Registration ${REGISTRATION}`],
        ['h4', `Application ${APPLICATION}`],
        ['h5', 'Values only the model holds'],
        ['h6', 'registration.siteName'],
        ['h5', 'Migration conflicts']
      ])
    })

    test("an application's outcome tag follows its heading, not inside it", async () => {
      serve()

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      const heading = $('[data-testid="application-heading"]')
      expect(heading.find('.govuk-tag')).toHaveLength(0)
      expect(text($, heading)).toBe(`Application ${APPLICATION}`)
      expect(heading.next().find('[data-testid="outcome"]').text().trim()).toBe(
        'Matching'
      )
    })

    test('a matching application says all is as expected, and shows no differences', async () => {
      serve()

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="all-as-expected"]')).toBe('All as expected')
      expect($('[data-testid="differences"]')).toHaveLength(0)
      expect($('[data-testid="model-only-field"]')).toHaveLength(0)
      expect($('[data-testid="conflicts"]')).toHaveLength(0)
    })

    test('an unreadable application says why it could not be read', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({ outcome: 'unreadable', unreadableKind: 'LegacyInvalid' })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="unreadable-kind"]')).toBe(
        'Could not be read: LegacyInvalid'
      )
    })

    test('conflicts that could not be read say so, rather than that there are none', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({ conflictsUnreadableKind: 'MongoBsonInvalid' })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="conflicts-unreadable"]')).toBe(
        'Could not be read: MongoBsonInvalid'
      )
      expect($('[data-testid="conflicts"]')).toHaveLength(0)
      expect(text($, '[data-testid="outcome"]')).toBe('Matching')
    })

    test('a backend that sends no conflictsUnreadableKind still renders the page', async () => {
      const { conflictsUnreadableKind, ...older } = compared()
      serve(() => HttpResponse.json(comparisonOf(older)))

      const { response, $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(conflictsUnreadableKind).toBeNull()
      expect(response.statusCode).toBe(200)
      expect($('[data-testid="conflicts-unreadable"]')).toHaveLength(0)
    })

    test('a reason for being unreadable is only shown for an unreadable application', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(compared({ unreadableKind: 'LegacyInvalid' }))
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect($('[data-testid="unreadable-kind"]')).toHaveLength(0)
    })

    test('lists each difference with its field, kind, whether a conflict accepted it, and the values sent, masked as the field is masked, or Withheld', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              differences: [
                {
                  path: 'materialType',
                  kind: 'differs',
                  acceptedByConflict: true,
                  legacyValue: 'Glass',
                  modelValue: 'Plastic'
                },
                {
                  path: 'submitterContactDetails.fullName',
                  kind: 'differs',
                  acceptedByConflict: false,
                  legacyValue: null,
                  modelValue: null
                },
                {
                  // The backend sends no value for a path inside a list; if
                  // one did, it would still be masked as its field is.
                  path: 'overseasSites.sites[].siteAddress',
                  kind: 'differs',
                  acceptedByConflict: false,
                  legacyValue: '1 Main St, Rotterdam',
                  modelValue: '2 Dock Road, Antwerp'
                },
                {
                  path: 'overseasSites.sites[].siteName',
                  kind: 'differs',
                  acceptedByConflict: false,
                  legacyValue: null,
                  modelValue: null
                },
                {
                  path: 'submitterContactDetails.email',
                  kind: 'differs',
                  acceptedByConflict: false,
                  legacyValue: 'mary@example.com',
                  modelValue: null
                },
                {
                  path: 'registration.siteName',
                  kind: 'modelOnly',
                  acceptedByConflict: false,
                  legacyValue: null,
                  modelValue: null
                },
                {
                  path: 'permitNumbers',
                  kind: 'legacyOnly',
                  acceptedByConflict: false,
                  // A list is sent as its JSON.
                  legacyValue: '["EPR/AB1234"]',
                  modelValue: null
                },
                {
                  path: 'submitterContactDetails.phone',
                  kind: 'legacyOnly',
                  acceptedByConflict: true,
                  legacyValue: null,
                  modelValue: null
                }
              ]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(texts($, '[data-testid="differences"] thead th')).toEqual([
        'Field',
        'Kind',
        'Explanation',
        'Accepted by a conflict',
        'Legacy value',
        'Model value'
      ])
      expect(tableRows($, '[data-testid="differences"]')).toEqual([
        [
          'materialType',
          'Differs',
          'Not explained by this tool',
          'Yes',
          'Glass',
          'Plastic'
        ],
        [
          'submitterContactDetails.fullName',
          'Differs',
          'Not explained by this tool',
          'No',
          'Withheld',
          'Withheld'
        ],
        [
          'overseasSites.sites[].siteAddress',
          'Differs',
          'Not explained by this tool',
          'No',
          '1 M*** S*, R********',
          '2 D*** R***, A******'
        ],
        [
          'overseasSites.sites[].siteName',
          'Differs',
          'Not explained by this tool',
          'No',
          'Inside a list: not shown',
          'Inside a list: not shown'
        ],
        [
          'submitterContactDetails.email',
          'Differs',
          'Not explained by this tool',
          'No',
          'm***@e******.com',
          'Withheld'
        ],
        [
          'registration.siteName',
          'Only in the model',
          'See values only the model holds',
          'No',
          'Not held',
          'Withheld'
        ],
        [
          'permitNumbers',
          'Legacy only',
          'Not explained by this tool',
          'No',
          '["EPR/AB1234"]',
          'Not held'
        ],
        [
          'submitterContactDetails.phone',
          'Legacy only',
          'Not explained by this tool',
          'Yes',
          'Withheld',
          'Not held'
        ]
      ])
      // Each row is named by its field, for screen readers.
      expect(
        texts($, '[data-testid="differences"] tbody th[scope="row"]')
      ).toEqual([
        'materialType',
        'submitterContactDetails.fullName',
        'overseasSites.sites[].siteAddress',
        'overseasSites.sites[].siteName',
        'submitterContactDetails.email',
        'registration.siteName',
        'permitNumbers',
        'submitterContactDetails.phone'
      ])
      expect($('[data-testid="differences"] tbody td code')).toHaveLength(0)
      expect(text($, 'body')).not.toContain('Rotterdam')
      expect(text($, 'body')).not.toContain('mary@example.com')
    })

    test('a model-only field on the registration shows its reason, that it is explained, its value, its siblings and the versions that set and changed it', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              modelOnly: [registrationField()]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      const field = $('[data-testid="model-only-field"]')
      expect(field).toHaveLength(1)
      expect(text($, '[data-testid="model-only-path"]')).toBe(
        'registration.siteName'
      )
      expect(text($, '[data-testid="explained"]')).toBe('Explained')
      expect($('[data-testid="explained"]').attr('class')).toContain(
        'govuk-tag--green'
      )
      expect($('[data-testid="unexplained-warning"]')).toHaveLength(0)
      expect(summary($, '[data-testid="model-only-details"]')).toEqual([
        ['Reason', 'Another application in the group holds the value'],
        ['Held by', 'Registration'],
        ['Model value', 'Furnace Works'],
        ['Other applications', `${SIBLING}: Same value ${OLDER}: Blank`],
        [
          'Registration',
          `${REGISTRATION} Every version of this registration ${REGISTRATION}`
        ],
        ['First set', 'Version 1, 1 Oct 2026, 10:00: ApplicationApproved'],
        [
          'Later changes',
          'Version 3, 1 Nov 2026, 10:00: SiteRenamed (changed) Version 4, 20 Nov 2026, 09:14: SiteRemoved (cleared)'
        ]
      ])
      // The Registration's record page, on its Versions tab (RA-754): the
      // page takes the registration's entity id.
      expect(hrefs($, '[data-testid="versions-link"]')).toEqual([
        `/operator-journey/registrations/${REGISTRATION}#versions`
      ])
      expect(hrefs($, '[data-testid="sibling-link"]')).toEqual([
        `/accreditation-applications/${SIBLING}`,
        `/accreditation-applications/${OLDER}`
      ])
      expect($('[data-testid="not-versioned"]')).toHaveLength(0)
    })

    test('an unexplained model-only field is tagged red and warned about', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              modelOnly: [
                registrationField({
                  reason: 'NoSource',
                  explained: false,
                  siblings: [{ applicationId: SIBLING, value: 'differs' }],
                  registrationHistory: {
                    registrationId: REGISTRATION,
                    firstSet: null,
                    laterChanges: []
                  }
                })
              ]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="explained"]')).toBe('Unexplained')
      expect($('[data-testid="explained"]').attr('class')).toContain(
        'govuk-tag--red'
      )
      expect(text($, '[data-testid="unexplained-warning"]')).toContain(
        'Unexplained: nothing in the Legacy applications or ReEx accounts for this value.'
      )
      expect(summary($, '[data-testid="model-only-details"]')).toEqual([
        ['Reason', 'No source found'],
        ['Held by', 'Registration'],
        ['Model value', 'Furnace Works'],
        ['Other applications', `${SIBLING}: Different value`],
        [
          'Registration',
          `${REGISTRATION} Every version of this registration ${REGISTRATION}`
        ],
        ['First set', 'No version of the registration set it'],
        ['Later changes', 'None']
      ])
    })

    test.each([
      [
        'PreviousNumberOfSibling',
        'The previous number of another application in the group'
      ],
      ['DerivedFromFlag', 'Derived from a flag in the Legacy application'],
      ['SeededFromReEx', 'Seeded from ReEx'],
      ['SomethingNew', 'SomethingNew']
    ])('the reason %s is shown as "%s"', async (reason, words) => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              modelOnly: [registrationField({ reason })]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(summary($, '[data-testid="model-only-details"]')[0]).toEqual([
        'Reason',
        words
      ])
    })

    test('a model-only field on the organisation shows where the organisation came from and that it has no history, and a personal value is not shown', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              modelOnly: [
                // Sent with a value, against the contract: still not shown.
                organisationField({ modelValue: 'Harbourside Trading' })
              ]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(summary($, '[data-testid="model-only-details"]')).toEqual([
        ['Reason', 'Seeded from ReEx'],
        ['Held by', 'Organisation'],
        ['Model value', 'Personal data: not shown'],
        ['Other applications', 'None'],
        ['Source system', 'ReEx'],
        ['Imported', '1 Sept 2026, 09:00'],
        ['Last updated', '20 Nov 2026, 09:14']
      ])
      expect(text($, '[data-testid="not-versioned"]')).toBe(
        'Organisations are not versioned, so there is no history.'
      )
      expect(text($, 'body')).not.toContain('Harbourside Trading')
    })

    test('an organisation with no import date says it is not recorded, and a value the backend did not send is withheld', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              modelOnly: [
                organisationField({
                  personal: false,
                  modelValue: null,
                  organisationSource: {
                    system: 'Application',
                    importedAt: null,
                    updatedAt: '2026-11-20T09:14:03.123Z',
                    versioned: false
                  }
                })
              ]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(
        Object.fromEntries(summary($, '[data-testid="model-only-details"]'))
      ).toMatchObject({
        'Model value': 'Withheld',
        'Source system': 'Application',
        Imported: 'Not recorded'
      })
    })

    test('a model-only field projected from the application is held by the Application, with no history and no source', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'withDifferences',
              modelOnly: [
                registrationField({
                  path: 'accreditationReference',
                  reason: 'DerivedFromFlag',
                  level: 'application',
                  siblings: [],
                  registrationHistory: null,
                  organisationSource: null
                })
              ]
            })
          )
        )
      )

      const { response, $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(response.statusCode).toBe(200)
      expect(summary($, '[data-testid="model-only-details"]')).toEqual([
        ['Reason', 'Derived from a flag in the Legacy application'],
        ['Held by', 'Application'],
        ['Model value', 'Furnace Works'],
        ['Other applications', 'None']
      ])
      expect($('[data-testid="versions-link"]')).toHaveLength(0)
      expect($('[data-testid="not-versioned"]')).toHaveLength(0)
    })

    test.each([
      ['matching', {}],
      ['notMigrated', {}],
      ['unreadable', { unreadableKind: 'LegacyInvalid' }]
    ])(
      'a %s application that a migration conflict names lists the conflict, as any other outcome does',
      async (outcome, extra) => {
        serve(() =>
          HttpResponse.json(
            comparisonOf(
              compared({
                outcome,
                ...extra,
                conflicts: [{ id: CONFLICT, kind: 'DuplicateLiveApplications' }]
              })
            )
          )
        )

        const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

        expect(texts($, '[data-testid="conflict-link"]')).toEqual([
          `Duplicate live applications ${CONFLICT}`
        ])
        expect(hrefs($, '[data-testid="conflict-link"]')).toEqual([
          `/operator-journey/migration-conflicts/${CONFLICT}`
        ])
      }
    )

    test.each([
      [
        'frozen',
        'Legacy writes are switched off in this environment, so Legacy no longer changes. Differences may be expected edits made to the model since, not migration problems.'
      ],
      [
        'notDualWritten',
        'Dual write is switched off in this environment, so Legacy and the model are expected to drift. Differences may be expected edits, not migration problems.'
      ]
    ])(
      'when Legacy is %s, warns that differences may be expected edits',
      async (legacyState, words) => {
        serve(() => HttpResponse.json(comparison({ legacyState })))

        const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

        expect(text($, '[data-testid="legacy-state"]')).toBe(
          `! Warning ${words}`
        )
      }
    )

    test('when Legacy is current, says nothing about its state', async () => {
      serve()

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect($('[data-testid="legacy-state"]')).toHaveLength(0)
    })

    test('a response without its Legacy state is a failure, logged without its contents', async () => {
      serve(() =>
        HttpResponse.json({ ...comparison(), legacyState: undefined })
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="unavailable"]')).toBe(UNAVAILABLE)
      expect(errorLogs(logs)).toHaveLength(1)
    })

    test('lists the migration conflicts that name the application, each linked to its conflict page', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({
              outcome: 'acceptedConflicts',
              conflicts: [
                { id: CONFLICT, kind: 'InterimSiteRenumbered' },
                { id: OTHER_CONFLICT, kind: 'InterimSiteRenumbered' }
              ]
            })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      // Two conflicts of one kind: each link says which, its id hidden.
      expect(texts($, '[data-testid="conflict-link"]')).toEqual([
        `Interim site renumbered ${CONFLICT}`,
        `Interim site renumbered ${OTHER_CONFLICT}`
      ])
      expect(
        texts($, '[data-testid="conflict-link"] .govuk-visually-hidden')
      ).toEqual([CONFLICT, OTHER_CONFLICT])
      expect(hrefs($, '[data-testid="conflict-link"]')).toEqual([
        `/operator-journey/migration-conflicts/${CONFLICT}`,
        `/operator-journey/migration-conflicts/${OTHER_CONFLICT}`
      ])
      expect(errorLogs(logs)).toEqual([])
    })

    test('a conflict kind the page does not know is shown as sent and logged', async () => {
      serve(() =>
        HttpResponse.json(
          comparisonOf(
            compared({ conflicts: [{ id: CONFLICT, kind: 'BrandNewKind' }] })
          )
        )
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="conflict-link"]')).toBe(
        `BrandNewKind ${CONFLICT}`
      )
      expect(errorLogs(logs)).toEqual([
        {
          level: 'error',
          fields: {
            record: { type: 'migration-conflicts', id: CONFLICT },
            kind: 'BrandNewKind'
          },
          message: `${UPSTREAM} GET ${API} returned a conflict kind this page does not know`
        }
      ])
    })

    test.each([
      [
        3,
        '3 applications were found but not compared: a lookup compares at most 50 applications and stops at a time limit.'
      ],
      [
        1,
        '1 application was found but not compared: a lookup compares at most 50 applications and stops at a time limit.'
      ]
    ])(
      'when %i applications were left out, says how many were not compared',
      async (leftOut, words) => {
        serve(() =>
          HttpResponse.json(comparison({ applicationsLeftOut: leftOut }))
        )

        const { $ } = await get(`${PAGE}?organisationNumber=500318`)

        expect(text($, '[data-testid="left-out"]')).toBe(words)
      }
    )

    test('when fewer than 50 were found and the time limit left some out, the reason covers it', async () => {
      serve(() =>
        HttpResponse.json(
          comparison({
            groups: [
              {
                organisationId: ORGANISATION,
                registrationId: REGISTRATION,
                applications: [compared(), compared({ applicationId: SIBLING })]
              }
            ],
            applicationsLeftOut: 8
          })
        )
      )

      const { $ } = await get(`${PAGE}?organisationNumber=500318`)

      expect($('[data-testid="application-link"]')).toHaveLength(2)
      expect(text($, '[data-testid="left-out"]')).toBe(
        '8 applications were found but not compared: a lookup compares at most 50 applications and stops at a time limit.'
      )
      expect(text($, '[data-testid="left-out"]')).not.toContain('first 50')
    })

    test('when none were left out, says nothing about it', async () => {
      serve()

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect($('[data-testid="left-out"]')).toHaveLength(0)
    })

    test('when the identifier finds no applications, says so', async () => {
      serve(() => HttpResponse.json(comparison({ groups: [] })))

      const { $ } = await get(`${PAGE}?accreditationNumber=A27ER0000000000PL`)

      expect(text($, '[data-testid="no-applications"]')).toBe(
        'No applications found for accreditation number A27ER0000000000PL'
      )
      expect($('[data-testid="group"]')).toHaveLength(0)
    })
  })

  describe('when the backend cannot compare', () => {
    test('a failure shows the banner, keeps the form, logs the failure naming the upstream, and the lookup is still audited', async () => {
      serve(() => problem(500, 'boom'))

      const { response, $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(text($, '[data-testid="unavailable"]')).toBe(UNAVAILABLE)
      expect($('[data-testid="lookup-form"]')).toHaveLength(1)
      expect($('input#value').val()).toBe(APPLICATION)
      expect($('[data-testid="group"]')).toHaveLength(0)
      expect(errorLogs(logs)).toEqual([
        {
          level: 'error',
          fields: {
            http: { response: { status_code: 500 } },
            error: { code: 'boom', id: undefined }
          },
          message: `${UPSTREAM} GET ${API} returned 500`
        }
      ])
      expect(searchAudits()).toHaveLength(1)
    })

    test('a response it cannot read is a failure, logged without its contents', async () => {
      serve(() =>
        HttpResponse.json(comparisonOf(compared({ outcome: 'somethingElse' })))
      )

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="unavailable"]')).toBe(UNAVAILABLE)
      expect(errorLogs(logs)).toEqual([
        {
          level: 'error',
          fields: { http: { response: { status_code: 200 } } },
          message: `${UPSTREAM} GET ${API} returned a response it could not read`
        }
      ])
    })

    test('a 404 with another code is a failure, not the domain model being off', async () => {
      serve(() => problem(404, 'route_not_found'))

      const { $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(text($, '[data-testid="unavailable"]')).toBe(UNAVAILABLE)
      expect(errorLogs(logs)).toHaveLength(1)
    })

    test('an environment without the domain model switched on says so, and is not logged as a failure', async () => {
      serve(() => problem(404, 'domain_model_off'))

      const { response, $ } = await get(`${PAGE}?applicationId=${APPLICATION}`)

      expect(response.statusCode).toBe(200)
      expect(text($, '[data-testid="unavailable"]')).toBe(
        'Important The domain model is not switched on in this environment, so there is nothing to compare Legacy applications with.'
      )
      expect(errorLogs(logs)).toEqual([])
    })
  })

  describe('who can see it', () => {
    test('a signed-out user is sent to sign in', async () => {
      const response = await server.inject(
        `${PAGE}?applicationId=${APPLICATION}`
      )

      expect(response.statusCode).toBe(302)
      expect(response.headers.location).toMatch(/^\/auth\/sign-in/)
    })

    test('is refused to a user without the role, and the backend is not asked', async () => {
      const requests = serve()
      const other = await signIn(server, useFakeEntra(), userWithoutRole)

      const { response } = await get(`${PAGE}?applicationId=${APPLICATION}`, {
        cookie: other.cookie
      })

      expect(response.statusCode).toBe(403)
      expect(requests).toHaveLength(0)
      expect(searchAudits()).toEqual([])
    })
  })
})
