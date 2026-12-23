// The rows an ORS case's Application summary describes an overseas
// reprocessing site and its interim sites with. Moved for RA-947 from the
// Admin UI's add-ORS summary (add-overseas-site-summary.js, ported from
// management-fe origin/main 0bd3b85 src/server/routes/add-overseas-site/application-summary.js),
// unchanged, as management-fe (origin/main da42f75) shares them in
// src/server/routes/work-items/ors-summary-rows.js. A copy: there is no
// shared package to import it from.
// Admin UI changes, besides import paths: add-ORS's definitions as the Admin
// UI ported them (management-fe has since marked two more supplied fields,
// `baselCodes` and `rejectedLoadsArrangements`); files carry no download
// link, so no work item ID is passed down to besFileViewModel; and
// `filesIn`, which management-fe keeps in application-summary.js, is here.
import { formatDateShortGds } from '#/config/nunjucks/filters/format-date.js'
import {
  EM_DASH,
  fileViewModel,
  interimSiteAddressLines,
  overseasSiteAddressLines,
  toDisplayLines
} from './application-summary.js'

/**
 * The rows an ORS case's Application summary describes an overseas
 * reprocessing site and its interim sites with: add-ORS's and the other ORS
 * types', so they never describe an ORS differently.
 */

/** One comma-separated line, or nothing when there are no parts. */
function joined(lines) {
  return lines.length > 0 ? [lines.join(', ')] : []
}

/** The lines, or the dash when there are none. */
export function orDash(lines) {
  return lines.length > 0 ? lines : [EM_DASH]
}

/** The files a file container (such as `besEvidence`) holds, or none. */
export function filesIn(container) {
  const files = container?.files
  return Array.isArray(files) ? files : []
}

/**
 * Figma's labels and order. Keys form the `app-detail-*` testids. The fourth
 * entry, where there is one, is the operator backend's name for the field
 * when the operator supplied it (`ChangeRequestRules`: the four fields an
 * ORS may lack and the operator then answers on the request). The location
 * row is marked when the operator supplied the country.
 */
export const SITE_FIELDS = [
  ['site-name', 'Site name', (site) => toDisplayLines(site.siteName)],
  [
    'location',
    'Location',
    (site) => joined(overseasSiteAddressLines(site, false)),
    'country'
  ],
  // Not in the Figma frame: re-accreditation's site view wording and order.
  ['ors-id', 'ORS ID', (site) => toDisplayLines(site.orsId)],
  [
    'coordinates',
    'Coordinates',
    (site) => toDisplayLines(site.coordinates),
    'coordinates'
  ],
  ['contact-name', 'Contact name', (site) => toDisplayLines(site.contactName)],
  [
    'contact-email',
    'Contact email',
    (site) => toDisplayLines(site.contactEmail)
  ],
  [
    'contact-phone',
    'Contact phone number',
    (site) => toDisplayLines(site.contactPhone)
  ],
  // Re-accreditation's labels for these two.
  [
    'recycling-operation',
    'Operation code',
    (site) => joined(toDisplayLines(site.operationCodes)),
    'operationCodes'
  ],
  [
    'basel-codes',
    'Basel/OECD codes',
    (site) =>
      joined([site.code1, site.code2, site.code3].flatMap(toDisplayLines))
  ],
  [
    'repatriated-loads',
    'Arrangements for rejected or returned loads',
    (site) => toDisplayLines(site.repatriatedLoads)
  ],
  [
    'conditions-of-export',
    'Conditions of export',
    (site) => toDisplayLines(site.conditionsOfExport),
    'conditionsOfExport'
  ]
]

/** The shared file view model, plus the BES dates. */
export function besFileViewModel(file) {
  return {
    ...fileViewModel(file),
    validFrom: formatDateShortGds(file?.besEvidenceValidFromDate) || EM_DASH,
    // Display-only rename: the backend field is still `besEvidenceExpiryDate`.
    validTo: formatDateShortGds(file?.besEvidenceExpiryDate) || EM_DASH
  }
}

/** Figma's interim site fields, in order, plus re-accreditation's contact phone. */
export const INTERIM_FIELDS = [
  ['site-number', 'Site number', (site) => toDisplayLines(site.siteNumber)],
  ['location', 'Location', (site) => joined(interimSiteAddressLines(site))],
  ['contact-name', 'Contact name', (site) => toDisplayLines(site.contactName)],
  [
    'contact-email',
    'Contact email',
    (site) => toDisplayLines(site.contactEmail)
  ],
  [
    'contact-phone',
    'Contact phone number',
    (site) => toDisplayLines(site.contactPhone)
  ],
  [
    'operation-code',
    'Operation code',
    (site) => joined(toDisplayLines(site.operationCodes))
  ]
]

/**
 * One interim site as a list: a heading of its name and a short address
 * (first address line and country), then its fields, each with the dash when
 * missing.
 */
export function buildOrsInterimSite(site) {
  return {
    siteName: toDisplayLines(site.siteName)[0] ?? EM_DASH,
    shortAddress: [site.addressLine1, site.country]
      .flatMap(toDisplayLines)
      .join(', '),
    details: INTERIM_FIELDS.map(([key, label, read]) => ({
      key,
      label,
      values: orDash(read(site))
    }))
  }
}

/**
 * As re-accreditation's overseas sites: the collapsed heading shows the short
 * address only to tell apart interim sites that share a name.
 */
export function withShortAddressOnlyForRepeatedNames(interimSites) {
  const nameCounts = new Map()
  for (const { siteName } of interimSites) {
    nameCounts.set(siteName, (nameCounts.get(siteName) ?? 0) + 1)
  }
  return interimSites.map((interimSite) =>
    nameCounts.get(interimSite.siteName) > 1
      ? interimSite
      : { ...interimSite, shortAddress: '' }
  )
}
