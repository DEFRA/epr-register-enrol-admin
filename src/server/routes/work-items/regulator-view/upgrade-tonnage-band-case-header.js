// Ported from management-fe (origin/main da42f75), src/server/routes/upgrade-tonnage-band/case-header.js, for RA-947. A copy: there is no shared package to import it from.
// Admin UI changes, besides import paths: the em dash for no value
// (`EM_DASH`, where management-fe's `NO_VALUE` is now a hyphen); no guard for
// a work item without a payload (the Admin UI's client accepts only work
// items that have one); and Submitted by and Submitted on end the header, as
// every other type's header in the Admin UI has them (management-fe has since
// dropped them).
import {
  assignedToEntry,
  chargeEntry,
  dueOnEntry,
  materialEntry,
  paymentDateEntry,
  requestTypeEntry,
  resolveOrganisationId,
  statusEntry,
  submittedByEntry,
  submittedOnEntry
} from './case-header.js'
import { EM_DASH } from './application-summary.js'

/**
 * The tonnage band upgrade's case header. There is no site, so the title is
 * the organisation and its number, as re-accreditation's. The meta items are
 * the ORS header's (`ors-case-header.js`), in the same places (the
 * accreditation number first in the second row, then the material, as every
 * other type's header has them), with the charge read from the top of the
 * payload (`payload.chargePence`, the band fee difference plus the admin fee)
 * rather than a site's.
 *
 * @param {object} args the `buildCaseHeader` arguments
 * @param {object} args.header the header fields every type shares
 * @param {object} args.workItem decorated work item
 * @param {object|null} args.assignment assignment view model, when available
 * @returns {object} the `appCaseHeader` macro params
 */
export function buildUpgradeTonnageBandHeader({
  header,
  workItem,
  assignment
}) {
  const payload = workItem.payload
  return {
    ...header,
    organisationName: payload.organisationName || EM_DASH,
    organisationId: resolveOrganisationId(payload),
    meta: [
      requestTypeEntry(workItem),
      statusEntry(workItem),
      assignedToEntry(workItem, assignment),
      dueOnEntry(workItem),
      {
        key: 'accreditation-number',
        label: 'Accreditation number',
        value: payload.accreditationReference || EM_DASH
      },
      materialEntry(payload),
      chargeEntry(payload.chargePence),
      paymentDateEntry(payload),
      submittedByEntry(payload),
      submittedOnEntry(workItem)
    ]
  }
}
