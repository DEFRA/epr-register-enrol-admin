import Joi from 'joi'

import {
  LOOKUP_IDENTIFIERS,
  LOOKUP_NAMES,
  NEWEST_TAG,
  OUTCOMES,
  legacyApplicationHref,
  legacyStateNotice
} from '#/server/common/helpers/legacy-vs-model.js'
import { conflictLinks } from '#/server/common/helpers/legacy-vs-model-conflicts.js'
import { statusTag } from '#/server/common/helpers/legacy-application.js'
import { maskPersonalData } from '#/server/common/helpers/mask-personal-data.js'
import { operatorJourneyRecordHref } from '#/server/common/helpers/record-type-helpers.js'
import { ukDateTimeText } from '#/server/common/helpers/uk-date-time.js'

/**
 * RA-931: what the Legacy vs model page takes and shows. The page is looked
 * up by one identifier, from its own form (`by` and `value`) or from a link
 * (`?applicationId=…`, the name the backend takes); either way, the value
 * must be one the backend would take, so a bad one is a form error, not a
 * failed call.
 */

// What each identifier may be. An application ID is an ObjectId, 24 hex
// characters, lower-cased as the backend states them; an organisation number
// is a whole number the backend can hold (an int); a registration or
// accreditation number, or ReEx's organisation ID, is text, as the backend
// takes it (1 to 100 characters), without hidden characters.
const reference = Joi.string()
  .trim()
  .min(1)
  .max(100)
  .pattern(/^\P{Cc}+$/u)
// The largest organisation number: a 32-bit signed integer.
const MAX_ORGANISATION_NUMBER = 2147483647
const IDENTIFIER_RULES = {
  applicationId: Joi.string()
    .trim()
    .lowercase()
    .pattern(/^[\da-f]{24}$/),
  registrationNumber: reference,
  accreditationNumber: reference,
  organisationNumber: Joi.string()
    .trim()
    .pattern(/^\d{1,10}$/)
    .custom((value, helpers) =>
      Number(value) <= MAX_ORGANISATION_NUMBER
        ? value
        : helpers.error('number.max')
    ),
  organisationId: reference
}

const IDENTIFIER_MESSAGES = {
  applicationId:
    'Enter an application ID: 24 characters, the digits 0 to 9 and the letters a to f',
  registrationNumber: 'Enter a registration number',
  accreditationNumber: 'Enter an accreditation number',
  organisationNumber:
    'Enter an organisation number: digits only, no larger than 2147483647',
  organisationId: 'Enter an organisation ID'
}
const CHOOSE_ONE = 'Select what to look up by'
const ONE_AT_A_TIME = 'Look up by one identifier at a time'

// The page's own form: which identifier, and its value.
const formLookup = Joi.object({
  by: Joi.string()
    .valid(...LOOKUP_NAMES)
    .required(),
  value: Joi.alternatives()
    .conditional('by', {
      switch: LOOKUP_NAMES.map((name) => ({
        is: name,
        then: IDENTIFIER_RULES[name]
      }))
    })
    .required()
})

// A link: at most one identifier, by its own name. None is the empty form.
const linkLookup = Joi.object(
  Object.fromEntries(LOOKUP_NAMES.map((name) => [name, IDENTIFIER_RULES[name]]))
).oxor(...LOOKUP_NAMES)

export const lookupQuery = Joi.object()
  .when(Joi.object({ value: Joi.exist() }).unknown(), {
    then: formLookup,
    otherwise: linkLookup
  })
  .options({ abortEarly: false })

/**
 * The identifier a valid query looks up by, or nothing for the empty form.
 *
 * @param {Record<string, string>} query as validated by lookupQuery
 * @returns {{ by: string, value: string } | undefined}
 */
export function lookupOf(query) {
  if (query.by) {
    return { by: query.by, value: query.value }
  }
  const by = LOOKUP_NAMES.find((name) => query[name] !== undefined)
  return by && { by, value: query[by] }
}

/**
 * The form as the user filled it in, from the raw query of a lookup that is
 * not valid: its identifier and value, or a link's one identifier.
 *
 * @param {Record<string, unknown>} query the query as sent
 * @returns {{ by?: string, value?: string }}
 */
export function formFromRawQuery(query) {
  const firstText = (value) => [value].flat().find((v) => typeof v === 'string')
  if ('value' in query) {
    return { by: firstText(query.by), value: firstText(query.value) }
  }
  const named = LOOKUP_NAMES.filter((name) => name in query)
  return named.length === 1
    ? { by: named[0], value: firstText(query[named[0]]) }
    : {}
}

/**
 * The error summary for a lookup that is not valid, one entry per thing
 * wrong, each linking to its field.
 *
 * @param {import('joi').ValidationError} error
 * @param {{ by?: string }} form
 */
export function lookupErrors(error, form) {
  const errors = new Map()
  const chooseOne = () =>
    errors.set('by', { field: 'by', text: CHOOSE_ONE, href: '#by' })
  for (const { path } of error.details) {
    const [field] = path
    const name = field === 'value' ? form.by : field
    if (name in IDENTIFIER_MESSAGES) {
      errors.set('value', {
        field: 'value',
        text: IDENTIFIER_MESSAGES[name],
        href: '#value'
      })
    } else if (field === 'by' || field === 'value') {
      chooseOne()
    } else {
      // More than one identifier, or a parameter the page doesn't take.
      errors.set('one', { field: 'by', text: ONE_AT_A_TIME, href: '#by' })
    }
  }
  return [...errors.values()]
}

/** The identifier choices, with the one in the form ticked. */
export const identifierItems = (chosen) =>
  LOOKUP_IDENTIFIERS.map(({ value, text }) => ({
    value,
    text,
    checked: value === chosen
  }))

/** An identifier's name in words, as the page says it mid-sentence. */
export function identifierText(by) {
  const { text } = LOOKUP_IDENTIFIERS.find(({ value }) => value === by)
  return text[0].toLowerCase() + text.slice(1)
}

const REASONS = {
  SiblingHoldsValue: 'Another application in the group holds the value',
  PreviousNumberOfSibling:
    'The previous number of another application in the group',
  DerivedFromFlag: 'Derived from a flag in the Legacy application',
  SeededFromReEx: 'Seeded from ReEx',
  NoSource: 'No source found'
}

const LEVELS = {
  registration: 'Registration',
  organisation: 'Organisation',
  application: 'Application'
}

const SIBLING_VALUES = {
  same: 'Same value',
  differs: 'Different value',
  blank: 'Blank'
}

const WITHHELD = 'Withheld'
const IN_A_LIST = 'Inside a list: not shown'
const NOT_HELD = 'Not held'
const PERSONAL = 'Personal data: not shown'

// What each kind of difference is called; only a model-only value is
// explained by the comparison (its own section below the table), the rest
// are not (RA-931 spec: "flagged as 'not explained by this tool'").
const DIFFERENCE_KINDS = {
  modelOnly: {
    text: 'Only in the model',
    explanation: 'See values only the model holds'
  },
  legacyOnly: {
    text: 'Legacy only',
    explanation: 'Not explained by this tool'
  },
  differs: { text: 'Differs', explanation: 'Not explained by this tool' }
}

// The side that holds no value for the kind: the Legacy application for a
// model-only field, the model for a Legacy-only one. Any other value not
// sent was withheld.
const NOT_HELD_BY = { modelOnly: 'legacy', legacyOnly: 'model' }

const dateText = (instant) => (instant ? ukDateTimeText(instant) : undefined)

/**
 * A value at a field path, through the shared masking (AGENTS.md): the
 * backend withholds personal values, and anything it sends is still masked
 * as the field would be in a stored document. A path names list items with
 * `[]`, as in `overseasSites.sites[].siteName`.
 *
 * @param {string} path
 * @param {string | null} value
 * @returns {string | undefined} nothing for a value not sent
 */
export function maskedValue(path, value) {
  if (value === null || value === '') {
    return undefined
  }
  const keys = path.split(/[.[\]]+/).filter(Boolean)
  const nested = keys.reduceRight((inner, key) => ({ [key]: inner }), value)
  return keys.reduce((held, key) => held[key], maskPersonalData(nested))
}

function differenceRow({
  path,
  kind,
  acceptedByConflict,
  legacyValue,
  modelValue
}) {
  // The backend never sends the values of a path inside a list (`[]`).
  const unsent = path.includes('[]') ? IN_A_LIST : WITHHELD
  const notSent = (side) => (NOT_HELD_BY[kind] === side ? NOT_HELD : unsent)
  return {
    path,
    kind: DIFFERENCE_KINDS[kind].text,
    explanation: DIFFERENCE_KINDS[kind].explanation,
    accepted: acceptedByConflict ? 'Yes' : 'No',
    legacyValue: maskedValue(path, legacyValue) ?? notSent('legacy'),
    modelValue: maskedValue(path, modelValue) ?? notSent('model')
  }
}

// The Registration's Operator journey record page, on its Versions tab: the
// page takes the registration's entity id, and the tab's panel is #versions.
const versionsHref = (registrationId) =>
  `${operatorJourneyRecordHref({ value: 'registrations' }, registrationId)}#versions`

const versionChange = ({ version, validFrom, reason, change }) => ({
  version,
  validFrom: ukDateTimeText(validFrom),
  reason,
  change
})

function modelOnlyField(field) {
  const { registrationHistory: history, organisationSource: source } = field
  return {
    path: field.path,
    reason: REASONS[field.reason] ?? field.reason,
    explained: field.explained,
    level: LEVELS[field.level],
    value: field.personal
      ? PERSONAL
      : (maskedValue(field.path, field.modelValue) ?? WITHHELD),
    siblings: field.siblings.map(({ applicationId, value }) => ({
      applicationId,
      href: legacyApplicationHref(applicationId),
      value: SIBLING_VALUES[value]
    })),
    history: history && {
      registrationId: history.registrationId,
      versionsHref: versionsHref(history.registrationId),
      firstSet: history.firstSet && versionChange(history.firstSet),
      laterChanges: history.laterChanges.map(versionChange)
    },
    source: source && {
      system: source.system,
      importedAt: dateText(source.importedAt),
      updatedAt: ukDateTimeText(source.updatedAt)
    }
  }
}

function applicationView(application, index, logger) {
  return {
    // The first of a group is the one the migration treats as newest.
    newest: index === 0 && NEWEST_TAG,
    applicationId: application.applicationId,
    href: legacyApplicationHref(application.applicationId),
    status:
      application.applicationStatus && statusTag(application.applicationStatus),
    updatedAt: dateText(application.updatedAt),
    registrationReference: application.registrationReference || undefined,
    accreditationReference: application.accreditationReference || undefined,
    outcome: OUTCOMES[application.outcome],
    allAsExpected: application.outcome === 'matching',
    unreadableKind:
      application.outcome === 'unreadable'
        ? application.unreadableKind || undefined
        : undefined,
    differences: application.differences.map(differenceRow),
    modelOnly: application.modelOnly.map(modelOnlyField),
    conflicts: conflictLinks(application.conflicts, logger),
    conflictsUnreadableKind: application.conflictsUnreadableKind || undefined
  }
}

/**
 * The comparison as the page shows it: each registration group, its
 * applications in the order the backend sends them (approved first, then most
 * recently updated), the first being the one the migration treats as newest.
 *
 * @param {object} comparison as getModelComparison returns it
 * @param {import('pino').Logger} logger
 */
export function comparisonView(comparison, logger) {
  return {
    notice: legacyStateNotice(comparison.legacyState),
    leftOut: comparison.applicationsLeftOut,
    groups: comparison.groups.map((group) => ({
      organisationId: group.organisationId,
      registrationId: group.registrationId,
      applications: group.applications.map((application, index) =>
        applicationView(application, index, logger)
      )
    }))
  }
}
