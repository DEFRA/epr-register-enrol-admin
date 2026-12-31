import Joi from 'joi'

import { nationName } from '#/server/common/helpers/legacy-application.js'
import { kindText } from '#/server/common/helpers/migration-conflict-record-type.js'
import { held, subtypeText } from '#/server/common/helpers/record-types.js'
import { ukDateTimeText } from '#/server/common/helpers/uk-date-time.js'

/**
 * What the Operator journey Record page (RA-754) knows about each record
 * type's stored document (docs/openapi/admin-api.yaml in
 * epr-register-enrol-backend, `OperatorJourney*Document`): what it must hold,
 * its name, and the core details shown beside it (AC05). A stored document
 * holds no nulls, so a field that is not there is not held.
 */

// What a record id in the URL may be: an ObjectId, 24 hex characters, as the
// backend takes it. Anything else is not found without asking it. An id typed
// in capitals is the same record, but the backend states ids in lower case and
// the page compares them as text, so the id is lower-cased here, once, and
// that is the id the page asks the backend for, compares, audits and links.
export const recordIdParam = Joi.string()
  .lowercase()
  .pattern(/^[\da-f]{24}$/)

export const recordQuery = Joi.object({
  version: Joi.number().integer().min(1).max(Number.MAX_SAFE_INTEGER)
})

// A stored identifier may be blank (the search shows a blank one as not held,
// RA-753): not held, as when absent.
const blankable = Joi.string().allow('')

const objectId = Joi.object({ $oid: Joi.string().required() }).unknown(true)

// Every version document holds the entity's id and its version number, which
// the page checks against the versions list.
const versionedDocument = (fields) =>
  Joi.object({
    entityId: objectId.required(),
    version: Joi.number().integer().min(1).required(),
    status: Joi.string().required(),
    ...fields
  }).unknown(true)

// A stored value as the page's text: a number as its digits.
const asText = (value) => (value === undefined ? undefined : String(value))

const REGISTRATION_NUMBER = 'Registration number'

// A registration's number, which only the registration holds (AC05): the
// document has its id.
const registrationNumberLookup = (id) => ({
  key: REGISTRATION_NUMBER,
  type: 'registrations',
  field: 'registrationNumber',
  id
})

/**
 * @typedef {object} Detail one core detail
 * @property {string} key
 * @property {string | null} [value] what it copies, when it holds one
 * @property {{ text: string, classes: string }} [tag] the status, for the Status detail
 * @property {string} [since] the date the status changed, for the Status detail
 * @property {boolean} [unavailable] its value couldn't be looked up
 * @property {boolean} [reference] shown in the monospace face
 */

/**
 * @typedef {object} RecordPage
 * @property {boolean} versioned whether the type keeps every version of a record, so its page has a Versions tab (AC10)
 * @property {import('joi').Schema} schema what a stored document of the type must hold besides its `_id`
 * @property {string} reference the document's field holding its own reference, the first core detail and the page's heading, under the type's reference heading
 * @property {(value: string, id: string, logger: import('pino').Logger, endpoint: string) => string} [referenceText] the reference in words, when it is stored as a code; `endpoint` is the backend path the document came from, for its logs
 * @property {(document: object, record: { type: import('#/server/common/helpers/record-types.js').RecordType, id: string, logger: import('pino').Logger }) => Detail[]} details
 *   the type's other details, from the current version's document
 * @property {{ key: string, type: string, field: string, id: (document: object) => string | undefined }[]} lookups
 *   details only another record holds: its name, the record type to ask, the field of its search row that holds it, and the id of the record in the document
 * @property {{ by: string, value: (document: object, id: string) => string | number | undefined }} [legacyVsModel]
 *   RA-931: the identifier the Legacy vs model page looks the record up by, and its value; a record that holds none gets no link
 */

/** @type {Record<string, RecordPage>} */
export const RECORD_PAGES = {
  accreditations: {
    versioned: true,
    schema: versionedDocument({
      registrationId: objectId.required(),
      applicationId: objectId,
      accreditationNumber: blankable
    }),
    reference: 'accreditationNumber',
    details: () => [],
    // AC05: the accreditation holds only the ids of its registration and
    // application; their numbers are theirs.
    lookups: [
      registrationNumberLookup((document) => document.registrationId.$oid),
      {
        key: 'Application reference',
        type: 'applications',
        field: 'applicationReference',
        id: (document) => document.applicationId?.$oid
      }
    ],
    // The approving application's entityId, which is its Legacy application's
    // _id (AccreditationEntity.ApplicationId); none for an accreditation
    // approved without an application.
    legacyVsModel: {
      by: 'applicationId',
      value: (document) => document.applicationId?.$oid
    }
  },
  // Any application type (RA-824), its type shown as the search shows it.
  applications: {
    versioned: true,
    schema: versionedDocument({
      applicationType: Joi.string().required(),
      registrationId: objectId,
      applicationReference: blankable
    }),
    reference: 'applicationReference',
    details: (document, { type, id, logger }) => [
      {
        key: type.subtype.heading,
        value: subtypeText(
          type,
          { id, applicationType: document.applicationType },
          logger
        )
      }
    ],
    lookups: [
      registrationNumberLookup((document) => document.registrationId?.$oid)
    ],
    // A migrated application's entity id is its Legacy application's _id.
    legacyVsModel: { by: 'applicationId', value: (_document, id) => id }
  },
  registrations: {
    versioned: true,
    schema: versionedDocument({
      registrationNumber: blankable,
      material: Joi.string().required(),
      nation: Joi.string()
    }),
    reference: 'registrationNumber',
    details: (document) => [
      { key: 'Material', value: document.material },
      { key: 'Nation', value: nationName(document.nation) }
    ],
    lookups: [],
    legacyVsModel: {
      by: 'registrationNumber',
      value: (document) => document.registrationNumber
    }
  },
  'overseas-sites': {
    versioned: true,
    schema: versionedDocument({
      orsId: blankable,
      siteName: blankable,
      country: blankable
    }),
    reference: 'orsId',
    details: (document) => [
      { key: 'Site name', value: document.siteName },
      { key: 'Country', value: document.country }
    ],
    lookups: []
  },
  // Not versioned (AC10): no entity id or status, its own `_id` is the id.
  organisations: {
    versioned: false,
    // Its document is an organisation, so its own `name` is the
    // organisation's name, shown unmasked (mask-personal-data.js).
    organisation: true,
    schema: Joi.object({
      reExOrganisationId: Joi.string().required(),
      organisationNumber: Joi.number().integer()
    }).unknown(true),
    reference: 'organisationNumber',
    details: (document) => [
      {
        key: 'ReEx organisation ID',
        value: document.reExOrganisationId,
        reference: true
      }
    ],
    lookups: [],
    legacyVsModel: {
      by: 'organisationNumber',
      value: (document) => document.organisationNumber
    }
  },
  // RA-823: one conflict the Operator journey migration recorded. Not
  // versioned: one document per conflict, its own `_id` is the id. It holds
  // ids, ORS ids, site numbers, its kind and a date, never personal data
  // (MigrationConflict.cs). Its registration and applications are its
  // Linked records (linked-record-pages.js).
  'migration-conflicts': {
    versioned: false,
    schema: Joi.object({
      kind: Joi.string().required(),
      // Blank when the Legacy application held none (the backend's RA-823
      // contract): not held. The rest are absent when not held.
      reExRegistrationId: blankable.required(),
      registrationId: objectId,
      orsId: blankable,
      siteNumber: blankable,
      winnerApplicationId: objectId,
      applicationIds: Joi.array().items(objectId).required(),
      recordedAt: Joi.object({ $date: Joi.string().isoDate().required() })
        .unknown(true)
        .required()
    }).unknown(true),
    reference: 'kind',
    referenceText: kindText,
    details: (document) => [
      {
        key: 'ReEx registration ID',
        value: document.reExRegistrationId,
        reference: true
      },
      { key: 'ORS ID', value: document.orsId, reference: true },
      { key: 'Site number', value: document.siteNumber, reference: true },
      { key: 'Recorded', value: ukDateTimeText(document.recordedAt.$date) }
    ],
    lookups: []
  }
}

/**
 * A document's own reference, as held: none when it holds none, or a blank;
 * in words when the type stores it as a code (a conflict's kind).
 *
 * @param {RecordPage} page
 * @param {object} document
 * @param {import('pino').Logger} logger
 * @param {string} endpoint the backend path the document came from, as logged
 * @returns {string | null | undefined}
 */
export function referenceOf(page, document, logger, endpoint) {
  const value = held(asText(document[page.reference]))
  return page.referenceText
    ? page.referenceText(value, document._id.$oid, logger, endpoint)
    : value
}

/**
 * The date a record's status last changed: when the oldest version in the
 * unbroken run of versions with its current status was written (AC05).
 *
 * @param {{ version: number, status: string, validFrom: string }[]} versions newest first
 * @returns {string} an ISO-8601 instant
 */
export function statusChangedAt(versions) {
  const [current] = versions
  const run = []
  for (const version of versions) {
    if (version.status !== current.status) {
      break
    }
    run.push(version)
  }
  return run.at(-1).validFrom
}

/**
 * The caption over the document (AC07): "version 5 of 5 (current)", or for
 * an earlier version "version 3 of 5".
 *
 * @param {{ version: number, isCurrent: boolean }} shown
 * @param {number} total
 */
export const versionCaption = ({ version, isCurrent }, total) =>
  `version ${version} of ${total}${isCurrent ? ' (current)' : ''}`
