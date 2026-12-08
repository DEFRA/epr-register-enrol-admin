import Joi from 'joi'

import { accreditationYears } from './accreditation-years.js'
import { getOverseasSiteCountries } from './backend-api/backend-api.js'
import {
  STATUSES as APPLICATION_STATUSES,
  applicationType,
  mostSpecificReference,
  nationName,
  recordHref as legacyRecordHref,
  statusTag
} from './legacy-application.js'
import { maskName } from './mask-personal-data.js'
import { MIGRATION_CONFLICTS } from './migration-conflict-record-type.js'
import { PAYMENTS } from './payment-record-type.js'
import { TAG_COLOURS } from './tag-colours.js'
import {
  NOT_HELD,
  REGISTRATION_NUMBER,
  STATUS,
  held,
  operatorJourneyRecordHref,
  option,
  searchFields,
  searchHint,
  statusCell
} from './record-type-helpers.js'
import { ukDateTime } from './uk-date-time.js'

export { held, operatorJourneyRecordHref, statusCell }
export { PAYMENTS_TYPE } from './payment-record-type.js'

// Shown in a Legacy row for a value the application has none of.
const NONE = 'None'

/**
 * The records the search page (/search) finds, one entry per record type:
 * the Legacy accreditation applications (RA-740), the Operator journey
 * collections (RA-753), the payments (RA-600) and the conflicts the
 * Operator journey migration recorded (RA-823), each read from
 * epr-register-enrol-backend's admin API (its docs/openapi/admin-api.yaml).
 * Each entry is everything the page knows
 * about its type: its backend path, its wording, the fields its search box
 * searches, its filters, how a stored item is checked and how it is shown.
 * Another type is another entry.
 */

const NATIONS = ['England', 'NorthernIreland', 'Scotland', 'Wales'].map(
  (value) => option(value, nationName(value))
)
const MATERIALS = [
  'Aluminium',
  'Fibre',
  'Glass',
  'Paper',
  'Plastic',
  'Steel',
  'Wood'
].map((value) => option(value))

/**
 * @typedef {object} Filter
 * @property {string} name the query parameter, in this page's URL and the backend's
 * @property {string} heading
 * @property {string} [error] its error message, when not "Select <heading> from the list"
 * @property {{ value: string, text: string }[]} [options] the only values it takes
 * @property {import('joi').Schema} [value] the rule for each value, when it has no fixed options
 * @property {(logger: import('pino').Logger) => { ok: true, values: string[] } | { ok: false } | Promise<{ ok: true, values: string[] } | { ok: false }>} [offered]
 *   the values to offer, when it has no fixed options
 * @property {RegExp} [shown] which values from the URL to offer too, when not every valid one
 * @property {string} [unavailable] what the banner says when the values to offer can't be had
 * @property {string} [any] for a filter of one value (radios), the choice that is no filter
 * @property {(criteria: Record<string, unknown>) => boolean} [appliesTo] for a filter that applies to some
 *   searches of its type only, whether it applies to this one: it is offered only then, and a value for it
 *   in any other search is an error, never silently left out
 * @property {string} [notApplicable] that error's message
 */

// A year to filter on, from 2000: one rule for every year filter, so they
// can't drift apart.
const FIRST_YEAR = 2000
const LAST_FOUR_DIGIT_YEAR = 9999
const YEAR = Joi.number().integer().min(FIRST_YEAR).max(LAST_FOUR_DIGIT_YEAR)

const offeredYears = () => ({
  ok: true,
  values: accreditationYears().map(String)
})

// A type's status filter, which offers that type's own statuses.

const yearFilter = (heading) => ({
  name: 'year',
  heading,
  // Four digits, kept as text so it ticks its checkbox, in YEAR's range.
  value: Joi.string()
    .pattern(/^\d{4}$/, 'four digits')
    .custom((value, helpers) =>
      YEAR.validate(value).error ? helpers.error('any.invalid') : value
    ),
  offered: offeredYears
})

/**
 * The Operator journey application types (RA-824 AC02), under the names
 * epr-register-enrol-backend stores and filters them by (`ApplicationType`),
 * with the labels AC02 gives them.
 */
export const APPLICATION_TYPES = [
  option('Accreditation'),
  option('OrsChange', 'ORS change'),
  option('TonnageChange', 'Tonnage change'),
  option('NewRegistration', 'New registration'),
  option('AnnualCharge', 'Annual charge')
]

const applicationTypeFilter = {
  name: 'applicationType',
  heading: 'Application type',
  options: APPLICATION_TYPES
}

// RA-824 AC03: an application's accreditation year is in its accreditation
// details, which only an Accreditation application has. So the year filter
// is offered only when Accreditation is the only application type ticked
// (none ticked is every type), and a year with any other choice is an error
// rather than a search that silently leaves out the other types (AC03: the
// search never silently drops records). The backend refuses the same search.
const accreditationYearFilter = {
  ...yearFilter('Accreditation year'),
  appliesTo: ({ applicationType: types }) =>
    types.length === 1 && types[0] === 'Accreditation',
  notApplicable:
    'Select only Accreditation as the application type, or remove the accreditation year'
}

/**
 * Whether a filter is offered on a search: always, unless it applies to some
 * searches only and not this one, when it is offered only while the search
 * still has a value for it, so the form shows the value that is in error and
 * the user can remove it.
 *
 * @param {Filter} filter
 * @param {Record<string, unknown>} criteria the search, or the form as sent
 */
export const isOffered = (filter, criteria) =>
  !filter.appliesTo ||
  filter.appliesTo(criteria) ||
  tickedValues(filter, criteria[filter.name]).length > 0

/**
 * The filters with a value in a search they don't apply to.
 *
 * @param {RecordType} recordType
 * @param {Record<string, unknown>} criteria the search, as validated
 * @returns {Filter[]}
 */
export const misappliedFilters = (recordType, criteria) =>
  recordType.filters.filter(
    (filter) =>
      filter.appliesTo &&
      tickedValues(filter, criteria[filter.name]).length > 0 &&
      !filter.appliesTo(criteria)
  )

const nationFilter = { name: 'nation', heading: 'Nation', options: NATIONS }

const materialFilter = {
  name: 'material',
  heading: 'Material',
  options: MATERIALS
}

// RA-824 AC03: an application's material and nation are its registration's,
// and the search never silently drops records. So the applications search's
// material and nation each offer one more choice, Not known, as agreed with
// the product owner (Adam Slack): the applications with no current
// registration and, for nation, those whose registration has no nation,
// which no real material or nation finds. Ticked with real values, it finds
// those too, as any filter's values do (RA-753 AC07). Only the applications
// search takes it.
const NOT_KNOWN = 'NotKnown'

const applicationMaterialFilter = {
  ...materialFilter,
  options: [...MATERIALS, option(NOT_KNOWN, 'Not known (no registration)')]
}

const applicationNationFilter = {
  ...nationFilter,
  options: [
    ...NATIONS,
    option(NOT_KNOWN, 'Not known (no registration or no nation)')
  ]
}

/**
 * @typedef {object} RecordType
 * @property {string} value its `type` in this page's URL
 * @property {string} text its name in the record type choice
 * @property {boolean} inUrl whether its links name it (the Legacy type is what a URL with no type means, so its links don't)
 * @property {{ heading: string, field?: string }} [reference] an Operator journey type's own reference: what it is called, and its search row's field (none for a migration conflict, whose row is its own)
 * @property {Filter} [subtype] the filter of an Operator journey type whose records are of several kinds (an application's type, RA-824): its search row's field of the same name is shown in a column of the same heading
 * @property {string} title the page's title and heading for it
 * @property {{ one: string, many: string }} noun what one and many of it are called
 * @property {{ one: string, many: string }} counted what the "Showing" line counts
 * @property {string} path its search in epr-register-enrol-backend
 * @property {string} auditAction what a search of it is recorded as
 * @property {string} unavailable the banner's words when its search fails
 * @property {string} noResults the words when nothing matches
 * @property {string} orderHint
 * @property {string} searchLabel
 * @property {string} searchHint
 * @property {string} searchFieldsHint
 * @property {{ value: string, text: string }[]} searchFields
 * @property {Filter[]} filters
 * @property {string[]} columns the results table's headings
 * @property {(item: object, logger: import('pino').Logger) => { text: string, hint?: string, href?: string, tag?: { text: string, classes: string }, classes?: string }[]} row
 *   one item's cells, in the order of `columns`
 * @property {import('joi').Schema} itemSchema what each stored item must be
 */

/** @type {RecordType} */
const LEGACY = {
  value: 'legacy-accreditation-applications',
  text: 'Legacy: accreditation applications',
  inUrl: false,
  title: 'Search accreditation applications',
  noun: {
    one: 'accreditation application',
    many: 'accreditation applications'
  },
  counted: { one: 'application', many: 'applications' },
  path: '/admin/accreditation-applications',
  auditAction: 'search-legacy-accreditation-applications',
  unavailable:
    'Legacy accreditation application data is unavailable right now.',
  noResults: 'No accreditation applications found',
  orderHint: 'Most recently updated first',
  searchLabel: 'Accreditation, registration or organisation',
  searchHint:
    'All or part of an accreditation number (for example A27ER50011), registration number (for example R25EX), organisation number (for example 500039) or organisation name',
  searchFieldsHint: 'Leave them all unticked to search all four.',
  searchFields: searchFields(
    'accreditationNumber',
    'registrationNumber',
    'organisationNumber',
    'organisationName'
  ),
  filters: [
    {
      ...STATUS,
      error: 'Select statuses from the list',
      options: APPLICATION_STATUSES
    },
    {
      name: 'year',
      heading: 'Accreditation year',
      error: 'Select an accreditation year from the list',
      any: 'Any year',
      value: YEAR.empty(''),
      offered: offeredYears,
      // A year from a shared URL that isn't one of the usual ones is offered
      // too, so the form still shows what is being filtered on. Something
      // that isn't a year at all is not.
      shown: /^\d{4}$/
    }
  ],
  columns: [
    'Reference',
    'Status',
    'Organisation',
    REGISTRATION_NUMBER,
    'Material',
    'Year',
    'Updated'
  ],
  // Its reference, status, organisation (the name masked: it can be a sole
  // trader's own name, Tom's decision for AC14), registration number,
  // material (with type and nation), year and when it was last updated.
  // Nothing else from the stored application (contacts, addresses,
  // signatories, the business plan) reaches the page. Items are not checked:
  // a missing field shows as "None", as on RA-740's page.
  row(application) {
    const updated = ukDateTime(application.updatedAt)
    return [
      {
        text:
          mostSpecificReference(application) ||
          application.applicationId ||
          NONE,
        href: legacyRecordHref(application),
        classes: 'app-results__ref-cell'
      },
      { tag: statusTag(application.applicationStatus) },
      {
        text: application.organisationName
          ? maskName(application.organisationName)
          : 'No name',
        hint: application.orgId || 'No number'
      },
      {
        text: application.registrationReference || NONE,
        classes: 'app-results__reference'
      },
      {
        text: application.materialType || NONE,
        hint: [applicationType(application), nationName(application.nation)]
          .filter(Boolean)
          .join(' · ')
      },
      { text: application.year || NONE },
      {
        text: updated?.date ?? NONE,
        hint: updated?.time,
        classes: 'app-results__updated'
      }
    ]
  },
  itemSchema: Joi.object()
}

// What the backend always sends with an Operator journey item, and the
// reference shown for it, null when not held. An item without them is a
// response this page can't show, so the search fails rather than showing a
// made-up row. The organisation's name and the reference may also be blank
// (the backend's types allow it, and seeding copies an ORS ID unchecked):
// that is a value not held, shown as for null, not a reason to fail every
// row of the search.
function itemSchema({ statuses, reference, subtype }) {
  return Joi.object({
    id: Joi.string().required(),
    organisation: Joi.object({
      id: Joi.string().required(),
      name: Joi.string().allow(null, '').required(),
      number: Joi.number().integer().allow(null).required()
    })
      .unknown(true)
      .required(),
    updatedAt: Joi.string().isoDate().required(),
    ...(statuses && {
      // Any status the backend stores: one this page doesn't know is shown
      // as stored and logged, not refused (see statusCell).
      status: Joi.string().required()
    }),
    ...(subtype && {
      // Any value the backend stores: one this page doesn't know is shown
      // as stored and logged, as a status is (see subtypeText).
      [subtype.name]: Joi.string().required()
    }),
    ...(!reference.field.includes('.') && {
      [reference.field]: Joi.string().allow(null, '').required()
    })
  }).unknown(true)
}

/**
 * A record's kind, in words: an application's type (RA-824), by its label,
 * or, for one the page doesn't know, as stored, logged at Error with the
 * record type and ID so it is noticed, as statusCell does for a status.
 *
 * @param {RecordType} type an Operator journey type with a subtype
 * @param {{ id: string } & Record<string, string>} item its search row, or its record's id and stored value
 * @param {import('pino').Logger} logger
 * @returns {string}
 */
export function subtypeText(type, item, logger) {
  const { name, heading, options } = type.subtype
  const known = options.find(({ value }) => value === item[name])
  if (known) {
    return known.text
  }
  logger.error(
    { record: { type: type.value, id: item.id }, [name]: item[name] },
    `epr-register-enrol-backend GET ${type.path} returned an ${heading.toLowerCase()} this page does not know`
  )
  return item[name]
}

const fieldOf = (item, field) =>
  field.split('.').reduce((value, key) => value[key], item)

/**
 * An Operator journey search row as a link to its record's page: its
 * reference, or its ID when it has none yet (as the backend's contract
 * says). The results table and the Linked records panel (RA-755) show it
 * the same way.
 *
 * @param {RecordType} type an Operator journey type
 * @param {{ id: string }} item a row of its search
 * @returns {{ text: string, href: string }}
 */
export const recordLink = (type, item) => ({
  text: String(held(fieldOf(item, type.reference.field)) ?? item.id),
  href: operatorJourneyRecordHref(type, item.id)
})

// An Operator journey type, from what makes it different. One results row
// (AC09, AC10) is its reference, or its ID when it has none yet (as the
// backend's contract says), linking to its record page, its status, its
// organisation's name (masked, Tom's decision for AC14) and number, and when
// it last changed, with, for a type of several kinds, its kind after its
// reference (RA-824 AC05). Nothing else from the item reaches the page.
function operatorJourneyType({
  noun,
  searchFields: fields,
  filters,
  statuses,
  reference,
  subtype,
  ...rest
}) {
  const type = {
    ...rest,
    inUrl: true,
    statuses,
    reference,
    subtype,
    title: `Search Operator journey ${noun.many}`,
    noun,
    counted: noun,
    auditAction: `search-operator-journey-${rest.value}`,
    unavailable: `Operator journey ${noun.many} are unavailable right now.`,
    noResults: 'No records found',
    orderHint: 'Most recently changed first',
    searchLabel: `Search ${noun.many}`,
    searchHint: searchHint(fields),
    searchFieldsHint: 'Leave them all unticked to search them all.',
    searchFields: fields,
    filters: filters.map((filter) =>
      filter === STATUS ? { ...STATUS, options: statuses } : filter
    ),
    columns: [
      reference.heading,
      ...(subtype ? [subtype.heading] : []),
      ...(statuses ? ['Status'] : []),
      'Organisation',
      'Last changed'
    ],
    itemSchema: itemSchema({ statuses, reference, subtype })
  }
  type.row = (item, logger) => {
    const updated = ukDateTime(item.updatedAt)
    return [
      { ...recordLink(type, item), classes: 'app-results__ref-cell' },
      ...(subtype ? [{ text: subtypeText(type, item, logger) }] : []),
      // Every type with statuses has a Status column, so a cell for each row.
      ...(statuses ? [statusCell(type, item, logger)] : []),
      {
        text:
          held(item.organisation.name) === null
            ? NOT_HELD
            : maskName(item.organisation.name),
        hint: String(item.organisation.number ?? NOT_HELD)
      },
      {
        text: updated.date,
        hint: updated.time,
        classes: 'app-results__updated'
      }
    ]
  }
  return type
}

/**
 * What the Operator journey applications type was called before RA-824
 * widened it from Accreditation applications to every application type. Its
 * search and record page links redirect to the type's own, so links shared
 * before the rename keep working (RA-753 AC13, which RA-824 keeps).
 */
export const FORMER_APPLICATIONS_TYPE = 'accreditation-applications'

/** @type {RecordType[]} */
export const RECORD_TYPES = [
  LEGACY,
  operatorJourneyType({
    value: 'accreditations',
    text: 'Operator journey: accreditations',
    noun: { one: 'accreditation', many: 'accreditations' },
    path: '/admin/operator-journey/accreditations',
    reference: {
      heading: 'Accreditation number',
      field: 'accreditationNumber'
    },
    statuses: [
      { value: 'Approved', text: 'Approved', classes: TAG_COLOURS.green },
      { value: 'Suspended', text: 'Suspended', classes: TAG_COLOURS.orange },
      { value: 'Cancelled', text: 'Cancelled', classes: TAG_COLOURS.grey }
    ],
    searchFields: searchFields(
      'id',
      'accreditationNumber',
      'registrationNumber',
      'organisationNumber',
      'organisationName'
    ),
    filters: [
      STATUS,
      yearFilter('Year'),
      {
        name: 'tonnageBand',
        heading: 'Tonnage band',
        options: [
          option('up_to_500', 'Up to 500 tonnes'),
          option('up_to_5000', 'Up to 5,000 tonnes'),
          option('up_to_10000', 'Up to 10,000 tonnes'),
          option('over_10000', 'Over 10,000 tonnes')
        ]
      }
    ]
  }),
  // Every application type (RA-824), each found as its current version.
  {
    ...operatorJourneyType({
      value: 'applications',
      text: 'Operator journey: applications',
      noun: { one: 'application', many: 'applications' },
      path: '/admin/operator-journey/applications',
      reference: {
        heading: 'Application reference',
        field: 'applicationReference'
      },
      subtype: applicationTypeFilter,
      // Every application type stores the one ApplicationStatus, the same
      // values as Legacy, shown the same way.
      statuses: APPLICATION_STATUSES,
      searchFields: searchFields(
        'id',
        'applicationReference',
        'accreditationNumber',
        'registrationNumber',
        'organisationNumber',
        'organisationName'
      ),
      filters: [
        applicationTypeFilter,
        STATUS,
        accreditationYearFilter,
        applicationMaterialFilter,
        applicationNationFilter
      ]
    }),
    // Recorded under the name it had before RA-824 widened it, so a search of
    // the audit log for that name still finds every search of it. Its
    // criteria say which application types were ticked.
    auditAction: `search-operator-journey-${FORMER_APPLICATIONS_TYPE}`
  },
  operatorJourneyType({
    value: 'registrations',
    text: 'Operator journey: registrations',
    noun: { one: 'registration', many: 'registrations' },
    path: '/admin/operator-journey/registrations',
    reference: { heading: REGISTRATION_NUMBER, field: 'registrationNumber' },
    statuses: [
      { value: 'Created', text: 'Created', classes: TAG_COLOURS.blue },
      { value: 'Approved', text: 'Approved', classes: TAG_COLOURS.green },
      { value: 'Rejected', text: 'Rejected', classes: TAG_COLOURS.red },
      { value: 'Cancelled', text: 'Cancelled', classes: TAG_COLOURS.grey }
    ],
    searchFields: searchFields(
      'id',
      'registrationNumber',
      'organisationNumber',
      'organisationName'
    ),
    filters: [STATUS, materialFilter, nationFilter]
  }),
  operatorJourneyType({
    value: 'organisations',
    text: 'Operator journey: organisations',
    noun: { one: 'organisation', many: 'organisations' },
    path: '/admin/operator-journey/organisations',
    reference: { heading: 'Organisation number', field: 'organisation.number' },
    // An organisation has no status, so no Status column (Tom agreed).
    searchFields: searchFields('id', 'organisationNumber', 'organisationName'),
    filters: [
      nationFilter,
      {
        name: 'hasRegistration',
        heading: 'Registration',
        options: [
          option('true', 'Has a registration'),
          option('false', 'Has no registration')
        ]
      }
    ]
  }),
  operatorJourneyType({
    value: 'overseas-sites',
    text: 'Operator journey: overseas reprocessing sites',
    noun: {
      one: 'overseas reprocessing site',
      many: 'overseas reprocessing sites'
    },
    path: '/admin/operator-journey/overseas-sites',
    reference: { heading: 'ORS ID', field: 'orsId' },
    statuses: [
      { value: 'Proposed', text: 'Proposed', classes: TAG_COLOURS.blue },
      { value: 'Active', text: 'Active', classes: TAG_COLOURS.green },
      { value: 'Discarded', text: 'Discarded', classes: TAG_COLOURS.grey }
    ],
    searchFields: searchFields(
      'id',
      'orsId',
      'registrationNumber',
      'organisationNumber',
      'organisationName'
    ),
    filters: [
      STATUS,
      {
        name: 'country',
        heading: 'Country',
        // As the backend takes it: as stored, 1 to 100 characters.
        value: Joi.string()
          .max(100)
          .pattern(/^\P{Cc}+$/u, 'no control characters'),
        offered: getOverseasSiteCountries,
        unavailable:
          'Overseas site countries are unavailable right now, so Country offers only the countries in the search.'
      }
    ]
  }),
  MIGRATION_CONFLICTS,
  PAYMENTS
]

/**
 * The record type a search is of. A search with no `type` is of the Legacy
 * accreditation applications, so every /search link and bookmark made before
 * the record type choice keeps working (Tom's decision, RA-753).
 *
 * @param {unknown} value the `type` from the URL, once an empty one is none
 * @returns {RecordType | undefined} none for a value that isn't a type
 */
export const recordTypeOf = (value) =>
  value === undefined
    ? LEGACY
    : RECORD_TYPES.find((type) => type.value === value)

/**
 * A filter's values in the search, as text: a list filter's own, or a
 * one-value filter's value when it has one.
 *
 * @param {Filter} filter
 * @param {string[] | string | number | undefined} value
 * @returns {string[]}
 */
export function tickedValues(filter, value) {
  if (filter.any === undefined) {
    return value
  }
  return value === undefined || value === '' ? [] : [String(value)]
}

const isShown = (filter, value) =>
  filter.shown ? filter.shown.test(value) : !filter.value.validate(value).error

/**
 * The options a filter offers: its own, or the values offered with any
 * others in the search that it would show, so the form still shows what is
 * being filtered on.
 *
 * @param {Filter} filter
 * @param {string[]} ticked
 * @param {string[]} [offered] the values to offer, for a filter with no options of its own
 */
export const filterOptions = (filter, ticked, offered = []) =>
  filter.options ??
  [
    ...new Set([
      ...offered,
      ...ticked.filter((value) => isShown(filter, value))
    ])
  ].map((v) => option(v))
