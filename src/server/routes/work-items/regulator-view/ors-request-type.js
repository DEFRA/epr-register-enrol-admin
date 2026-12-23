/**
 * The request type label for an ORS case whose site may be an approved or a
 * registered ORS. Ported from management-fe (origin/main da42f75)
 * src/server/work-items/core/ors-request-type.js for RA-947, unchanged:
 * "<verb> approved ORS" when the site is explicitly `selected`, else
 * "<verb> registered ORS". With no flag (an item submitted before the
 * operator backend sent it) it reads as registered, unless the type reads a
 * missing flag as approved.
 *
 * @param {string} verb the label's first word, e.g. 'New' or 'Update'
 * @param {object} payload work item payload
 * @param {object} [options]
 * @param {boolean} [options.approvedWhenUnknown] reads a site as approved
 *   unless its `selected` is false
 * @returns {string}
 */
export function describeOrsRequestType(
  verb,
  payload,
  { approvedWhenUnknown = false } = {}
) {
  const selected = payload?.site?.selected
  const approved = approvedWhenUnknown ? selected !== false : selected === true
  const kind = approved ? 'approved' : 'registered'
  return `${verb} ${kind} ORS`
}
