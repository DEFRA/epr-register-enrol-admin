import Joi from 'joi'

import {
  LOOKUP_IDENTIFIERS,
  LOOKUP_NAMES
} from '#/server/common/helpers/legacy-vs-model.js'
import { MODEL_COMPARISONS_PATH } from '#/server/common/helpers/backend-api/backend-api.js'
import {
  RECORD_PATH,
  statusTag
} from '#/server/common/helpers/legacy-application.js'
import { maskPersonalData } from '#/server/common/helpers/mask-personal-data.js'
import {
  MIGRATION_CONFLICTS,
  kindText
} from '#/server/common/helpers/migration-conflict-record-type.js'
import { operatorJourneyRecordHref } from '#/server/common/helpers/record-type-helpers.js'
import { TAG_COLOURS } from '#/server/common/helpers/tag-colours.js'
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
// is a whole number; a registration or accreditation number is text, as the
// backend takes it (1 to 100 characters), without hidden characters.
const reference = Joi.string()
  .trim()
  .min(1)
  .max(100)
  .pattern(/^\P{Cc}+$/u)
const IDENTIFIER_RULES = {
  applicationId: Joi.string()
    .trim()
    .lowercase()
    .pattern(/^[\da-f]{24}$/),
  registrationNumber: reference,
  accreditationNumber: reference,
  organisationNumber: Joi.string()
    .trim()
    .pattern(/^\d{1,18}$/)
}

const IDENTIFIER_MESSAGES = {
  applicationId:
    'Enter an application ID: 24 characters, the digits 0 to 9 and the letters a to f',
  registrationNumber: 'Enter a registration number',
  accreditationNumber: 'Enter an accreditation number',
  organisationNumber: 'Enter an organisation number, in digits only'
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

const OUTCOMES = {
  matching: { text: 'Matching', classes: TAG_COLOURS.green },
  acceptedConflicts: { text: 'Accepted conflicts', classes: TAG_COLOURS.blue },
  withDifferences: { text: 'With differences', classes: TAG_COLOURS.red },
  notMigrated: { text: 'Not migrated', classes: TAG_COLOURS.grey },
  unreadable: { text: 'Unreadable', classes: TAG_COLOURS.orange }
}

const REASONS = {
  SiblingHoldsValue: 'Another application in the group holds the value',
  PreviousNumberOfSibling:
    'The previous number of another application in the group',
  DerivedFromFlag: 'Derived from a flag in the Legacy application',
  SeededFromReEx: 'Seeded from ReEx',
  NoSource: 'No source found'
}

const SIBLING_VALUES = {
  same: 'Same value',
  differs: 'Different value',
  blank: 'Blank'
}

const WITHHELD = 'Withheld'
const PERSONAL = 'Personal data: not shown'

const legacyHref = (applicationId) =>
  `${RECORD_PATH}/${encodeURIComponent(applicationId)}`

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

const differenceRow = ({
  path,
  kind,
  acceptedByConflict,
  legacyValue,
  modelValue
}) => ({
  path,
  kind: kind === 'modelOnly' ? 'Only in the model' : 'Differs',
  accepted: acceptedByConflict ? 'Yes' : 'No',
  // The Legacy application holds nothing for a field only the model holds.
  legacyValue:
    maskedValue(path, legacyValue) ??
    (kind === 'modelOnly' ? 'Not held' : WITHHELD),
  modelValue: maskedValue(path, modelValue) ?? WITHHELD
})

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
    level: field.level === 'registration' ? 'Registration' : 'Organisation',
    value: field.personal
      ? PERSONAL
      : (maskedValue(field.path, field.modelValue) ?? WITHHELD),
    siblings: field.siblings.map(({ applicationId, value }) => ({
      applicationId,
      href: legacyHref(applicationId),
      value: SIBLING_VALUES[value]
    })),
    history: history && {
      registrationId: history.registrationId,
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

function applicationView(application, logger) {
  return {
    applicationId: application.applicationId,
    href: legacyHref(application.applicationId),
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
    conflicts: application.conflicts.map(({ id, kind }) => ({
      id,
      kind: kindText(kind, id, logger, MODEL_COMPARISONS_PATH),
      href: operatorJourneyRecordHref(MIGRATION_CONFLICTS, id)
    }))
  }
}

/**
 * The comparison as the page shows it: each registration group, its
 * applications newest first as the backend sends them.
 *
 * @param {object} comparison as getModelComparison returns it
 * @param {import('pino').Logger} logger
 */
export function comparisonView(comparison, logger) {
  return {
    leftOut: comparison.applicationsLeftOut,
    groups: comparison.groups.map((group) => ({
      organisationId: group.organisationId,
      registrationId: group.registrationId,
      applications: group.applications.map((application) =>
        applicationView(application, logger)
      )
    }))
  }
}
