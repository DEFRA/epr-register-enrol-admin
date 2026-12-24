// The case header an ORS case shares. Admin's add-ORS header, ported from
// management-fe (origin/main 0bd3b85) src/server/routes/add-overseas-site/case-header.js,
// with RA-947's port of management-fe (origin/main da42f75)
// src/server/routes/work-items/ors-case-header.js's options (`charged`,
// `registrationOnly`), which the other ORS types' headers set. A copy: there
// is no shared package to import it from.
// Admin UI changes, besides import paths: no guard for a work item without a
// payload (the Admin UI's client accepts only work items that have one); the
// em dash for no value and for an uncharged type's charge and payment date,
// where management-fe now shows a hyphen; and Submitted by and Submitted on
// end the header, as the Admin UI's add-ORS header has them (management-fe
// has since dropped them). add-overseas-site/case-header.js's
// buildAddOverseasSiteHeader, which only calls buildOrsCaseHeader, is left
// out: work-item-types.js gives add-ORS buildOrsCaseHeader itself.
import {
  assignedToEntry,
  chargeEntry,
  dueOnEntry,
  materialEntry,
  paymentDateEntry,
  requestTypeEntry,
  statusEntry,
  submittedByEntry,
  submittedOnEntry
} from './case-header.js'
import { EM_DASH } from './application-summary.js'

/**
 * The ORS case header: a site title, no organisation name or Org ID, and
 * rows of four meta items. The title is the add-ORS Figma frame's
 * (node 854:136663). That frame's reference caption is left out: the
 * breadcrumb already shows the reference (user, 2026-11-19).
 *
 * An ORS update or withdrawal, or a New registered ORS, is never paid for, so
 * its charge and payment date read as no value. A type that never belongs to
 * an accreditation shows the registration number: the payload's
 * `accreditationReference` is the whole submission's, so a mixed submission
 * sets it on this type's items too.
 *
 * @param {object} args the `buildCaseHeader` arguments
 * @param {object} args.header the header fields every type shares
 * @param {object} args.workItem decorated work item
 * @param {object|null} args.assignment assignment view model, when available
 * @param {object} [options]
 * @param {boolean} [options.charged] false for a type that is never charged
 * @param {boolean} [options.registrationOnly] true to show the registration
 *   number, not the accreditation number
 * @returns {object} the `appCaseHeader` macro params
 */
export function buildOrsCaseHeader(
  { header, workItem, assignment },
  {
    charged = true,
    registrationOnly = isRegistrationOnlyChange(workItem.payload)
  } = {}
) {
  const payload = workItem.payload
  return {
    ...header,
    title: siteTitle(payload.site),
    meta: meta({ workItem, assignment, payload, charged, registrationOnly })
  }
}

/**
 * A registration-only change: a registered ORS added to a registration that
 * has no accreditation, so the operator backend sends a registration
 * reference and no `accreditationReference`.
 */
export function isRegistrationOnlyChange(payload) {
  return Boolean(
    payload?.registrationReference && !payload.accreditationReference
  )
}

/**
 * The accreditation number, or, for a registration-only change, the
 * registration number. Either shows the dash when empty.
 */
function referenceEntry(payload, registrationOnly) {
  if (registrationOnly) {
    return {
      key: 'registration-number',
      label: 'Registration number',
      value: payload.registrationReference || EM_DASH
    }
  }
  return {
    key: 'accreditation-number',
    label: 'Accreditation number',
    value: payload.accreditationReference || EM_DASH
  }
}

/** "Site name (ORS id)", as on the in-year change list card. */
function siteTitle(site) {
  const name = site?.siteName || EM_DASH
  return site?.orsId ? `${name} (${site.orsId})` : name
}

/**
 * The same fields in the same places as re-accreditation's (user,
 * 2026-11-19), with the accreditation number where it has the registration
 * number (and the registration number when there is no accreditation: see
 * `referenceEntry`). No Site ID (the title has the ORS id) or location (the Application
 * summary has it).
 *
 * The charge is the site's own (`site.chargePence`), always with pence
 * ("£328.00"). Submitted by and Submitted on end the header, as in
 * re-accreditation's. No Valid from date: the Application summary shows it
 * once the determination records one.
 */
function meta({ workItem, assignment, payload, charged, registrationOnly }) {
  return [
    requestTypeEntry(workItem),
    statusEntry(workItem),
    assignedToEntry(workItem, assignment),
    dueOnEntry(workItem),
    referenceEntry(payload, registrationOnly),
    materialEntry(payload),
    noPaymentUnless(charged, chargeEntry(payload.site?.chargePence)),
    noPaymentUnless(charged, paymentDateEntry(payload)),
    submittedByEntry(payload),
    submittedOnEntry(workItem)
  ]
}

/** An uncharged type's charge and payment date read as no value. */
function noPaymentUnless(charged, entry) {
  return charged ? entry : { ...entry, value: EM_DASH }
}
