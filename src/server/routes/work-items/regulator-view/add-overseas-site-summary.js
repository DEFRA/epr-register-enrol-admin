// Ported from management-fe (origin/main 0bd3b85), src/server/routes/add-overseas-site/application-summary.js. A copy: there is no shared package to import it from.
// Admin UI changes, besides import paths: files carry no download link, so no
// work item ID is passed down to besFileViewModel; the approved states are
// work-item-types.js's APPROVED_STATE_IDS, not a set of its own; and a Valid
// from or BES date that cannot be parsed throws (format-date.js), where
// management-fe leaves it out or shows the em dash. RA-947: the rows it
// shares with the other ORS types are in ors-summary-rows.js, as
// management-fe (origin/main da42f75) shares them, and `validFromEntry` is
// exported for the New approved ORS's summary, as there.
import { formatHeaderDate } from './case-header.js'
import { APPROVED_STATE_IDS } from './work-item-types.js'
import { EM_DASH, buildInterimSites } from './application-summary.js'
import {
  SITE_FIELDS,
  besFileViewModel,
  buildOrsInterimSite,
  filesIn,
  orDash,
  withShortAddressOnlyForRepeatedNames
} from './ors-summary-rows.js'

/**
 * RA-739. The add-ORS Application summary, from the Figma "Application page -
 * Summary" frame: the site being added (`payload.site`, in re-accreditation's
 * overseas site shape) and its interim sites.
 *
 * Every row always renders, so a missing value shows the dash rather than a
 * gap. EU and OECD are not shown (the design has no rows for them).
 *
 * RA-495. A row is `supplied` when the operator gave its value on this
 * request rather than it coming from the site's registration: the operator
 * backend lists those fields in `site.suppliedFields`, named as in
 * `SITE_FIELDS`, and `besEvidence` when the operator uploaded the BES
 * evidence files on the request (3bb.13). The operator can only fill a field
 * the ORS lacks and add BES evidence, so those markers are the whole change:
 * there is no "Previous details" section, as an update would have.
 *
 * @param {object} args
 * @param {object} args.workItem decorated work item
 * @returns {{ validFrom: object | null, rows: object[], interimSites: object[] }}
 */
export function buildAddOverseasSiteSummary({ workItem }) {
  const site = workItem?.payload?.site ?? {}
  const supplied = new Set(
    Array.isArray(site.suppliedFields) ? site.suppliedFields : []
  )

  return {
    validFrom: validFromEntry(workItem),
    rows: siteRows(site, supplied),
    interimSites: withShortAddressOnlyForRepeatedNames(
      buildInterimSites(site, buildOrsInterimSite)
    )
  }
}

/**
 * The Valid from date: the
 * date the determination recorded (`payload.effectiveDate`, RA-495 AC6), shown
 * above the site's rows. Only an approved or granted case has one to show: a
 * refusal records the submission date there (so management-be can close the
 * case), and nothing takes effect. Absent until there is a date.
 *
 * @returns {{ key: string, label: string, value: string } | null}
 */
export function validFromEntry(workItem) {
  if (!APPROVED_STATE_IDS.has(workItem?.stateId)) {
    return null
  }
  const value = formatHeaderDate(workItem?.payload?.effectiveDate)
  return value === EM_DASH
    ? null
    : { key: 'valid-from', label: 'Valid from date', value }
}

function siteRows(site, supplied) {
  return [
    ...SITE_FIELDS.map(([key, label, read, suppliedField]) => {
      const lines = read(site)
      return {
        key,
        label,
        kind: 'lines',
        values: orDash(lines),
        supplied: lines.length > 0 && supplied.has(suppliedField)
      }
    }),
    besEvidenceRow(site, supplied.has(BES_EVIDENCE_FIELD))
  ]
}

/** 3bb.13: the operator backend's name for BES evidence uploaded on the request. */
const BES_EVIDENCE_FIELD = 'besEvidence'

function besEvidenceRow(site, isSupplied) {
  const files = filesIn(site.besEvidence).map((file) => besFileViewModel(file))
  return {
    key: 'bes-evidence',
    label: 'Evidence of broadly equivalent standards',
    kind: 'files',
    files,
    supplied: files.length > 0 && isSupplied
  }
}
