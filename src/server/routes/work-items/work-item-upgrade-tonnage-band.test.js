// RA-947: the Regulator view of an Upgrade tonnage in-year change, as
// management-be's TonnageBandUpgradeSeeder seeds it.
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
  upgradeTonnageBandResponse,
  useFakeWorkItem,
  useLinkedWorkItems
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

const tabs = ($) =>
  $('[data-testid="case-tabs"] [data-testid^="tab-"]')
    .map((_i, tab) => $(tab).text().trim())
    .get()

describe('The Regulator view of an Upgrade tonnage in-year change', () => {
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

  test('has a case header titled with the organisation, its accreditation number and its own charge, and the add-ORS tabs', async () => {
    const { response, $ } = await show(
      upgradeTonnageBandResponse({}, { paymentDate: '2026-10-02' })
    )

    expect(response.statusCode).toBe(200)
    expect($('[data-testid="regulator-view-unsupported"]')).toHaveLength(0)
    expect(text($, '[data-testid="case-header-accreditation-ref"]')).toBe(
      'IYC-TON-2026-9001'
    )
    expect(text($, '[data-testid="case-header-org-name"]')).toBe(
      'Thames Plastic Reprocessing Ltd'
    )
    expect(text($, '[data-testid="case-header-org-id"]')).toBe('500511')
    expect(caseHeaderMeta($)).toEqual([
      ['Application type', 'Upgrade tonnage'],
      ['Status', 'Not started'],
      ['Assigned to', 'M***** C*********'],
      ['Due date', '—'],
      ['Accreditation number', 'A26EX5005110001PL'],
      ['Material', 'Plastic'],
      ['Charge', '£1,738.00'],
      ['Payment date', '02 Oct 2026'],
      ['Submitted by', 'O***** G****'],
      ['Submitted on', '01 Oct 2026']
    ])
    expect(tabs($)).toEqual(['Application summary', 'Application history'])
    expect(errorLogs()).toEqual([])
  })

  test('titles the case header with the dash, and no organisation number, when the payload has neither', async () => {
    const { $ } = await show(
      upgradeTonnageBandResponse(
        {},
        {
          organisationName: '',
          operatorOrgNumber: null,
          // The operator backend's own id, never shown.
          operatorOrganisationId: '6716a3c09e4b2d1f8a5c7e40'
        }
      )
    )

    expect(text($, '[data-testid="case-header-org-name"]')).toBe('—')
    expect($('[data-testid="case-header-org-id"]')).toHaveLength(0)
  })

  // The tonnage band table: [Detail, Previous, Requested, requested in bold].
  const bandTable = ($) => {
    const table = $('[data-testid="upgrade-tonnage-band-table"]')
    return {
      headings: table
        .find('thead th')
        .map((_i, th) => squash($(th).text()))
        .get(),
      rows: table
        .find('tbody tr')
        .map((_i, row) => [
          [
            squash($(row).find('th').text()),
            squash($(row).find('td').eq(0).text()),
            squash($(row).find('td').eq(1).text()),
            squash($(row).find('td').eq(1).find('strong').text())
          ]
        ])
        .get()
    }
  }

  test('shows the tonnage band before and as requested, the requested band in bold', async () => {
    const { $ } = await show(upgradeTonnageBandResponse())

    expect(text($, '[data-testid="application-details-heading"]')).toBe(
      'Application details'
    )
    expect(bandTable($)).toEqual({
      headings: ['Detail', 'Previous', 'Requested'],
      rows: [
        [
          'Tonnage band',
          'Up to 500 tonnes',
          'Up to 5,000 tonnes',
          'Up to 5,000 tonnes'
        ]
      ]
    })
    expect(
      $('[data-testid="upgrade-tonnage-band-row-tonnage-band"]').attr(
        'data-changed'
      )
    ).toBe('true')
    expect(errorLogs()).toEqual([])
  })

  test('shows a band the payload lacks as the dash, and one it does not know as sent', async () => {
    const { $ } = await show(
      upgradeTonnageBandResponse({}, { tonnageBand: { toBand: 'UpTo20000' } })
    )

    expect(bandTable($).rows).toEqual([
      ['Tonnage band', '—', 'UpTo20000', 'UpTo20000']
    ])
    expect(
      $('[data-testid="upgrade-tonnage-band-row-tonnage-band"]').attr(
        'data-changed'
      )
    ).toBe('true')
  })

  test('shows both bands as the dash, and the row as unchanged, when the payload has no tonnage band', async () => {
    const { $ } = await show(
      upgradeTonnageBandResponse({}, { tonnageBand: undefined })
    )

    expect(bandTable($).rows).toEqual([['Tonnage band', '—', '—', '—']])
    expect(
      $('[data-testid="upgrade-tonnage-band-row-tonnage-band"]').attr(
        'data-changed'
      )
    ).toBe('false')
  })
})
