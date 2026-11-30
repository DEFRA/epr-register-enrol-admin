import Joi from 'joi'

import { nationName } from '#/server/common/helpers/legacy-application.js'
import { held } from '#/server/common/helpers/record-types.js'
import { ukDateTime } from '#/server/common/helpers/uk-date-time.js'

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

const text = (value) => (value === undefined ? undefined : String(value))

/**
 * @typedef {object} Detail one core detail
 * @property {string} key
 * @property {string} [value] what it copies, when it holds one
 * @property {{ text: string, classes: string }} [tag] the status, for the Status detail
 * @property {string} [since] the date the status changed
 * @property {boolean} [unavailable] its value couldn't be looked up
 * @property {boolean} [reference] shown in the monospace face
 */

/**
 * @typedef {object} RecordPage
 * @property {import('joi').Schema} schema what a stored document of the type must hold besides its `_id`
 * @property {(document: object) => string | undefined} title the document's own reference, for the page's heading; none when it holds none
 * @property {(document: object) => Detail[]} details the type's own details, from the current version's document
 * @property {{ key: string, type: string, field: string, id: (document: object) => string | undefined }[]} [lookups]
 *   details only another record holds: its name, the record type to ask, the field of its search row that holds it, and the id of the record in the document
 */

/** @type {Record<string, RecordPage>} */
export const RECORD_PAGES = {
  accreditations: {
    schema: versionedDocument({
      registrationId: objectId.required(),
      applicationId: objectId,
      accreditationNumber: blankable
    }),
    title: (document) => held(document.accreditationNumber),
    details: (document) => [
      {
        key: 'Accreditation number',
        value: document.accreditationNumber,
        reference: true
      }
    ],
    // AC05: the accreditation holds only the ids of its registration and
    // application; their numbers are theirs.
    lookups: [
      {
        key: 'Registration number',
        type: 'registrations',
        field: 'registrationNumber',
        id: (document) => document.registrationId.$oid
      },
      {
        key: 'Application reference',
        type: 'accreditation-applications',
        field: 'applicationReference',
        id: (document) => document.applicationId?.$oid
      }
    ]
  },
  'accreditation-applications': {
    schema: versionedDocument({
      registrationId: objectId,
      applicationReference: blankable
    }),
    title: (document) => held(document.applicationReference),
    details: (document) => [
      {
        key: 'Application reference',
        value: document.applicationReference,
        reference: true
      }
    ],
    lookups: [
      {
        key: 'Registration number',
        type: 'registrations',
        field: 'registrationNumber',
        id: (document) => document.registrationId?.$oid
      }
    ]
  },
  registrations: {
    schema: versionedDocument({
      registrationNumber: blankable,
      material: Joi.string().required(),
      nation: Joi.string()
    }),
    title: (document) => held(document.registrationNumber),
    details: (document) => [
      {
        key: 'Registration number',
        value: document.registrationNumber,
        reference: true
      },
      { key: 'Material', value: document.material },
      { key: 'Nation', value: nationName(document.nation) }
    ]
  },
  'overseas-sites': {
    schema: versionedDocument({
      orsId: blankable,
      siteName: blankable,
      country: blankable
    }),
    title: (document) => held(document.orsId),
    details: (document) => [
      { key: 'ORS ID', value: document.orsId, reference: true },
      { key: 'Site name', value: document.siteName },
      { key: 'Country', value: document.country }
    ]
  },
  // Not versioned (AC10): no entity id or status, its own `_id` is the id.
  organisations: {
    schema: Joi.object({
      reExOrganisationId: Joi.string().required(),
      organisationNumber: Joi.number().integer()
    }).unknown(true),
    title: (document) => text(document.organisationNumber),
    details: (document) => [
      {
        key: 'Organisation number',
        value: text(document.organisationNumber),
        reference: true
      },
      {
        key: 'ReEx organisation ID',
        value: document.reExOrganisationId,
        reference: true
      }
    ]
  }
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
 * A date and time for the page, in UK time, as "3 Nov 2026, 14:05".
 *
 * @param {string} instant an ISO-8601 instant
 */
export function ukDateTimeText(instant) {
  const { date, time } = ukDateTime(instant)
  return `${date}, ${time}`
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
