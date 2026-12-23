// Ported from management-fe (origin/main da42f75), src/server/routes/add-overseas-site/case-header.js, for RA-947. A copy: there is no shared package to import it from.
// Admin UI changes, besides import paths: none.
import { buildOrsCaseHeader } from './ors-case-header.js'

/**
 * The add-ORS case header: the shared ORS case header (`ors-case-header.js`),
 * a site title, no organisation name or Org ID, and rows of four meta items.
 *
 * @param {object} args the `buildCaseHeader` arguments
 * @returns {object} the `appCaseHeader` macro params
 */
export function buildAddOverseasSiteHeader(args) {
  return buildOrsCaseHeader(args)
}
