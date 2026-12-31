import { describe, expect, test } from 'vitest'

import { MASKING_LISTS } from './mask-personal-data.js'

// RA-931: THESE LISTS HAVE A COPY IN THE BACKEND. epr-register-enrol-backend
// decides which values its model-comparison endpoint withholds from a list
// of its own, in `EprRegisterEnrolBackend/AdminApi/ModelComparison/PersonalData.cs`
// (tested by its `PersonalDataTests`). If this test fails because a list in
// mask-personal-data.js changed, change that file and its tests to match in
// the same piece of work, then update the expected values here. Otherwise the
// Admin UI masks a field the backend sends in full, or the backend withholds
// one the Admin UI would show.
const COPY = `The masking lists in mask-personal-data.js changed. The backend keeps a copy: epr-register-enrol-backend EprRegisterEnrolBackend/AdminApi/ModelComparison/PersonalData.cs (and its PersonalDataTests) has to change too, then update this test.`

describe('The masking lists the backend copies (RA-931)', () => {
  test('ADDRESS_FIELDS are as the backend has them', () => {
    expect(MASKING_LISTS.ADDRESS_FIELDS, COPY).toEqual([
      'address',
      'noticeAddress',
      'formattedAddress',
      'siteAddress',
      'siteAddressPostcode',
      'addressLine1',
      'addressLine2',
      'townOrCity',
      'stateOrRegion',
      'postcode'
    ])
  })

  test('PERSONAL_FIELDS are as the backend has them', () => {
    expect(MASKING_LISTS.PERSONAL_FIELDS, COPY).toEqual([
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
      'recordedByName',
      'name',
      'tradingName',
      'changedBy',
      'submittedBy',
      'signatories',
      'samplingPlanFiles',
      'contactDetails',
      'managementContactDetails',
      'submitterContactDetails',
      'contact'
    ])
  })

  test('PERSONAL_TOP_LEVEL_FIELDS are as the backend has them', () => {
    expect(MASKING_LISTS.PERSONAL_TOP_LEVEL_FIELDS, COPY).toEqual([
      'lastChange',
      'query',
      'details',
      'site',
      'users',
      'partnership',
      'prns',
      'samplingPlan',
      'overseasSites',
      'besEvidence'
    ])
  })

  test('COMPANIES_HOUSE_ADDRESS_FIELDS are as the backend has them', () => {
    expect(MASKING_LISTS.COMPANIES_HOUSE_ADDRESS_FIELDS, COPY).toEqual([
      'registeredAddress',
      'formattedRegisteredAddress',
      'companyRegisteredAddress',
      'companyRegisterAddressPostcode'
    ])
  })

  test('are fixed, so nothing changes them at run time', () => {
    expect(Object.isFrozen(MASKING_LISTS)).toBe(true)
    expect(
      Object.values(MASKING_LISTS).every((list) => Object.isFrozen(list))
    ).toBe(true)
    expect(Object.keys(MASKING_LISTS)).toEqual([
      'ADDRESS_FIELDS',
      'PERSONAL_FIELDS',
      'PERSONAL_TOP_LEVEL_FIELDS',
      'COMPANIES_HOUSE_ADDRESS_FIELDS'
    ])
  })
})
