// Ported from management-fe (origin/main da42f75), src/server/routes/add-new-overseas-site/application-summary.js, for RA-947. A copy: there is no shared package to import it from.
// Admin UI changes, besides import paths: no operator's response to a query
// (`operatorResponse`: the Admin UI shows the application, not the query
// journey); files carry no download link, so no work item ID is passed down
// to besFileViewModel; add-ORS's `grantedSiteNumber` is read inline, as
// the Admin UI's add-ORS summary has none; and no guard for a work item
// without a payload (the Admin UI's client accepts only work items that have
// one).
import { validFromEntry } from './add-overseas-site-summary.js'
import { interimSiteAddressLines } from './application-summary.js'
import {
  SITE_FIELDS,
  besFileViewModel,
  buildOrsInterimSite,
  filesIn,
  orDash,
  withShortAddressOnlyForRepeatedNames
} from './ors-summary-rows.js'

/**
 * The New registered ORS's Application summary: the details the operator
 * asked to register, as the "Requested details" of Figma's Case Management
 * service summary frame. A new site has no current version, so there is
 * nothing to compare ("Previous details" is not shown).
 *
 * The operator backend sends the new ORS's details flat on `payload.site`:
 * name, address parts, country, coordinates, contact and recycling
 * operations.
 *
 * A New approved ORS (`site.selected`) adds the accreditation answers, in
 * re-accreditation's shape as add-ORS's (Basel/OECD codes, rejected or
 * returned loads, conditions of export), and its BES evidence; and the
 * interim sites it adds, as cards with no site number (the dash) until the
 * grant numbers them. Every one is new, so none is tagged. And, once
 * Approved or Granted, the Valid from date the determination recorded, as
 * add-ORS's (`validFromEntry`).
 *
 * @param {object} args
 * @param {object} args.workItem decorated work item
 * @returns {{ validFrom: object | null, rows: object[], interimSites: object[] }}
 */
export function buildAddNewOverseasSiteSummary({ workItem }) {
  const site = workItem.payload.site ?? {}
  const approved = site.selected === true
  const details = approved
    ? [...REQUESTED_DETAILS, ...ACCREDITATION_DETAILS]
    : REQUESTED_DETAILS
  const rows = details.map(([key, label, read]) => ({
    key,
    label,
    kind: 'lines',
    values: orDash(read(site))
  }))
  return {
    // A New registered ORS takes no Valid from date, so shows none.
    validFrom: approved ? validFromEntry(workItem) : null,
    rows: approved ? [...rows, besEvidenceRow(site)] : rows,
    interimSites: approved ? addedInterimSites(site) : []
  }
}

function addedInterimSites(site) {
  const changes = Array.isArray(site.interimSiteChanges)
    ? site.interimSiteChanges
    : []
  return withShortAddressOnlyForRepeatedNames(
    changes
      // An addition the operator removed in a query response is no longer one.
      .filter(
        (change) =>
          change?.action === 'add' &&
          change.proposed &&
          !change.removedInQueryResponse
      )
      .map((change) =>
        buildOrsInterimSite({
          ...change.proposed,
          // The number the grant gave it (management-be stores it on the
          // change when contact is confirmed); none, so the dash, until then.
          siteNumber: change.interimSiteNumber || null
        })
      )
  )
}

function besEvidenceRow(site) {
  return {
    key: 'bes-evidence',
    label: 'Evidence of broadly equivalent standards',
    kind: 'files',
    files: filesIn(site.besEvidence).map((file) => besFileViewModel(file))
  }
}

const sharedField = (key) => SITE_FIELDS.find(([fieldKey]) => fieldKey === key)

// Unlike an existing ORS, the new-ORS journey collects a state or region and a
// postcode, the interim site's address shape. Figma shows the location on one
// line, so every part is joined.
const oneLine = (site) => {
  const lines = interimSiteAddressLines(site)
  return lines.length > 0 ? [lines.join(', ')] : []
}

const REQUESTED_DETAILS = [
  sharedField('ors-id'),
  sharedField('site-name'),
  ['location', 'Location', oneLine],
  sharedField('coordinates'),
  sharedField('contact-name'),
  sharedField('contact-email'),
  sharedField('contact-phone'),
  sharedField('recycling-operation')
]

const ACCREDITATION_DETAILS = [
  sharedField('basel-codes'),
  sharedField('repatriated-loads'),
  sharedField('conditions-of-export')
]
