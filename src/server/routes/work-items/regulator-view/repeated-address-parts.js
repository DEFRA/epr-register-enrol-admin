import { toDisplayLines } from './application-summary.js'
import { formatSiteAddress, getSitePostcode } from './site-address.js'

/**
 * The work item the Regulator view is built from: as stored, less each site
 * address part that only repeats another part of the same site.
 *
 * Run on the stored work item, before it is masked (work-item-route.js), and
 * its result is masked before the view is built from it. Repeats are found on
 * the stored values because masking keeps only each word's first letter and
 * length, so two different parts can mask alike: "Dock 12" and "Dock 15" are
 * both "D*** 1*", and a de-duplication of masked values would drop a part that
 * is not a repeat (review round 3, Chris Snowden). The Document tab shows the
 * work item as stored, masked, with nothing dropped.
 *
 * Two repeats are dropped:
 *
 *   - an overseas site's structured part (`addressLine2`, `townOrCity`) that
 *     its flat `siteAddress` already holds, when the flat address leads;
 *   - a re-accreditation's site postcode that its site address already holds.
 *
 * @param {object} workItem the stored work item, unmasked
 * @returns {object} a copy for the Regulator view, still unmasked
 */
export function withoutRepeatedAddressParts(workItem) {
  const payload = workItem?.payload
  if (payload == null || typeof payload !== 'object') {
    return workItem
  }
  const sites = payload.overseasSites?.sites
  return {
    ...workItem,
    payload: {
      ...withoutRepeatedPostcode(payload),
      // An add overseas site work item's site, in the same shape.
      site: withoutRepeatedSiteParts(payload.site),
      overseasSites: Array.isArray(sites)
        ? {
            ...payload.overseasSites,
            sites: sites.map(withoutRepeatedSiteParts)
          }
        : payload.overseasSites
    }
  }
}

const without = (object, keys) =>
  Object.fromEntries(
    Object.entries(object).filter(([key]) => !keys.includes(key))
  )

/**
 * A re-accreditation's site postcode is shown on its own line, after the site
 * address (buildSiteAddressLines), unless the address already holds it, as a
 * legacy flat address ("1 Main St, Leeds, LS1 1AB") does.
 */
function withoutRepeatedPostcode(payload) {
  const address = formatSiteAddress(payload)
  const postcode = getSitePostcode(payload)
  if (!address || !postcode || !address.includes(postcode)) {
    return payload
  }
  // Both postcodes go, so the view does not fall back from the nested one to
  // the flat one.
  const rest = without(payload, ['siteAddressPostcode'])
  return typeof payload.siteAddress === 'string'
    ? rest
    : { ...rest, siteAddress: without(payload.siteAddress, ['postcode']) }
}

// The structured parts of an overseas site that can repeat its flat address.
// `addressLine1` cannot: with it, the structured parts lead and the flat
// address is not shown (overseasSiteAddressLines).
const STRUCTURED_PARTS = ['addressLine2', 'townOrCity']

/**
 * An overseas site's flat `siteAddress` is the legacy single-line form;
 * `addressLine1` / `2` + `townOrCity` is the structured form RA-292 added. A
 * site may carry both, one, or a PARTIAL structured form. Without
 * `addressLine1` the flat string leads and each structured part is appended,
 * so a structured part the flat string already holds is dropped here: nothing
 * is lost, and the address is never printed twice.
 *
 * THE DE-DUPLICATION INVARIANT — read before changing this.
 *
 * De-duplication only ever reconciles the LEGACY FLAT `siteAddress` against
 * the structured parts. It NEVER compares two structured parts with each
 * other, and never touches the country.
 *
 * A flat string repeating a structured value is an ARTEFACT: one address held
 * in two representations, so the repeat carries no information. Two
 * structured fields agreeing is a FACT: each was captured separately and each
 * is independently true. (Bremen is a German city-state, so `townOrCity` and
 * `stateOrRegion` are both correctly "Bremen" and both must render.)
 *
 * The country is not de-duplicated: an earlier revision did, and silently ate
 * the country for every city that shares its country's name (Singapore,
 * Luxembourg, Monaco, Djibouti), the one field a regulator most needs for an
 * OVERSEAS site. A flat address that ends with the country still gets the
 * country after it: the flat address is masked, so its copy cannot be read.
 *
 * The comparison is of whole comma-separated SEGMENTS of the flat string, not
 * substrings: a substring test drops `townOrCity: "York"` against
 * `"14 New York Road"` and loses the town.
 */
function withoutRepeatedSiteParts(site) {
  if (site == null || typeof site !== 'object') {
    return site
  }
  const flat = toDisplayLines(site.siteAddress)
  if (toDisplayLines(site.addressLine1).length > 0 || flat.length === 0) {
    return site
  }
  const flatSegments = new Set(
    flat
      .flatMap((line) => line.split(','))
      .map((segment) => segment.trim().toLowerCase())
  )
  const repeatsFlat = (value) => {
    const lines = toDisplayLines(value)
    return (
      lines.length > 0 &&
      lines.every((line) => flatSegments.has(line.toLowerCase()))
    )
  }
  return without(
    site,
    STRUCTURED_PARTS.filter((part) => repeatsFlat(site[part]))
  )
}
