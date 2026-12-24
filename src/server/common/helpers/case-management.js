/**
 * Where case management work items are shown, and the work item types
 * (management-be's typeIds) the Admin UI reads, wherever either is used
 * (the service navigation, the work items page, the Regulator view).
 */

// Where the work item search lives.
export const WORK_ITEMS_PATH = '/work-items'

// The re-accreditation work item type: the one whose work items are Legacy
// accreditation applications, and whose states GET
// /work-items/re-accreditation/states lists.
export const RE_ACCREDITATION = 're-accreditation'

// The in-year change work item types: adding a registered ORS to an
// accreditation, a new ORS, updating or withdrawing an ORS, and upgrading a
// tonnage band.
export const ADD_OVERSEAS_SITE = 'add-overseas-site'
export const ADD_NEW_OVERSEAS_SITE = 'add-new-overseas-site'
export const UPDATE_OVERSEAS_SITE = 'update-overseas-site'
export const WITHDRAW_OVERSEAS_SITE = 'withdraw-overseas-site'
export const UPGRADE_TONNAGE_BAND = 'upgrade-tonnage-band'

/** @param {string} id the work item's ID */
export const workItemHref = (id) =>
  `${WORK_ITEMS_PATH}/${encodeURIComponent(id)}`

// The banner line when management-be's state list is unavailable: the search
// and the work item page both fall back to state IDs.
export const STATES_UNAVAILABLE =
  'Case management work item states are unavailable right now, so states show by ID only.'
