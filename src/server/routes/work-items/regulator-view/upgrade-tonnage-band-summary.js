// Ported from management-fe (origin/main da42f75), src/server/routes/upgrade-tonnage-band/application-summary.js, for RA-947. A copy: there is no shared package to import it from.
// Admin UI changes, besides import paths: no guard for a work item without a
// payload (the Admin UI's client accepts only work items that have one).
import { tonnageBandLabel } from './application-summary.js'

/**
 * The tonnage band upgrade's Application summary ("Requested"): one
 * Detail | Previous | Requested row, the accreditation's tonnage band before
 * and as requested, from management-be's `payload.tonnageBand.fromBand` and
 * `toBand` (PlannedTonnageBand names, labelled as the re-accreditation
 * summary labels them). A band the payload lacks is the dash; one this
 * service does not know shows as sent.
 *
 * @param {object} args
 * @param {object} args.workItem decorated work item
 * @returns {{ rows: object[] }}
 */
export function buildUpgradeTonnageBandSummary({ workItem }) {
  const band = workItem.payload.tonnageBand ?? {}
  return {
    rows: [
      {
        key: 'tonnage-band',
        label: 'Tonnage band',
        previous: tonnageBandLabel(band.fromBand),
        requested: tonnageBandLabel(band.toBand),
        changed: (band.fromBand ?? null) !== (band.toBand ?? null)
      }
    ]
  }
}
