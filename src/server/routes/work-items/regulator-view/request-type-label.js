/**
 * The label naming a work item's request type, as the work items list's Type
 * column and the Regulator view's case header show it. Ported from
 * management-fe (origin/main da42f75)
 * src/server/work-items/core/request-type-label.js for RA-947, unchanged.
 *
 * A type can work its label out from the work item's own payload with an
 * optional `describeRequestType(payload)`, e.g. an ORS update named
 * "approved" or "registered" from the site's `selected` flag. When it has
 * none, or it gives no label for this payload, the type's fixed
 * `displayName` is the label.
 *
 * @param {object|undefined} type the work item type (work-item-types.js)
 * @param {object} [payload] the work item's payload
 * @returns {string|null} null when there is no type
 */
export function requestTypeLabel(type, payload) {
  if (!type) {
    return null
  }
  return type.describeRequestType?.(payload) || type.displayName
}
