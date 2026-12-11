import { describe, expect, test } from 'vitest'

import { maskPersonalData } from './mask-personal-data.js'

describe('Masking personal data', () => {
  test("masks people's names, keeping the first letter of each word", () => {
    expect(
      maskPersonalData({
        fullName: 'Mary Clarke',
        contactName: 'Ann  Lee'
      })
    ).toEqual({
      fullName: 'M*** C*****',
      contactName: 'A**  L**'
    })
  })

  test('masks email addresses, keeping the first letters and the end of the domain', () => {
    expect(
      maskPersonalData({
        email: 'mary.clarke@mail.example.org',
        contactEmail: 'a@example.com',
        ContactEMAIL: 'sam@example'
      })
    ).toEqual({
      email: 'm***@m***.example.org',
      contactEmail: 'a***@e******.com',
      ContactEMAIL: 's***@e******'
    })
  })

  test('masks a value in an email field that is not an address like a name', () => {
    expect(
      maskPersonalData({
        email: 'not an address',
        contactEmail: '@example.com',
        otherEmail: 'a@'
      })
    ).toEqual({
      email: 'n** a* a******',
      contactEmail: '@***********',
      otherEmail: 'a***@'
    })
  })

  test('masks names and emails wherever they are, in objects and arrays', () => {
    expect(
      maskPersonalData({
        prns: {
          authorisers: [{ fullName: 'Pat Lee', email: 'pat@example.org' }]
        },
        contacts: { email: ['a@example.org', 'b@example.net'] }
      })
    ).toEqual({
      prns: {
        authorisers: [{ fullName: 'P** L**', email: 'p***@e******.org' }]
      },
      contacts: { email: ['a***@e******.org', 'b***@e******.net'] }
    })
  })

  test('masks the people a case management work item names (RA-752 AC10)', () => {
    expect(
      maskPersonalData({
        submittedBy: 'Sam Operator',
        assignedToName: 'Morgan Caseworker',
        notes: [{ createdByName: 'Lee Lead' }],
        auditLog: [
          {
            details: {
              assigneeName: 'Ann Lee',
              previousAssigneeName: 'Bo Ray',
              responderFullName: 'Di Fox',
              respondedBy: 'Ed Goh',
              recyclingOperationsUpdatedBy: 'Flo Hay',
              spotCheckConfirmedBy: 'Gus Ivy'
            }
          }
        ],
        payload: { samplingPlan: { files: [{ uploadedBy: 'Hal Jay' }] } }
      })
    ).toEqual({
      submittedBy: 'S** O*******',
      assignedToName: 'M***** C*********',
      notes: [{ createdByName: 'L** L***' }],
      auditLog: [
        {
          details: {
            assigneeName: 'A** L**',
            previousAssigneeName: 'B* R**',
            responderFullName: 'D* F**',
            respondedBy: 'E* G**',
            recyclingOperationsUpdatedBy: 'F** H**',
            spotCheckConfirmedBy: 'G** I**'
          }
        }
      ],
      payload: { samplingPlan: { files: [{ uploadedBy: 'H** J**' }] } }
    })
  })

  test('masks an email address under any field, as user IDs and recipients can be one', () => {
    expect(
      maskPersonalData({
        createdBy: 'lead@example.com',
        submittedBy: 'operator@example.com',
        details: { recipient: 'sam@example.org' },
        assignedToId: '6b1d4a8e-0000-4000-8000-000000000001'
      })
    ).toEqual({
      createdBy: 'l***@e******.com',
      submittedBy: 'o***@e******.com',
      details: { recipient: 's***@e******.org' },
      assignedToId: '6b1d4a8e-0000-4000-8000-000000000001'
    })
  })

  test('shows an organisation name in full, wherever it is: it is on Companies House, so not personal information', () => {
    expect(
      maskPersonalData({
        organisationName: 'Mary Clarke Recycling',
        payload: { organisationName: 'Clarke Waste Ltd' }
      })
    ).toEqual({
      organisationName: 'Mary Clarke Recycling',
      payload: { organisationName: 'Clarke Waste Ltd' }
    })
  })

  test('leaves everything else as stored: site names, a phone or address outside a personal field, empty values', () => {
    const document = {
      // A regulator's name (management-be NotifyConfig.GetRegulatorName), not a person's.
      regulatorName: 'Environment Agency',
      siteName: 'Furnace Site',
      phone: '07700 900123',
      fileName: 'plan.pdf',
      withdrawalReason: '',
      fullName: '',
      email: null,
      permitNumbers: [],
      year: 2027,
      isExporter: false
    }

    expect(maskPersonalData(document)).toEqual(document)
  })

  // admin-api.yaml marks these x-personal-data (RA-754 AC11): every string
  // under each is masked, keeping its keys and shape.
  test.each([
    [
      'a contact person (StoredContactPerson)',
      {
        contactDetails: {
          fullName: 'Jo Bloggs',
          email: 'jo@example.com',
          phone: '07700 900123',
          jobTitle: 'Director'
        }
      },
      {
        contactDetails: {
          fullName: 'J* B*****',
          email: 'j***@e******.com',
          phone: '0**** 9*****',
          jobTitle: 'D*******'
        }
      }
    ],
    [
      'an address and its postcode (StoredPostalAddress)',
      { address: { line1: '12 Mill Lane', postcode: 'HX7 8AA', region: null } },
      { address: { line1: '1* M*** L***', postcode: 'H** 8**', region: null } }
    ],
    [
      'a Legacy site address',
      { siteAddress: 'Unit 4, Glasgow' },
      { siteAddress: 'U*** 4, G******' }
    ],
    [
      'a case management site’s address parts and postcode, leaving its country as stored',
      {
        payload: {
          siteAddressPostcode: 'HX1 1AA',
          overseasSites: {
            sites: [
              {
                addressLine1: '1 Main St',
                addressLine2: 'Unit 2',
                townOrCity: 'Rotterdam',
                stateOrRegion: 'South Holland',
                postcode: '3011 AA',
                country: 'Netherlands'
              }
            ]
          }
        }
      },
      {
        payload: {
          siteAddressPostcode: 'H** 1**',
          overseasSites: {
            sites: [
              {
                addressLine1: '1 M*** S*',
                addressLine2: 'U*** 2',
                townOrCity: 'R********',
                stateOrRegion: 'S**** H******',
                postcode: '3*** A*',
                country: 'Netherlands'
              }
            ]
          }
        }
      }
    ],
    [
      'signatories',
      { signatories: [{ fullName: 'Pat Lee', phone: '01632 960000' }] },
      { signatories: [{ fullName: 'P** L**', phone: '0**** 9*****' }] }
    ],
    [
      'an organisation’s users, roles and ids included',
      { users: [{ contactId: 'c-1', roles: ['Approver'] }] },
      { users: [{ contactId: 'c**', roles: ['A*******'] }] }
    ],
    [
      'an application’s submittedBy, query and details',
      {
        submittedBy: { fullName: 'Ann Lee', jobTitle: 'Director' },
        query: { note: 'Call Ann on 01632 960000' },
        details: { sections: [{ name: 'Site details', status: 'Completed' }] }
      },
      {
        submittedBy: { fullName: 'A** L**', jobTitle: 'D*******' },
        query: { note: 'C*** A** o* 0**** 9*****' },
        details: { sections: [{ name: 'S*** d******', status: 'C********' }] }
      }
    ],
    [
      'a version’s lastChange, its reason included',
      { lastChange: { reason: 'ReExRefresh', changedBy: null } },
      { lastChange: { reason: 'R**********', changedBy: null } }
    ]
  ])('masks %s', (_case, document, masked) => {
    expect(maskPersonalData(document)).toEqual(masked)
  })

  test("keeps an address's commas, so its masked parts equal the parts masked on their own, but not a name's", () => {
    expect(
      maskPersonalData({
        site: {
          siteAddress: '1 Main St, Rotterdam',
          address: { line1: 'Unit 2,  Dock Road' },
          townOrCity: 'Rotterdam'
        },
        fullName: 'Clarke, Mary'
      })
    ).toEqual({
      site: {
        siteAddress: '1 M*** S*, R********',
        address: { line1: 'U*** 2,  D*** R***' },
        townOrCity: 'R********'
      },
      fullName: 'C****** M***'
    })
  })

  test("shows an organisation's registered office address and postcode in full, every part, as they are on Companies House", () => {
    const registered = {
      companyRegisteredAddress: '1 Registered Office Road, Halifax, HX1 1AA',
      companyRegisterAddressPostcode: 'HX1 1AA',
      registeredAddress: {
        line1: '1 Registered Office Road',
        townOrCity: 'Halifax',
        postcode: 'HX1 1AA',
        country: 'United Kingdom'
      },
      formattedRegisteredAddress: '1 Registered Office Road, Halifax HX1 1AA',
      payload: { companyRegisteredAddress: '1 Example Street, London' }
    }
    expect(maskPersonalData(registered)).toEqual(registered)
  })

  test('still masks an email address held in a registered office address, as everywhere', () => {
    expect(
      maskPersonalData({
        registeredAddress: {
          line1: '1 Quay Side',
          line2: 'jo@quayside.example.com',
          contactEmail: 'Jo Bloggs'
        },
        companyRegisteredAddress: 'jo@quayside.example.com'
      })
    ).toEqual({
      registeredAddress: {
        line1: '1 Quay Side',
        line2: 'j***@q*******.example.com',
        contactEmail: 'J* B*****'
      },
      companyRegisteredAddress: 'j***@q*******.example.com'
    })
  })

  test("still masks a site's address, an organisation's own address, a notice address, contacts and partners beside a registered office address", () => {
    expect(
      maskPersonalData(
        {
          registeredAddress: { line1: '1 Quay Side', postcode: 'BS1 4AA' },
          address: { line1: '12 Mill Lane', postcode: 'HX7 8AA' },
          noticeAddress: { line1: '3 Notice Row' },
          siteAddress: 'Unit 4, Glasgow',
          siteAddressPostcode: 'G1 1AA',
          contactDetails: { fullName: 'Jo Bloggs', phone: '01632 960000' },
          partnership: { partners: [{ name: 'Pat Lee' }] }
        },
        { organisation: true }
      )
    ).toEqual({
      registeredAddress: { line1: '1 Quay Side', postcode: 'BS1 4AA' },
      address: { line1: '1* M*** L***', postcode: 'H** 8**' },
      noticeAddress: { line1: '3 N***** R**' },
      siteAddress: 'U*** 4, G******',
      siteAddressPostcode: 'G* 1**',
      contactDetails: { fullName: 'J* B*****', phone: '0**** 9*****' },
      partnership: { partners: [{ name: 'P** L**' }] }
    })
  })

  test('masks a registered office address inside a section that is masked whole', () => {
    expect(
      maskPersonalData({
        details: { company: { registeredAddress: { line1: '1 Quay Side' } } }
      })
    ).toEqual({
      details: { company: { registeredAddress: { line1: '1 Q*** S***' } } }
    })
  })

  test('leaves numbers and booleans under a personal field as stored: they are section statuses and enum codes', () => {
    expect(
      maskPersonalData({
        prns: { plannedTonnageBand: 2, sectionStatus: 3, isComplete: true }
      })
    ).toEqual({
      prns: { plannedTonnageBand: 2, sectionStatus: 3, isComplete: true }
    })
  })

  test('masks a field flagged at the top of a document there only, as its name means other things deeper in', () => {
    expect(
      maskPersonalData({
        audit: [{ details: { from: 'Received', to: 'Assessment' } }],
        payload: { prns: { plannedTonnageBand: 'UpTo5000' } }
      })
    ).toEqual({
      audit: [{ details: { from: 'Received', to: 'Assessment' } }],
      payload: { prns: { plannedTonnageBand: 'UpTo5000' } }
    })
  })

  test('masks only who changed each version in the versions list, whose lastChange the contract flags by field', () => {
    expect(
      maskPersonalData([
        { lastChange: { reason: 'Suspended', changedBy: 'Morgan Caseworker' } }
      ])
    ).toEqual([
      { lastChange: { reason: 'Suspended', changedBy: 'M***** C*********' } }
    ])
  })

  test("shows an Operator journey organisation document's own name in full, but masks its trading name, users, partners and any other name", () => {
    expect(
      maskPersonalData(
        {
          name: 'Mary Clarke Recycling',
          tradingName: 'Clarke Waste',
          users: [{ name: 'Ann Lee', fullName: 'Ann Lee' }],
          partnership: {
            type: 'ltd',
            partners: [{ name: 'Pat Lee', type: 'individual' }]
          },
          other: { sections: { owner: { name: 'Pat Lee' } } }
        },
        { organisation: true }
      )
    ).toEqual({
      name: 'Mary Clarke Recycling',
      tradingName: 'C***** W****',
      users: [{ name: 'A** L**', fullName: 'A** L**' }],
      partnership: {
        type: 'l**',
        partners: [{ name: 'P** L**', type: 'i*********' }]
      },
      other: { sections: { owner: { name: 'P** L**' } } }
    })
  })

  test("masks a name at the top of any other document, as only the route knows a document is an organisation's", () => {
    expect(
      maskPersonalData({ name: 'Mary Clarke', tradingName: 'Clarke Waste' })
    ).toEqual({ name: 'M*** C*****', tradingName: 'C***** W****' })
  })
})
