import { describe, expect, test } from 'vitest'

import { withoutRepeatedAddressParts } from './repeated-address-parts.js'

const withSite = (site) => ({
  id: 'w-1',
  payload: { overseasSites: { sites: [site] } }
})
const overseasSite = (site) =>
  withoutRepeatedAddressParts(withSite(site)).payload.overseasSites.sites[0]

describe('#withoutRepeatedAddressParts', () => {
  describe("an overseas site's structured parts", () => {
    test('drops a structured part the flat address already holds', () => {
      expect(
        overseasSite({
          siteName: 'Bilbao',
          siteAddress: 'Calle Uno, Bilbao',
          addressLine2: 'Nave 3',
          townOrCity: 'Bilbao',
          country: 'Spain'
        })
      ).toEqual({
        siteName: 'Bilbao',
        siteAddress: 'Calle Uno, Bilbao',
        addressLine2: 'Nave 3',
        country: 'Spain'
      })
    })

    test('matches a repeated segment regardless of case and padding', () => {
      expect(
        overseasSite({
          siteAddress: 'Calle Uno,  BILBAO ',
          townOrCity: 'Bilbao'
        })
      ).toEqual({ siteAddress: 'Calle Uno,  BILBAO ' })
    })

    // Review round 3 (Chris Snowden): masked, "Dock 12" and "Dock 15" are
    // both "D*** 1*". Compared on the stored values, they differ.
    test('keeps a structured part that differs from every flat segment, however alike they mask', () => {
      const site = {
        siteAddress: 'Dock 12, Rotterdam',
        addressLine2: 'Dock 15',
        country: 'Netherlands'
      }
      expect(overseasSite(site)).toEqual(site)
    })

    // A substring test would drop "York" as already present in "New York
    // Road" and lose the town entirely. Segment-exact comparison keeps it.
    test('keeps a structured part that is merely a substring of the flat one', () => {
      const site = { siteAddress: '14 New York Road', townOrCity: 'York' }
      expect(overseasSite(site)).toEqual(site)
    })

    // The flat address is masked on the page, so its copy of the country
    // cannot be read: the country field is the only readable one.
    test('keeps the country even when the flat address ends with it', () => {
      const site = {
        siteAddress: '1 Havenstraat, Rotterdam, Netherlands',
        country: 'Netherlands'
      }
      expect(overseasSite(site)).toEqual(site)
    })

    test('keeps a part with several lines unless every line is repeated', () => {
      const site = {
        siteAddress: 'Calle Uno, Bilbao',
        addressLine2: ['Nave 3', 'Bilbao']
      }
      expect(overseasSite(site)).toEqual(site)
      expect(
        overseasSite({ ...site, addressLine2: ['Calle Uno', 'Bilbao'] })
      ).toEqual({ siteAddress: 'Calle Uno, Bilbao' })
    })

    // THE INVARIANT: with addressLine1 the structured parts are the whole
    // address and the flat one is not shown, so there is nothing to
    // reconcile, and two structured parts are never compared.
    test('leaves a site with addressLine1 as stored', () => {
      const site = {
        siteAddress: '1 Main St, Singapore',
        addressLine1: '1 Main St',
        townOrCity: 'Singapore',
        country: 'Singapore'
      }
      expect(overseasSite(site)).toEqual(site)
    })

    test('leaves a site with no flat address as stored', () => {
      const site = { siteAddress: '  ', townOrCity: 'Bilbao' }
      expect(overseasSite(site)).toEqual(site)
    })

    test("drops the repeat from an add overseas site work item's site too", () => {
      expect(
        withoutRepeatedAddressParts({
          payload: {
            site: { siteAddress: 'Kaj 1, Aarhus', townOrCity: 'Aarhus' }
          }
        }).payload.site
      ).toEqual({ siteAddress: 'Kaj 1, Aarhus' })
    })

    test('passes over a site that is not an object', () => {
      expect(
        withoutRepeatedAddressParts({
          payload: { site: 'x', overseasSites: { sites: [null] } }
        }).payload
      ).toEqual({ site: 'x', overseasSites: { sites: [null] } })
    })

    test('passes over overseas sites that are not a list', () => {
      expect(
        withoutRepeatedAddressParts({ payload: { overseasSites: {} } }).payload
          .overseasSites
      ).toEqual({})
    })
  })

  describe("a re-accreditation's site postcode", () => {
    test('drops a flat postcode the flat address already holds', () => {
      expect(
        withoutRepeatedAddressParts({
          payload: {
            siteAddress: '1 Main St, Leeds, LS1 1AB',
            siteAddressPostcode: 'LS1 1AB'
          }
        }).payload
      ).toEqual({ siteAddress: '1 Main St, Leeds, LS1 1AB' })
    })

    test('drops both postcodes when the nested address already holds the nested one', () => {
      expect(
        withoutRepeatedAddressParts({
          payload: {
            siteAddress: { line1: '1 Main St LS1 1AB', postcode: 'LS1 1AB' },
            siteAddressPostcode: 'LS9 9ZZ'
          }
        }).payload
      ).toEqual({ siteAddress: { line1: '1 Main St LS1 1AB' } })
    })

    // Masked, "LS1 4AB" and "LS2 4XY" are both "L** 4**".
    test('keeps a postcode the address does not hold, however alike they mask', () => {
      const payload = {
        siteAddress: '12 High St, Leeds LS1 4AB',
        siteAddressPostcode: 'LS2 4XY'
      }
      expect(withoutRepeatedAddressParts({ payload }).payload).toEqual(payload)
    })

    test('keeps a postcode when there is no address, and nothing when there is no postcode', () => {
      expect(
        withoutRepeatedAddressParts({
          payload: { siteAddressPostcode: 'LS1 1AB' }
        }).payload
      ).toEqual({ siteAddressPostcode: 'LS1 1AB' })
      expect(
        withoutRepeatedAddressParts({ payload: { siteAddress: '1 Main St' } })
          .payload
      ).toEqual({ siteAddress: '1 Main St' })
    })
  })

  test('keeps the rest of the work item, and leaves the stored one as it was', () => {
    const stored = {
      id: 'w-1',
      typeId: 're-accreditation',
      payload: {
        siteAddress: '1 Main St, Leeds, LS1 1AB',
        siteAddressPostcode: 'LS1 1AB',
        overseasSites: {
          other: true,
          sites: [{ siteAddress: 'Calle Uno, Bilbao', townOrCity: 'Bilbao' }]
        }
      }
    }
    const copy = structuredClone(stored)

    const result = withoutRepeatedAddressParts(stored)

    expect(result.id).toBe('w-1')
    expect(result.typeId).toBe('re-accreditation')
    expect(result.payload.overseasSites.other).toBe(true)
    expect(stored).toEqual(copy)
  })

  test.each([[undefined], [{}], [{ payload: null }], [{ payload: 'x' }]])(
    'returns a work item without a payload object as it is (%o)',
    (workItem) => {
      expect(withoutRepeatedAddressParts(workItem)).toBe(workItem)
    }
  )
})
