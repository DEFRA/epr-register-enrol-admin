/**
 * Masks personal data in a stored document or a case management work item
 * before a page shows it (AGENTS.md, "Mask personal data by default").
 * Masking rules belong here, so they are tested in one place.
 *
 * What is personal: every field the operator backend's contract marks
 * `x-personal-data` (docs/openapi/admin-api.yaml in
 * epr-register-enrol-backend; line numbers below are at its RA-754 head,
 * ed09cf8), on every page (RA-754 AC11, Tom's decision), and the names and
 * email addresses RA-750 and RA-752 AC10 already masked. One display
 * exception is made outside this helper, by name: the Operator journey Record
 * page's Versions tab shows each version's `changedBy` as stored (RA-754
 * AC08, PO decision; routes/operator-journey/index.js). It is masked here as
 * everywhere else.
 *
 * Company data on Companies House, a public record, is not personal
 * information, so it is not masked, on purpose, though the contract flags it
 * (Tom's decision, reversing RA-753's for organisation names): the
 * organisation's name (`organisationName` in any document, and an
 * organisation's own `name`, see ORGANISATION_NAME below) and its registered
 * office address and postcode (COMPANIES_HOUSE_ADDRESS_FIELDS below). A
 * section masked whole (an Operator journey application's `details`) stays
 * masked, company data included. People's names stay masked, even those
 * Companies House publishes (a partner's name under an organisation's
 * `partnership`, a director's), and so does an organisation's `tradingName`.
 *
 * A personal field's value is masked whole: a string, or every string under
 * an object or array, keeping the keys and shape so support staff can see
 * what is held. An email address is masked wherever it is.
 *
 * Numbers and booleans under a personal field are left as stored: the
 * contract types every personal value as text (StoredContactPerson and
 * StoredPostalAddress hold only strings), and the numbers under a flagged
 * section are section statuses and enum codes, such as Legacy
 * `prns.plannedTonnageBand`, which identify no one.
 */

// An address, or a part of one: personal wherever it is, and masked keeping
// its commas, so a masked address still shows its parts. Masked values can
// collide ("Dock 12" and "Dock 15" are both "D*** 1*"), so nothing compares
// them: the Regulator view drops a repeated address part before masking
// (work-items/regulator-view/repeated-address-parts.js).
const ADDRESS_FIELDS = [
  // StoredPostalAddress (:1439) and the fields that hold one (:1533
  // registration, :1547 overseas site, :1565 organisation: ReEx's general
  // company address, not its registered office).
  'address',
  'noticeAddress',
  'formattedAddress', // :1548
  // Legacy accreditation application (:1657).
  'siteAddress',
  // A case management work item's site, as management-be sends it: a
  // re-accreditation's postcode beside its flat siteAddress, and an overseas
  // or interim site's structured parts. The country is not personal: it
  // identifies no one.
  'siteAddressPostcode',
  'addressLine1',
  'addressLine2',
  'townOrCity',
  'stateOrRegion',
  'postcode'
]
const ADDRESS_FIELD_SET = new Set(
  ADDRESS_FIELDS.map((field) => field.toLowerCase())
)

// Personal wherever it is: its name means the same in every document.
const PERSONAL_FIELD_NAMES = [
  // A person's name (RA-750, RA-752 AC10: work items name their caseworkers
  // and operators).
  'fullName',
  'contactName',
  'assignedToName',
  'createdByName',
  'assigneeName',
  'previousAssigneeName',
  'responderFullName',
  'respondedBy',
  'uploadedBy',
  'recyclingOperationsUpdatedBy',
  'spotCheckConfirmedBy',
  // RA-861: the regulator who recorded an offline payment.
  'recordedByName',
  // A name of anything: a partner's (under `partnership`), a user's, or one
  // not yet known. Masked wherever it is, so a new one is hidden until it is
  // cleared, but for an organisation's own name (ORGANISATION_NAME below).
  // A registration journey section's title is a `name` too, but those
  // sections are only stored under an application's `details`
  // (NewRegistrationDetails.Sections), which is personal whole.
  'name',
  'tradingName', // :1562
  'changedBy', // :1321, a version's lastChange (the Versions tab exception above)
  'submittedBy', // :1497 (Operator journey application), :1709 (Legacy)
  'signatories', // :1466
  'samplingPlanFiles', // :1475
  // StoredContactPerson (:1431) and the fields that hold one (:1534-1535
  // registration, :1550 overseas site, :1566-1568 organisation).
  'contactDetails',
  'managementContactDetails',
  'submitterContactDetails', // also :1717 (Legacy)
  'contact'
]
const PERSONAL_FIELDS = new Set(
  [...PERSONAL_FIELD_NAMES, ...ADDRESS_FIELDS].map((field) =>
    field.toLowerCase()
  )
)

// Personal at the top of a stored document: the contract flags them there,
// and their names can mean other things deeper in a document or work item (a
// work item audit entry's `details`). Masked wherever the document is, so a
// work item's payload sections are not (management-be's payload is not this
// contract); its names, emails, contacts and addresses are, by the fields
// above.
const PERSONAL_TOP_LEVEL_FIELD_NAMES = [
  'lastChange', // :1428, every version document
  'query', // :1504 (Operator journey application), :1760 (Legacy)
  'details', // :1509, an Operator journey application's sections
  'site', // :1530, a registration's site
  'users', // :1571, an organisation's users
  'partnership', // :1576, an organisation's partners
  // Legacy accreditation application sections.
  'prns', // :1733
  'samplingPlan', // :1743
  'overseasSites', // :1748
  'besEvidence' // :1755
]
const PERSONAL_TOP_LEVEL_FIELDS = new Set(
  PERSONAL_TOP_LEVEL_FIELD_NAMES.map((field) => field.toLowerCase())
)

// An organisation's own name: the top-level `name` of an Operator journey
// organisation document (admin-api.yaml OperatorJourneyOrganisationDocument;
// the route says which documents are one, as nothing in a document does).
// Shown unmasked, as organisation names are not personal information (the
// header above).
const ORGANISATION_NAME = 'name'

// An organisation's registered office address and postcode: on Companies
// House, so shown unmasked (the header above), every part of it, wherever a
// document holds it but inside a section that is masked whole. The Operator
// journey organisation document's (:1563, :1564), a Legacy application's
// (:1661, :1665) and a work item payload's. Each is held where the backend
// maps the registered office, which is ReEx's general company address when
// there is no UK one (`isUkRegisteredAddress` false): shown unmasked as well.
const COMPANIES_HOUSE_ADDRESS_FIELD_NAMES = [
  'registeredAddress',
  'formattedRegisteredAddress',
  'companyRegisteredAddress',
  'companyRegisterAddressPostcode'
]
const COMPANIES_HOUSE_ADDRESS_FIELDS = new Set(
  COMPANIES_HOUSE_ADDRESS_FIELD_NAMES.map((field) => field.toLowerCase())
)

/**
 * The lists that decide what is masked, as written (not lowercased), so a
 * test can pin them: epr-register-enrol-backend keeps a copy of them in
 * `AdminApi/ModelComparison/PersonalData.cs`, which decides what its
 * model-comparison endpoint withholds, and the two must change together.
 * `PERSONAL_FIELDS` is the list without `ADDRESS_FIELDS`, which it also
 * includes.
 */
export const MASKING_LISTS = Object.freeze({
  ADDRESS_FIELDS: Object.freeze([...ADDRESS_FIELDS]),
  PERSONAL_FIELDS: Object.freeze([...PERSONAL_FIELD_NAMES]),
  PERSONAL_TOP_LEVEL_FIELDS: Object.freeze([...PERSONAL_TOP_LEVEL_FIELD_NAMES]),
  COMPANIES_HOUSE_ADDRESS_FIELDS: Object.freeze([
    ...COMPANIES_HOUSE_ADDRESS_FIELD_NAMES
  ])
})

const isEmailField = (key) => key.toLowerCase().endsWith('email')
// An email address under any field: user IDs and notification recipients
// can be one.
const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+$/
const isEmailAddress = (value) => EMAIL_ADDRESS.test(value)

/**
 * Whether a field is personal.
 *
 * @param {string} key the field
 * @param {{ depth: number, organisation: boolean }} holder the object holding
 *   it: how deep it is (the document itself is 0), and whether it is an
 *   organisation document
 */
function isPersonalField(key, holder) {
  const field = key.toLowerCase()
  if (holder.organisation && field === ORGANISATION_NAME) {
    return false
  }
  return (
    PERSONAL_FIELDS.has(field) ||
    (holder.depth === 0 && PERSONAL_TOP_LEVEL_FIELDS.has(field))
  )
}

// Each word, as `words` finds them, keeps only its first character.
const maskWords = (value, words) =>
  value.replaceAll(words, (word) => word[0] + '*'.repeat(word.length - 1))

/**
 * A person's name, masked: each word keeps only its first character, so
 * "Mary Clarke" is "M*** C*****". Also for a
 * name that is not under a field of a stored document, such as the
 * caseworker a work item is assigned to.
 *
 * @param {string} name
 * @returns {string}
 */
export const maskName = (name) => maskWords(name, /\S+/g)

// An address, masked like a name but keeping its commas: "1 Main St,
// Rotterdam" is "1 M*** S*, R********".
const maskAddress = (address) => maskWords(address, /[^\s,]+/g)

// The first character of the address and of the domain's first label, then
// the rest of the domain: "mary@mail.example.org" -> "m***@m***.example.org".
function maskEmail(email) {
  const at = email.lastIndexOf('@')
  if (at < 1) {
    return maskName(email)
  }
  const [label, ...rest] = email.slice(at + 1).split('.')
  const domain = label ? label[0] + '*'.repeat(label.length - 1) : ''
  return [`${email[0]}***@${domain}`, ...rest].join('.')
}

function maskString(value, at) {
  if (isEmailField(at.key) || isEmailAddress(value)) {
    return maskEmail(value)
  }
  if (!at.personal) {
    return value
  }
  return at.address ? maskAddress(value) : maskName(value)
}

// Where a field of the object at `holder` is. Under a registered office
// address nothing is personal, though its parts' names (`postcode`) are
// personal elsewhere; an email address is still masked, as it is anywhere.
function fieldAt(key, holder) {
  const companiesHouse =
    holder.companiesHouse ||
    COMPANIES_HOUSE_ADDRESS_FIELDS.has(key.toLowerCase())
  return {
    key,
    depth: holder.depth + 1,
    personal:
      holder.personal || (!companiesHouse && isPersonalField(key, holder)),
    address: holder.address || ADDRESS_FIELD_SET.has(key.toLowerCase()),
    companiesHouse,
    // Only the document itself can be an organisation.
    organisation: false
  }
}

function mask(value, at) {
  if (typeof value === 'string') {
    return maskString(value, at)
  }
  if (Array.isArray(value)) {
    // An array's items are under its field, one level deeper.
    return value.map((item) => mask(item, { ...at, depth: at.depth + 1 }))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, mask(v, fieldAt(key, at))])
    )
  }
  return value
}

/**
 * The document with its personal data masked. Everything else, including
 * empty values, is left as stored.
 *
 * @param {unknown} document a stored document, a work item, or a list of either
 * @param {object} [options]
 * @param {boolean} [options.organisation] the document is an Operator journey
 *   organisation document, so its own `name` is the organisation's name
 * @returns {unknown}
 */
export const maskPersonalData = (document, { organisation = false } = {}) =>
  mask(document, {
    key: '',
    depth: 0,
    personal: false,
    address: false,
    companiesHouse: false,
    organisation
  })
