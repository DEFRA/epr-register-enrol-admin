/**
 * The work item types the Regulator view knows, with what each shows
 * differently. Ported from management-fe (origin/main 0bd3b85), read-only
 * parts only: src/server/work-items/re-accreditation/module.js and
 * src/server/work-items/add-overseas-site/module.js (`displayName`,
 * `buildCaseHeader`, `caseTabs`, `buildApplicationSummary`), looked up as its
 * src/server/work-items/core/registry.js `getWorkItemType` does. The state
 * ids are management-fe's src/server/work-items/core/standard-workflow.js.
 *
 * Admin UI changes: a static table, not a registry the modules register
 * into; re-accreditation names its tabs (management-fe gives it the default
 * ones); add-ORS has only the two of its tabs that AC09 names; each type adds
 * what only the Admin UI reads (`summaryLayout` or `summaryPartial`, as
 * management-fe picks the template by route; `hasProcessingType`;
 * `references`); add-ORS's `displayName` is RA-681's rename, made after
 * this port; and the approved states are one set here, which management-fe
 * declares in re-accreditation-decision-metadata.js and add-overseas-site's
 * application-summary.js.
 *
 * RA-947 adds Case management's other in-year change types, from
 * management-fe origin/main da42f75's add-new-overseas-site,
 * update-overseas-site, withdraw-overseas-site and upgrade-tonnage-band
 * module.js (`displayName`, `describeRequestType`), so the work items list
 * labels them and their core details and Linked records find their
 * references, and their `buildCaseHeader` and `buildApplicationSummary`,
 * each naming its summary template in `summaryPartial`. Each reads its
 * references where add-ORS does (management-be's in-year change payloads
 * share those fields) and has add-ORS's tabs, not management-fe's
 * Accreditation summary and Related change applications.
 */
import { buildAddOverseasSiteSummary } from './add-overseas-site-summary.js'
import { buildAddNewOverseasSiteSummary } from './add-new-overseas-site-summary.js'
import { buildOrsCaseHeader } from './ors-case-header.js'
import { buildUpdateOverseasSiteSummary } from './update-overseas-site-summary.js'
import { buildWithdrawOverseasSiteSummary } from './withdraw-overseas-site-summary.js'
import { buildUpgradeTonnageBandHeader } from './upgrade-tonnage-band-case-header.js'
import { buildUpgradeTonnageBandSummary } from './upgrade-tonnage-band-summary.js'
import { buildApplicationSummary } from './application-summary.js'
import {
  APPLICATION_HISTORY_TAB_KEY,
  APPLICATION_SUMMARY_TAB_KEY,
  DEFAULT_CASE_TAB_KEYS
} from './case-header.js'
import { describeOrsRequestType } from './ors-request-type.js'
import {
  ADD_NEW_OVERSEAS_SITE,
  ADD_OVERSEAS_SITE,
  RE_ACCREDITATION,
  UPDATE_OVERSEAS_SITE,
  UPGRADE_TONNAGE_BAND,
  WITHDRAW_OVERSEAS_SITE
} from '#/server/common/helpers/case-management.js'

export const STATE_APPROVED = 'approved'
export const STATE_APPROVED_PENDING_CONTACT = 'approved-pending-contact'
export const STATE_REJECTED_PENDING_CONTACT = 'rejected-pending-contact'

/**
 * Approved, awaiting the applicant contact, or Granted: the states in which
 * a re-accreditation has its accreditation number (minted at step 1,
 * RA-527) and an add-ORS change its Valid from date. The core details, the
 * decision panel and the add-ORS summary all read this one set, so they
 * agree on whether a work item has been approved.
 */
export const APPROVED_STATE_IDS = new Set([
  STATE_APPROVED,
  STATE_APPROVED_PENDING_CONTACT
])

// Where every in-year change type's payload names its accreditation,
// registration and operator application, as add-ORS's does (see below).
const IN_YEAR_CHANGE_REFERENCES = {
  accreditation: 'accreditationReference',
  registration: 'registrationReference',
  application: 'accreditationApplicationId'
}

// The in-year change types RA-947 adds, labelled as management-fe labels them.
// Their headers and summaries are management-fe da42f75's (Update ORS's summary
// is b0f9774's): each type's module.js `buildCaseHeader` and
// `buildApplicationSummary`.
const OTHER_IN_YEAR_CHANGES = {
  [ADD_NEW_OVERSEAS_SITE]: {
    displayName: 'New registered ORS',
    // "New approved ORS" or "New registered ORS".
    describeRequestType: (payload) => describeOrsRequestType('New', payload),
    // A New approved ORS joins the accreditation and is charged as an
    // add-ORS is; a New registered ORS belongs to no accreditation and is
    // free.
    buildCaseHeader: (args) => {
      const approved = args.workItem.payload.site?.selected === true
      return buildOrsCaseHeader(args, {
        charged: approved,
        registrationOnly: !approved
      })
    },
    buildApplicationSummary: buildAddNewOverseasSiteSummary,
    summaryPartial: 'partials/work-items/add-new-overseas-site-summary.njk'
  },
  [UPDATE_OVERSEAS_SITE]: {
    displayName: 'Update ORS',
    // management-fe: only an approved ORS could be updated before registered
    // ones could be, and management-be fills a missing flag as approved.
    describeRequestType: (payload) =>
      describeOrsRequestType('Update', payload, { approvedWhenUnknown: true }),
    // management-fe's update-overseas-site/case-header.js: never paid for;
    // a registered ORS's update is of the registration, so it shows the
    // registration number.
    buildCaseHeader: (args) =>
      buildOrsCaseHeader(args, {
        charged: false,
        ...(args.workItem.payload.site?.selected === false && {
          registrationOnly: true
        })
      }),
    buildApplicationSummary: buildUpdateOverseasSiteSummary,
    summaryPartial: 'partials/work-items/update-overseas-site-summary.njk'
  },
  [WITHDRAW_OVERSEAS_SITE]: {
    displayName: 'Withdraw approved ORS',
    // management-fe's withdraw-overseas-site/case-header.js: never charged.
    buildCaseHeader: (args) => buildOrsCaseHeader(args, { charged: false }),
    buildApplicationSummary: buildWithdrawOverseasSiteSummary,
    summaryPartial: 'partials/work-items/withdraw-overseas-site-summary.njk'
  },
  [UPGRADE_TONNAGE_BAND]: {
    displayName: 'Upgrade tonnage',
    // management-fe's upgrade-tonnage-band/case-header.js: no site, so the
    // organisation is the title; charged from the top of the payload.
    buildCaseHeader: buildUpgradeTonnageBandHeader,
    buildApplicationSummary: buildUpgradeTonnageBandSummary,
    summaryPartial: 'partials/work-items/upgrade-tonnage-band-summary.njk'
  }
}

// Built once, on first use rather than as this module loads: case-header.js,
// which DEFAULT_CASE_TAB_KEYS comes from, imports this module, so it is still
// loading when this one is.
let built

const types = () => {
  built ??= {
    [RE_ACCREDITATION]: {
      displayName: 'Re-accreditation',
      caseTabs: DEFAULT_CASE_TAB_KEYS,
      buildApplicationSummary,
      summaryLayout: 'standard',
      // Its summary depends on whether it is a reprocessor's or an exporter's
      // (payload.wasteProcessingType).
      hasProcessingType: true,
      // Where AC06's references are: management-be's ReAccreditationPayload
      // AccreditationId and RegistrationNumber, as management-fe's case
      // header reads them.
      references: {
        accreditation: 'accreditationId',
        registration: 'registrationNumber'
      }
    },
    [ADD_OVERSEAS_SITE]: {
      displayName: 'Add registered ORS to accreditation',
      hasProcessingType: false,
      buildCaseHeader: buildOrsCaseHeader,
      // management-fe's add-ORS tabs, less Accreditation summary (RA-769)
      // and Related change applications (RA-770), which RA-752 AC09 does
      // not name.
      caseTabs: [APPLICATION_SUMMARY_TAB_KEY, APPLICATION_HISTORY_TAB_KEY],
      buildApplicationSummary: buildAddOverseasSiteSummary,
      summaryLayout: 'add-overseas-site',
      // As management-fe's add-ORS case header reads them. `application`
      // is the operator application its payload names (RA-755 AC02): the
      // backend's change request push sends its `ApplicationId` as
      // `accreditationApplicationId`, and keeps the work item's id on the
      // change request, not on the application.
      references: IN_YEAR_CHANGE_REFERENCES
    },
    ...Object.fromEntries(
      Object.entries(OTHER_IN_YEAR_CHANGES).map(([typeId, type]) => [
        typeId,
        {
          ...type,
          hasProcessingType: false,
          caseTabs: [APPLICATION_SUMMARY_TAB_KEY, APPLICATION_HISTORY_TAB_KEY],
          references: IN_YEAR_CHANGE_REFERENCES
        }
      ])
    )
  }
  return built
}

/**
 * A work item type, or undefined for one the Regulator view does not know:
 * the page then says the type has no Regulator view, and coreDetails logs it
 * at error.
 *
 * @param {string} typeId
 */
export const getWorkItemType = (typeId) => types()[typeId]
