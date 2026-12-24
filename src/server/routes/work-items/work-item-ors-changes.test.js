// RA-947: the Regulator view of the ORS in-year change types Case management
// has besides add-ORS (new, update and withdraw an ORS), each in its
// registered and approved variants, as management-be's InYearChangeSeeder
// seeds them.
import * as cheerio from 'cheerio'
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
  WORK_ITEM_ID,
  inYearChangeResponse,
  newOrsSite,
  updateOrsSite,
  useFakeWorkItem,
  useLinkedWorkItems,
  withdrawOrsSite
} from '#/test-helpers/fake-management-be.js'
import { useLinkedRecords } from '#/test-helpers/fake-backend.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const PAGE = `/work-items/${WORK_ITEM_ID}`

const squash = (value) => value.replaceAll(/\s+/g, ' ').trim()
const text = ($, selector) => squash($(selector).text())

// The case header's meta grid as [label, value] pairs.
const caseHeaderMeta = ($) =>
  $('[data-testid="case-header-meta"] > div')
    .map((_i, item) => [
      [
        squash($(item).find('dt').text()).replace(/:$/, ''),
        squash($(item).find('dd').text())
      ]
    ])
    .get()

const summaryRows = ($, testId) =>
  $(`[data-testid="${testId}"] .govuk-summary-list__row`)
    .map((_i, row) => [
      [
        squash($(row).find('.govuk-summary-list__key').text()),
        squash($(row).find('.govuk-summary-list__value').text())
      ]
    ])
    .get()

// A Detail | Current version | Requested change table's rows, each with
// whether it is tagged Changed.
const compareRows = ($, scope, prefix = 'update-ors') =>
  $(scope)
    .find(`tr[data-testid^="${prefix}-row-"]`)
    .map((_i, row) => {
      const label = $(row).find('th').clone()
      label.find('.govuk-tag').remove()
      return [
        [
          squash(label.text()),
          squash($(row).find('td').eq(0).text()),
          squash($(row).find('td').eq(1).text()),
          $(row).find('th .govuk-tag').length > 0 ? 'Changed' : ''
        ]
      ]
    })
    .get()

const tabs = ($) =>
  $('[data-testid="case-tabs"] [data-testid^="tab-"]')
    .map((_i, tab) => $(tab).text().trim())
    .get()

describe('The Regulator view of an ORS in-year change', () => {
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

  const errorLogs = () =>
    logs.filter(({ level }) => level === 'error').map(({ message }) => message)

  const show = async (workItem, query = '') => {
    useFakeWorkItem({ workItem: () => HttpResponse.json(workItem) })
    const response = await server.inject({
      url: `${PAGE}${query}`,
      headers: { cookie }
    })
    return { response, $: cheerio.load(response.payload) }
  }

  describe('a new registered ORS', () => {
    const newRegistered = (overrides, payload) =>
      inYearChangeResponse(
        'add-new-overseas-site',
        newOrsSite({ selected: false }),
        overrides,
        payload
      )

    test('has the ORS case header, with the registration number and no charge, and the add-ORS tabs', async () => {
      const { response, $ } = await show(newRegistered())

      expect(response.statusCode).toBe(200)
      expect($('[data-testid="regulator-view-unsupported"]')).toHaveLength(0)
      expect(text($, '[data-testid="case-header-accreditation-ref"]')).toBe(
        'IYC-ORS-2026-9014'
      )
      expect(text($, '[data-testid="case-header-title"]')).toBe(
        'Lyon Polymer Recovery SAS (005)'
      )
      expect(caseHeaderMeta($)).toEqual([
        ['Application type', 'New registered ORS'],
        ['Status', 'Not started'],
        ['Assigned to', 'M***** C*********'],
        ['Due date', '—'],
        ['Registration number', 'R26EX5005010001PL'],
        ['Material', 'Plastic'],
        ['Charge', '—'],
        ['Payment date', '—'],
        ['Submitted by', 'H***** L**'],
        ['Submitted on', '01 Oct 2026']
      ])
      expect(tabs($)).toEqual(['Application summary', 'Application history'])
      expect(errorLogs()).toEqual([])
    })

    test('shows the details the operator asked to register, with no accreditation answers, BES evidence or interim sites', async () => {
      const { $ } = await show(newRegistered())

      expect(text($, '[data-testid="application-details-heading"]')).toBe(
        'Application details'
      )
      expect(summaryRows($, 'requested-details')).toEqual([
        ['ORS ID', '005'],
        ['Site name', 'Lyon Polymer Recovery SAS'],
        ['Location', '1 R** d* P***, L***, France'],
        ['Coordinates', '45.7640, 4.8357'],
        ['Contact name', 'M**** D*****'],
        ['Contact email', 'm***@e******.com'],
        ['Contact phone number', '+33 4 555 0105'],
        ['Operation code', 'R3']
      ])
      expect($('[data-testid="application-valid-from"]')).toHaveLength(0)
      expect($('[data-testid="interim-sites"]')).toHaveLength(0)
    })
  })

  describe('a new approved ORS', () => {
    const newApproved = (overrides, payload) =>
      inYearChangeResponse(
        'add-new-overseas-site',
        newOrsSite({ selected: true }),
        overrides,
        payload
      )

    test('has the ORS case header, with the accreditation number and its own charge', async () => {
      const { $ } = await show(newApproved({}, { paymentDate: '2026-10-02' }))

      expect(text($, '[data-testid="case-header-title"]')).toBe(
        'Lyon Polymer Recovery SAS (005)'
      )
      expect(caseHeaderMeta($)).toEqual([
        ['Application type', 'New approved ORS'],
        ['Status', 'Not started'],
        ['Assigned to', 'M***** C*********'],
        ['Due date', '—'],
        ['Accreditation number', 'A26EX5005010001PL'],
        ['Material', 'Plastic'],
        ['Charge', '£328.00'],
        ['Payment date', '02 Oct 2026'],
        ['Submitted by', 'H***** L**'],
        ['Submitted on', '01 Oct 2026']
      ])
      expect(tabs($)).toEqual(['Application summary', 'Application history'])
    })

    test('adds the accreditation answers, BES evidence and the interim sites it adds, and the Valid from date once approved', async () => {
      const { $ } = await show(
        newApproved(
          { stateId: 'approved-pending-contact' },
          { effectiveDate: '2026-11-01' }
        )
      )

      expect(summaryRows($, 'application-valid-from')).toEqual([
        ['Valid from date', '01 Nov 2026']
      ])
      expect(summaryRows($, 'requested-details').slice(8)).toEqual([
        ['Basel/OECD codes', 'B3011'],
        [
          'Arrangements for rejected or returned loads',
          'Rejected loads are returned to the UK exporter.'
        ],
        ['Conditions of export', 'Yes'],
        [
          'Evidence of broadly equivalent standards',
          'bes-evidence.pdf Valid from: 01 Jan 2026 Valid to: 31 Dec 2027'
        ]
      ])
      expect(text($, '[data-testid="interim-sites-heading"]')).toBe(
        'Interim sites (1)'
      )
      expect(text($, '[data-testid="interim-site-name"]')).toBe(
        'Lyon Transfer Depot'
      )
      expect(summaryRows($, 'interim-sites')).toEqual([
        ['Site number', '—'],
        ['Location', '1 Q*** S*****, L***, France'],
        ['Contact name', 'A*** M*****'],
        ['Contact email', 'a***@e******.com'],
        ['Contact phone number', '0123456789'],
        ['Operation code', 'R13']
      ])
      expect(errorLogs()).toEqual([])
    })
  })

  describe('an approved ORS update', () => {
    const updateApproved = (overrides, payload, site = {}) =>
      inYearChangeResponse(
        'update-overseas-site',
        { ...updateOrsSite({ selected: true }), ...site },
        overrides,
        payload
      )

    test('has the ORS case header, with the accreditation number and no charge', async () => {
      const { $ } = await show(updateApproved())

      expect(text($, '[data-testid="case-header-title"]')).toBe(
        'Lyon Polymer Recovery SAS (005)'
      )
      expect(caseHeaderMeta($).slice(0, 1)).toEqual([
        ['Application type', 'Update approved ORS']
      ])
      expect(caseHeaderMeta($).slice(4, 8)).toEqual([
        ['Accreditation number', 'A26EX5005010001PL'],
        ['Material', 'Plastic'],
        ['Charge', '—'],
        ['Payment date', '—']
      ])
      expect(tabs($)).toEqual(['Application summary', 'Application history'])
    })

    test("compares the ORS's current details with the requested ones, marking each change", async () => {
      const { $ } = await show(updateApproved())

      expect(text($, '[data-testid="update-ors-intro"]')).toBe(
        'The operator wants to change the details of ORS 005, which is on their 2026 accreditation. Each changed detail is marked.'
      )
      expect(
        $('[data-testid^="update-ors-group-"] caption')
          .map((_i, caption) => $(caption).text().trim())
          .get()
      ).toEqual(['Site details', 'Contact details', 'Operations'])
      expect(compareRows($, '[data-testid^="update-ors-group-"]')).toEqual([
        ['ORS ID', '005', '005', ''],
        [
          'Site name',
          'Lyon Polymer Recovery SAS',
          'Lyon Polymer Recovery SAS',
          ''
        ],
        [
          'Location',
          '1 R** d* P***, L***, France',
          '1 R** d* P***, L***, France',
          ''
        ],
        ['Coordinates', '45.7640, 4.8357', '45.7640, 4.8357', ''],
        ['Contact name', 'M**** D*****', 'A*** M*****', 'Changed'],
        ['Contact email', 'm***@e******.com', 'm***@e******.com', ''],
        ['Contact phone number', '+33 4 555 0105', '+33 4 555 0105', ''],
        ['Operation code', 'R3', 'R3', ''],
        ['Basel/OECD codes', 'B3011', 'B3011', ''],
        [
          'Arrangements for rejected or returned loads',
          'Rejected loads are returned to the UK exporter.',
          'Rejected loads are returned to the UK exporter.',
          ''
        ],
        ['Conditions of export', 'Yes', 'Yes', '']
      ])
      expect(errorLogs()).toEqual([])
    })

    test('lists its BES evidence, marking the files the update adds', async () => {
      const { $ } = await show(
        updateApproved(
          {},
          {},
          {
            addedBesEvidence: {
              files: [{ filename: 'new-bes.pdf', scanStatus: 'Clean' }]
            }
          }
        )
      )

      expect(
        $('[data-testid="update-ors-bes-evidence"] li')
          .map((_i, item) => squash($(item).text()))
          .get()
      ).toEqual([
        'bes-evidence.pdf Valid from: 01 Jan 2026 Valid to: 31 Dec 2027',
        'NEW: new-bes.pdf Valid from: — Valid to: —'
      ])
    })

    test('says when the ORS has no BES evidence', async () => {
      const { $ } = await show(
        updateApproved({}, {}, { besEvidence: undefined })
      )

      expect(
        text(
          $,
          '[data-testid="update-ors-bes-evidence"] [data-testid="app-detail-documents-none"]'
        )
      ).toBe('No documents uploaded.')
    })

    test('shows each interim site with what the update does to it', async () => {
      const { $ } = await show(updateApproved())

      const interimSite = $('[data-testid="update-ors-interim-site"]')
      expect(interimSite).toHaveLength(1)
      expect(interimSite.attr('open')).toBeDefined()
      expect(text($, '[data-testid="update-ors-interim-site-title"]')).toBe(
        'Interim site 1: Lyon Port Hub'
      )
      expect(text($, '[data-testid="update-ors-interim-site-tag"]')).toBe(
        'Changed'
      )
      expect(compareRows($, interimSite, 'update-ors-interim')).toEqual([
        ['Site name', 'Lyon Transfer Hub', 'Lyon Port Hub', 'Changed'],
        ['Site number', '001', '001', ''],
        [
          'Location',
          '1 Q*** S*****, L***, France',
          '1 Q*** S*****, L***, France',
          ''
        ],
        ['Contact name', 'A*** M*****', 'A*** M*****', ''],
        ['Contact email', 'a***@e******.com', 'a***@e******.com', ''],
        ['Contact phone number', '0123456789', '0123456789', ''],
        ['Operation code', 'R13', 'R13', '']
      ])
    })
    test('shows interim sites it leaves, removes, adds, and changes that have since gone, each as it stands', async () => {
      const interim = (siteId, siteNumber, siteName) => ({
        siteId,
        siteNumber,
        siteName,
        country: 'France'
      })
      const { $ } = await show(
        updateApproved(
          {},
          {},
          {
            interimSites: [
              interim(1, '001', 'Lyon Hub'),
              interim(2, '002', 'Leaving Hub'),
              interim(undefined, '003', 'Unnumbered Hub')
            ],
            interimSiteChanges: [
              null,
              { action: 'remove', interimSiteId: 2 },
              {
                action: 'change',
                interimSiteId: 99,
                previous: { siteName: 'Gone Hub' },
                proposed: { siteName: 'Gone Hub renamed' }
              },
              {
                action: 'add',
                proposed: { siteName: 'New Hub', country: 'France' }
              },
              { action: 'add' }
            ]
          }
        )
      )

      expect(
        $('[data-testid="update-ors-interim-site"]')
          .map((_i, section) => [
            [
              squash(
                $(section)
                  .find('[data-testid="update-ors-interim-site-title"]')
                  .text()
              ),
              squash(
                $(section)
                  .find('[data-testid="update-ors-interim-site-tag"]')
                  .text()
              ),
              $(section).attr('open') === undefined ? 'closed' : 'open',
              squash(
                $(section)
                  .find('[data-testid="update-ors-interim-site-note"]')
                  .text()
              )
            ]
          ])
          .get()
      ).toEqual([
        ['Interim site 1: Lyon Hub', 'No changes', 'closed', ''],
        [
          'Interim site 2: Leaving Hub',
          'Removed',
          'open',
          'The operator wants to remove this interim site.'
        ],
        ['Interim site 3: Unnumbered Hub', 'No changes', 'closed', ''],
        ['Interim site 4: Gone Hub renamed', 'Changed', 'open', ''],
        [
          'Interim site 5: New Hub',
          'New interim site',
          'open',
          'This interim site is new. There is no previous version to compare it with.'
        ],
        [
          'Interim site 6: —',
          'New interim site',
          'open',
          'This interim site is new. There is no previous version to compare it with.'
        ]
      ])
      expect(
        $('[data-change="removed"] .govuk-summary-list__row')
          .slice(0, 2)
          .map((_i, row) => [
            [squash($(row).find('dt').text()), squash($(row).find('dd').text())]
          ])
          .get()
      ).toEqual([
        ['Site number', '002'],
        ['Location', 'France']
      ])
    })

    test('shows the site as it stands on both sides when the update records no details, or year', async () => {
      const { $ } = await show(
        updateApproved(
          {},
          { accreditationYear: undefined },
          {
            previous: undefined,
            proposed: undefined,
            interimSiteChanges: undefined
          }
        )
      )

      expect(text($, '[data-testid="update-ors-intro"]')).toBe(
        'The operator wants to change the details of ORS 005, which is on their accreditation. Each changed detail is marked.'
      )
      expect(
        compareRows($, '[data-testid^="update-ors-group-"]').filter(
          ([, , , changed]) => changed
        )
      ).toEqual([])
      expect(text($, '[data-testid="update-ors-interim-site-tag"]')).toBe(
        'No changes'
      )
    })

    // An approved ORS that held no Basel codes, recycling operations or
    // conditions of export, and an update that adds them: the operator
    // backend sends them in `proposed` only.
    const heldNone = (added) =>
      updateApproved(
        {},
        {},
        {
          operationCodes: [],
          code1: null,
          conditionsOfExport: null,
          proposed: {
            ...updateOrsSite({ selected: true }).proposed,
            ...added
          }
        }
      )

    test('shows the Basel codes, recycling operations and conditions of export an update adds to an ORS that held none as changes', async () => {
      const { $ } = await show(
        heldNone({
          code1: 'B1010',
          code2: 'B1020',
          operationCodes: ['R3'],
          conditionsOfExport: false
        })
      )

      expect(
        compareRows($, '[data-testid^="update-ors-group-"]').filter(
          ([, , , changed]) => changed
        )
      ).toEqual([
        ['Contact name', 'M**** D*****', 'A*** M*****', 'Changed'],
        ['Operation code', '—', 'R3', 'Changed'],
        ['Basel/OECD codes', '—', 'B1010, B1020', 'Changed'],
        ['Conditions of export', '—', 'No', 'Changed']
      ])
    })

    test('leaves a value the update does not add as the ORS has it, unchanged', async () => {
      const { $ } = await show(heldNone({ code1: 'B1010' }))

      expect(
        compareRows($, '[data-testid^="update-ors-group-"]').filter(([label]) =>
          [
            'Operation code',
            'Basel/OECD codes',
            'Conditions of export'
          ].includes(label)
        )
      ).toEqual([
        ['Operation code', '—', '—', ''],
        ['Basel/OECD codes', '—', 'B1010', 'Changed'],
        ['Conditions of export', '—', '—', '']
      ])
    })

    test('shows a BES file with no scan status as missing it, and logs it', async () => {
      const { $ } = await show(
        updateApproved(
          {},
          {},
          {
            addedBesEvidence: { files: [{ filename: 'unscanned.pdf' }] }
          }
        )
      )

      expect(text($, '[data-testid="app-detail-scan-status-missing"]')).toBe(
        'Scan status missing'
      )
      expect(errorLogs()).toEqual([
        'epr-register-enrol-management-be work item has a document with no scan status (scanStatus)'
      ])
    })
  })

  describe('a registered ORS update', () => {
    const updateRegistered = (overrides, payload) =>
      inYearChangeResponse(
        'update-overseas-site',
        updateOrsSite({ selected: false }),
        overrides,
        payload
      )

    test('has the ORS case header, with the registration number and no charge', async () => {
      const { $ } = await show(updateRegistered())

      expect(caseHeaderMeta($).slice(0, 1)).toEqual([
        ['Application type', 'Update registered ORS']
      ])
      expect(caseHeaderMeta($).slice(4, 8)).toEqual([
        ['Registration number', 'R26EX5005010001PL'],
        ['Material', 'Plastic'],
        ['Charge', '—'],
        ['Payment date', '—']
      ])
    })

    test('compares every detail it can change, with no rejected loads, BES evidence or interim sites', async () => {
      const { $ } = await show(updateRegistered())

      expect(text($, '[data-testid="update-ors-intro"]')).toBe(
        'The operator wants to change the details of registered ORS 005. Each changed detail is marked.'
      )
      expect(compareRows($, '[data-testid^="update-ors-group-"]')).toEqual([
        ['ORS ID', '005', '005', ''],
        [
          'Site name',
          'Lyon Polymer Recovery SAS',
          'Lyon Polymer Recovery SAS (renamed)',
          'Changed'
        ],
        [
          'Location',
          '1 R** d* P***, L***, France',
          '1 R** d* P***, L***, France',
          ''
        ],
        ['Coordinates', '45.7640, 4.8357', '45.7640, 4.8357', ''],
        ['Contact name', 'M**** D*****', 'M**** D*****', ''],
        ['Contact email', 'm***@e******.com', 'm***@e******.com', ''],
        ['Contact phone number', '+33 4 555 0105', '+33 4 555 0105', ''],
        ['Operation code', 'R3', 'R3, R13', 'Changed'],
        ['Basel/OECD codes', '—', '—', ''],
        ['Conditions of export', '—', '—', '']
      ])
      expect($('[data-testid="update-ors-bes-evidence"]')).toHaveLength(0)
      expect($('[data-testid="interim-sites"]')).toHaveLength(0)
      expect(errorLogs()).toEqual([])
    })

    test("with no previous details, shows the ORS's own recycling operations as the current version", async () => {
      const { $ } = await show(
        inYearChangeResponse('update-overseas-site', {
          ...updateOrsSite({ selected: false }),
          previous: null
        })
      )

      expect(
        compareRows($, '[data-testid^="update-ors-group-"]').filter(
          ([label]) => label === 'Operation code'
        )
      ).toEqual([['Operation code', 'R3', 'R3, R13', 'Changed']])
    })
  })

  describe('an ORS withdrawal', () => {
    const withdrawal = (overrides, payload, site = {}) =>
      inYearChangeResponse(
        'withdraw-overseas-site',
        { ...withdrawOrsSite(), ...site },
        overrides,
        payload
      )

    test('has the ORS case header, with the accreditation number and no charge', async () => {
      const { $ } = await show(withdrawal())

      expect(text($, '[data-testid="case-header-title"]')).toBe(
        'Lyon Polymer Recovery SAS (005)'
      )
      expect(caseHeaderMeta($).slice(0, 1)).toEqual([
        ['Application type', 'Withdraw approved ORS']
      ])
      expect(caseHeaderMeta($).slice(4, 8)).toEqual([
        ['Accreditation number', 'A26EX5005010001PL'],
        ['Material', 'Plastic'],
        ['Charge', '—'],
        ['Payment date', '—']
      ])
      expect(tabs($)).toEqual(['Application summary', 'Application history'])
    })

    test('shows the ORS being withdrawn and its interim sites, saying approval removes them all', async () => {
      const { $ } = await show(withdrawal())

      expect(text($, '[data-testid="withdraw-ors-intro"]')).toBe(
        'The operator wants to withdraw ORS 005 from their 2026 accreditation.'
      )
      expect($('[data-testid="application-valid-to"]')).toHaveLength(0)
      expect(summaryRows($, 'application-details')).toEqual([
        ['Site name', 'Lyon Polymer Recovery SAS'],
        ['Location', '1 R** d* P***, L***, France'],
        ['ORS ID', '005'],
        ['Coordinates', '45.7640, 4.8357'],
        ['Contact name', 'M**** D*****'],
        ['Contact email', 'm***@e******.com'],
        ['Contact phone number', '+33 4 555 0105'],
        ['Operation code', 'R3'],
        ['Basel/OECD codes', 'B3011'],
        [
          'Arrangements for rejected or returned loads',
          'Rejected loads are returned to the UK exporter.'
        ],
        ['Conditions of export', 'Yes'],
        [
          'Evidence of broadly equivalent standards',
          'bes-evidence.pdf Valid from: 01 Jan 2026 Valid to: 31 Dec 2027'
        ]
      ])
      expect(text($, '[data-testid="interim-sites-heading"]')).toBe(
        'Interim sites (1)'
      )
      expect(text($, '[data-testid="interim-sites-notice"]')).toBe(
        'Approving this withdrawal removes the overseas reprocessing site and all of its interim sites.'
      )
      expect(text($, '[data-testid="interim-site-name"]')).toBe(
        'Lyon Transfer Hub'
      )
      expect(errorLogs()).toEqual([])
    })

    test('shows the Valid to date once approved, and no interim sites when it has none', async () => {
      const { $ } = await show(
        withdrawal(
          { stateId: 'approved' },
          { effectiveDate: '2026-12-31' },
          { interimSites: [], besEvidence: { files: [] } }
        )
      )

      expect(summaryRows($, 'application-valid-to')).toEqual([
        ['Valid to date', '31 Dec 2026']
      ])
      expect(text($, '[data-testid="app-detail-value-bes-evidence"]')).toBe(
        'No documents uploaded.'
      )
      expect($('[data-testid="interim-sites"]')).toHaveLength(0)
    })
  })

  test.each([
    ['add-new-overseas-site', 'requested-details-ors-id'],
    ['update-overseas-site', 'update-ors-requested-ors-id'],
    ['withdraw-overseas-site', 'app-detail-value-ors-id']
  ])(
    'shows a %s work item with no site with the dash for each of its details',
    async (typeId, orsIdTestId) => {
      const { response, $ } = await show(
        inYearChangeResponse(typeId, {}, {}, { site: undefined })
      )

      expect(response.statusCode).toBe(200)
      expect(text($, '[data-testid="case-header-title"]')).toBe('—')
      expect(text($, `[data-testid="${orsIdTestId}"]`)).toBe('—')
      expect(errorLogs()).toEqual([])
    }
  )
})
