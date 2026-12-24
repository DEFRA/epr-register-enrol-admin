// Ported from management-fe (origin/main da42f75), src/server/routes/withdraw-overseas-site/application-summary.js, for RA-947. A copy: there is no shared package to import it from.
// Admin UI changes, besides import paths: files carry no download link, so
// no work item ID is passed down to besFileViewModel; the approved states are
// work-item-types.js's APPROVED_STATE_IDS, and the Valid to date's label is
// written here, where management-fe reads it from its standard lifecycle's
// `effectiveDateLabel`; the em dash for no value, where management-fe now
// shows a hyphen; `filesIn` is ors-summary-rows.js's; a Valid to date
// that cannot be parsed throws (format-date.js); and no guard for a work
// item without a payload (the Admin UI's client accepts only work items that
// have one).
import { formatHeaderDate } from './case-header.js'
import { APPROVED_STATE_IDS } from './work-item-types.js'
import {
  EM_DASH,
  buildInterimSites,
  firstLineOr
} from './application-summary.js'
import {
  SITE_FIELDS,
  besFileViewModel,
  buildOrsInterimSite,
  filesIn,
  orDash,
  withShortAddressOnlyForRepeatedNames
} from './ors-summary-rows.js'

/**
 * The ORS withdrawal's Application summary: the ORS being withdrawn
 * (`payload.site`, add-ORS's site shape), read-only, with its interim sites.
 * Approving the withdrawal removes the ORS and all of its interim sites,
 * which the page says in an inset.
 *
 * The rows and labels are the ones add-ORS's summary uses
 * (`ors-summary-rows.js`), so the two never describe an ORS differently.
 *
 * @param {object} args
 * @param {object} args.workItem decorated work item
 * @returns {{ intro: string, validTo: object | null, rows: object[], interimSites: object[], interimSitesNotice: string | null }}
 */
export function buildWithdrawOverseasSiteSummary({ workItem }) {
  const payload = workItem.payload
  const site = payload.site ?? {}
  const interimSites = withShortAddressOnlyForRepeatedNames(
    buildInterimSites(site, buildOrsInterimSite)
  )

  return {
    intro: introFor(site, payload.accreditationYear),
    validTo: validToEntry(workItem),
    rows: siteRows(site),
    interimSites,
    interimSitesNotice: interimSites.length > 0 ? INTERIM_SITES_NOTICE : null
  }
}

function introFor(site, year) {
  const orsId = firstLineOr(site.orsId, EM_DASH)
  const accreditation = year
    ? `their ${year} accreditation`
    : 'their accreditation'
  // Provisional copy: not in the design, pending content design review.
  return `The operator wants to withdraw ORS ${orsId} from ${accreditation}.`
}

// Provisional copy: not in the design, pending content design review.
const INTERIM_SITES_NOTICE =
  'Approving this withdrawal removes the overseas reprocessing site and all of its interim sites.'

/**
 * The date the ORS is valid to, once the caseworker has approved the
 * withdrawal. A refusal records the submission date there, and nothing is
 * withdrawn, so it is not shown.
 */
function validToEntry(workItem) {
  if (!APPROVED_STATE_IDS.has(workItem.stateId)) {
    return null
  }
  const value = formatHeaderDate(workItem.payload.effectiveDate)
  return value === EM_DASH
    ? null
    : { key: 'valid-to', label: 'Valid to date', value }
}

function siteRows(site) {
  const files = filesIn(site.besEvidence).map((file) => besFileViewModel(file))
  return [
    ...SITE_FIELDS.map(([key, label, read]) => ({
      key,
      label,
      kind: 'lines',
      values: orDash(read(site))
    })),
    {
      key: 'bes-evidence',
      label: 'Evidence of broadly equivalent standards',
      kind: 'files',
      files
    }
  ]
}
