/**
 * A document as lines to show on a page: a Legacy application as the Mongo
 * shell would print it (the Record page, RA-750), or a work item as the JSON
 * management-be sends (the work item page's Document tab, RA-752).
 */
// Enums the Legacy collection stores as numbers, by the field they are under,
// in the backend's order (docs/openapi/admin-api.yaml in
// epr-register-enrol-backend).
const NUMBERED_ENUMS = {
  sectionStatus: [
    'NotStarted',
    'InProgress',
    'Completed',
    'Submitted',
    'Queried'
  ],
  plannedTonnageBand: ['UpTo500', 'UpTo5000', 'UpTo10000', 'Over10000'],
  scanStatus: ['Pending', 'Clean', 'Infected'],
  documentType: ['SamplingPlan', 'SupportingEvidence']
}

// Where the hyphens go in its 32 hex digits: after each of its first four
// fields (RFC 9562), the last field running to the end.
const AFTER_TIME_LOW = 8
const AFTER_TIME_MID = 12
const AFTER_TIME_HIGH = 16
const AFTER_CLOCK_SEQ = 20
const UUID_HYPHEN_OFFSETS = [
  AFTER_TIME_LOW,
  AFTER_TIME_MID,
  AFTER_TIME_HIGH,
  AFTER_CLOCK_SEQ
]

// A GUID stored as a standard UUID (BSON binary subtype 4), as its usual
// 8-4-4-4-12 text.
function uuid(base64) {
  const hex = Buffer.from(base64, 'base64').toString('hex')
  return UUID_HYPHEN_OFFSETS.reduceRight(
    (text, at) => `${text.slice(0, at)}-${text.slice(at)}`,
    hex
  )
}

// Extended JSON's typed values, written as the Mongo shell writes them, so the
// document reads as it does in the database. One exception: a date outside
// the years 1970 to 9999 arrives as { $numberLong } and is shown as
// ISODate({"$numberLong": …}), which the shell would not print.
function shellValue(value) {
  const keys = Object.keys(value)
  if (keys.length !== 1) {
    return undefined
  }
  const [key] = keys
  const inner = value[key]
  switch (key) {
    case '$oid':
      return `ObjectId("${inner}")`
    case '$date':
      return typeof inner === 'string'
        ? `ISODate("${inner}")`
        : `ISODate(${JSON.stringify(inner)})`
    case '$numberLong':
      return `NumberLong("${inner}")`
    case '$numberDecimal':
      return `NumberDecimal("${inner}")`
    case '$binary':
      return inner.subType === '04'
        ? `UUID("${uuid(inner.base64)}")`
        : `BinData(${Number.parseInt(inner.subType, 16)}, "${inner.base64}")`
    default:
      return undefined
  }
}

/**
 * The id a stored value holds, as text: a string as it is, an ObjectId's hex,
 * a GUID stored as a standard UUID in its usual text. Anything else holds
 * none.
 *
 * @param {unknown} value relaxed extended JSON, or plain JSON
 * @returns {string | undefined}
 */
export function idOf(value) {
  if (typeof value === 'string') {
    return value
  }
  if (value?.$oid !== undefined) {
    return value.$oid
  }
  return value?.$binary?.subType === '04'
    ? uuid(value.$binary.base64)
    : undefined
}

// What follows an array's field in a path, for its items.
const ARRAY_ITEMS = '[]'

/**
 * Every value at a field's path in a document: one, or one for each item of
 * an array on the way (`accreditationOverseasSites[].overseasSiteId`), as
 * the document lines name their paths.
 *
 * @param {unknown} document
 * @param {string} path
 * @returns {unknown[]}
 */
export function valuesAt(document, path) {
  return path.split('.').reduce(
    (values, key) =>
      values.flatMap((value) => {
        const isArray = key.endsWith(ARRAY_ITEMS)
        const inner = value?.[isArray ? key.slice(0, -ARRAY_ITEMS.length) : key]
        if (inner === undefined) {
          return []
        }
        return isArray ? [inner].flat() : [inner]
      }),
    [document]
  )
}

// The document as lines, each with its indent, field name, value and, for an
// enum stored as a number, the enum's name. Empty values are shown as they
// are. typedValue writes an extended JSON value ({ $date }, …) as one value,
// or leaves it to be shown as the object it is. link gives a string or typed
// value its link ({ href }) or marks it as naming no record
// ({ notFound: true }), by its field's dotted path
// (payload.operatorApplicationId; an array's items are under `[]`:
// accreditationOverseasSites[].overseasSiteId) and its value.
function linesOf(document, { numberedEnums, typedValue, link }) {
  const enumName = (key, value) =>
    Number.isInteger(value) ? numberedEnums[key]?.[value] : undefined
  const lines = []
  const add = (depth, key, text, type, extra = {}) =>
    lines.push({
      indent: '  '.repeat(depth),
      key,
      text,
      type,
      comma: false,
      ...extra
    })

  // key is the field shown on the line (none for an array's items); enumKey
  // is the field that names a numbered enum, which for an array's items is
  // the array's field. path is the field's dotted path ('' for the document
  // itself).
  const walk = (value, depth, key, enumKey, path) => {
    if (value === null) {
      return add(depth, key, 'null', 'null')
    }
    if (Array.isArray(value)) {
      if (value.length === 0) {
        return add(depth, key, '[]', 'punctuation')
      }
      add(depth, key, '[', 'punctuation')
      walkEntries(
        value.map((item) => [undefined, item]),
        depth + 1,
        { arrayKey: enumKey, path: `${path}${ARRAY_ITEMS}` }
      )
      return add(depth, undefined, ']', 'punctuation')
    }
    if (typeof value === 'object') {
      const typed = typedValue(value)
      if (typed) {
        return add(depth, key, typed, 'typed', link(path, value))
      }
      const entries = Object.entries(value)
      if (entries.length === 0) {
        return add(depth, key, '{}', 'punctuation')
      }
      add(depth, key, '{', 'punctuation')
      walkEntries(entries, depth + 1, { path })
      return add(depth, undefined, '}', 'punctuation')
    }
    if (typeof value === 'string') {
      return add(depth, key, JSON.stringify(value), 'string', link(path, value))
    }
    return add(depth, key, String(value), typeof value, {
      enumName: enumName(enumKey, value)
    })
  }

  const childPath = (path, key) => {
    if (key === undefined) {
      return path
    }
    return path ? `${path}.${key}` : key
  }
  const walkEntries = (entries, depth, { arrayKey, path }) => {
    entries.forEach(([key, item], index) => {
      walk(item, depth, key, key ?? arrayKey, childPath(path, key))
      if (index < entries.length - 1) {
        lines.at(-1).comma = true
      }
    })
  }

  walk(document, 0, undefined, undefined, '')
  return lines
}

// No value links anywhere.
const noLinks = () => undefined

/**
 * @typedef {(path: string, value: unknown) => ({ href: string } | { notFound: true } | undefined)} LinkFor
 *   a value's link, or its mark as naming no record (RA-755 AC04, AC05), by
 *   its field's dotted path and its value as stored
 */

/**
 * A stored document, as relaxed extended JSON, as the Mongo shell would
 * print it, with each enum Legacy stores as a number named.
 *
 * @param {object} document relaxed extended JSON
 * @param {LinkFor} [link] where the ids in it link to
 * @returns {{ indent: string, key?: string, text: string, type: string, enumName?: string, href?: string, notFound?: true, comma: boolean }[]}
 */
export const documentLines = (document, link = noLinks) =>
  linesOf(document, {
    numberedEnums: NUMBERED_ENUMS,
    typedValue: shellValue,
    link
  })

/**
 * JSON as it was sent: RA-752 AC08's "formatted JSON". A work item stores
 * its enums as names, and any extended JSON value in it ({ "$date": … }) is
 * shown as the object management-be sent.
 *
 * @param {object} value plain JSON
 * @param {LinkFor} [link] where the ids in it link to
 * @returns {{ indent: string, key?: string, text: string, type: string, href?: string, notFound?: true, comma: boolean }[]}
 */
export const jsonLines = (value, link = noLinks) =>
  linesOf(value, { numberedEnums: {}, typedValue: () => undefined, link })
