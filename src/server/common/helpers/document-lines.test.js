import { describe, expect, test } from 'vitest'

import { documentLines, idOf, jsonLines, valuesAt } from './document-lines.js'

// Each line as it reads on the page.
const asText = (lines) =>
  lines.map(
    ({ indent, key, text, enumName, comma }) =>
      `${indent}${key === undefined ? '' : `${JSON.stringify(key)}: `}${text}${enumName ? ` <${enumName}>` : ''}${comma ? ',' : ''}`
  )

describe('Showing a stored document', () => {
  test('shows each field on its own line, indented, with commas between', () => {
    expect(
      asText(
        documentLines({
          a: 'text',
          b: 1,
          c: true,
          d: null,
          e: { f: [1, 'two'] }
        })
      )
    ).toEqual([
      '{',
      '  "a": "text",',
      '  "b": 1,',
      '  "c": true,',
      '  "d": null,',
      '  "e": {',
      '    "f": [',
      '      1,',
      '      "two"',
      '    ]',
      '  }',
      '}'
    ])
  })

  test('shows empty values as they are stored', () => {
    expect(asText(documentLines({ a: '', b: [], c: {} }))).toEqual([
      '{',
      '  "a": "",',
      '  "b": [],',
      '  "c": {}',
      '}'
    ])
  })

  test('writes typed values as the Mongo shell does', () => {
    expect(
      asText(
        documentLines({
          id: { $oid: '6716a3c09e4b2d1f8a5c7e30' },
          at: { $date: '2026-12-03T15:12:00Z' },
          farFuture: { $date: { $numberLong: '253402300800000' } },
          big: { $numberLong: '9007199254740993' },
          money: { $numberDecimal: '10.50' },
          workItem: {
            $binary: { base64: '4EuaMm8dTCKoXl08nA8aJA==', subType: '04' }
          },
          blob: { $binary: { base64: 'AQI=', subType: '00' } },
          other: { $regularExpression: { pattern: 'a', options: '' } }
        })
      )
    ).toEqual([
      '{',
      '  "id": ObjectId("6716a3c09e4b2d1f8a5c7e30"),',
      '  "at": ISODate("2026-12-03T15:12:00Z"),',
      '  "farFuture": ISODate({"$numberLong":"253402300800000"}),',
      '  "big": NumberLong("9007199254740993"),',
      '  "money": NumberDecimal("10.50"),',
      '  "workItem": UUID("e04b9a32-6f1d-4c22-a85e-5d3c9c0f1a24"),',
      '  "blob": BinData(0, "AQI="),',
      '  "other": {',
      '    "$regularExpression": {',
      '      "pattern": "a",',
      '      "options": ""',
      '    }',
      '  }',
      '}'
    ])
  })

  test('names enums stored as numbers beside the number (AC08), in arrays too', () => {
    expect(
      asText(
        documentLines({
          prns: { plannedTonnageBand: 2, sectionStatus: 3 },
          files: [{ scanStatus: 1, documentType: 0 }],
          sectionStatus: [4, 9, 'Queried'],
          plannedTonnageBand: 'UpTo500',
          year: 2027
        })
      )
    ).toEqual([
      '{',
      '  "prns": {',
      '    "plannedTonnageBand": 2 <UpTo10000>,',
      '    "sectionStatus": 3 <Submitted>',
      '  },',
      '  "files": [',
      '    {',
      '      "scanStatus": 1 <Clean>,',
      '      "documentType": 0 <SamplingPlan>',
      '    }',
      '  ],',
      '  "sectionStatus": [',
      '    4 <Queried>,',
      '    9,',
      '    "Queried"',
      '  ],',
      '  "plannedTonnageBand": "UpTo500",',
      '  "year": 2027',
      '}'
    ])
  })
})

describe('Showing JSON as it was sent (a work item, RA-752 AC08)', () => {
  test('shows an extended JSON value as the object it is, and names no enums', () => {
    expect(
      asText(
        jsonLines({
          submittedAt: { $date: '2026-10-01T09:00:00Z' },
          id: { $oid: '6716a3c09e4b2d1f8a5c7e30' },
          sectionStatus: 2
        })
      )
    ).toEqual([
      '{',
      '  "submittedAt": {',
      '    "$date": "2026-10-01T09:00:00Z"',
      '  },',
      '  "id": {',
      '    "$oid": "6716a3c09e4b2d1f8a5c7e30"',
      '  },',
      '  "sectionStatus": 2',
      '}'
    ])
  })
})

describe('Linking the ids in a document (RA-752, RA-755)', () => {
  const marked = (lines) =>
    lines
      .filter((line) => line.href || line.notFound)
      .map(({ text, href, notFound }) => [text, href ?? 'Not found'])

  test('asks where each string and typed value links by its field’s path, an array’s items under []', () => {
    const asked = []
    const link = (path, value) => {
      asked.push([path, value])
      return path === 'payload.operatorApplicationId'
        ? { href: '/accreditation-applications/a-1' }
        : undefined
    }

    jsonLines(
      {
        id: 'w-1',
        payload: { operatorApplicationId: 'a-1', count: 1 },
        notes: [{ id: 'n-1' }, 'text']
      },
      link
    )

    expect(asked).toEqual([
      ['id', 'w-1'],
      ['payload.operatorApplicationId', 'a-1'],
      ['notes[].id', 'n-1'],
      ['notes[]', 'text']
    ])
  })

  test('links an id, or marks one no record has "Not found", strings and typed values alike', () => {
    const marks = {
      'registrationId 6650f1c2a1b2c3d4e5f60802': { href: '/registration' },
      'sites[].siteId 6650f1c2a1b2c3d4e5f60b02': { notFound: true },
      'workItemId e04b9a32-6f1d-4c22-a85e-5d3c9c0f1a24': { href: '/work-item' }
    }
    const link = (path, value) => marks[`${path} ${idOf(value)}`]

    expect(
      marked(
        documentLines(
          {
            registrationId: { $oid: '6650f1c2a1b2c3d4e5f60802' },
            sites: [{ siteId: { $oid: '6650f1c2a1b2c3d4e5f60b02' } }],
            workItemId: {
              $binary: { base64: '4EuaMm8dTCKoXl08nA8aJA==', subType: '04' }
            },
            count: 2
          },
          link
        )
      )
    ).toEqual([
      ['ObjectId("6650f1c2a1b2c3d4e5f60802")', '/registration'],
      ['ObjectId("6650f1c2a1b2c3d4e5f60b02")', 'Not found'],
      ['UUID("e04b9a32-6f1d-4c22-a85e-5d3c9c0f1a24")', '/work-item']
    ])
    expect(marked(documentLines({ registrationId: 'x' }))).toEqual([])
  })
})

describe('Reading the ids in a document (RA-755)', () => {
  test('reads an id as text from a string, an ObjectId and a GUID stored as a standard UUID, and from nothing else', () => {
    expect(idOf('6716a3c09e4b2d1f8a5c7e30')).toBe('6716a3c09e4b2d1f8a5c7e30')
    expect(idOf({ $oid: '6716a3c09e4b2d1f8a5c7e30' })).toBe(
      '6716a3c09e4b2d1f8a5c7e30'
    )
    expect(
      idOf({ $binary: { base64: '4EuaMm8dTCKoXl08nA8aJA==', subType: '04' } })
    ).toBe('e04b9a32-6f1d-4c22-a85e-5d3c9c0f1a24')
    expect(
      idOf({ $binary: { base64: '4EuaMm8dTCKoXl08nA8aJA==', subType: '03' } })
    ).toBeUndefined()
    expect(idOf(null)).toBeUndefined()
    expect(idOf(12)).toBeUndefined()
  })

  test('reads every value at a path, through arrays, and none where the path is not held', () => {
    const document = {
      registrationId: 'r-1',
      sites: [{ siteId: 's-1' }, { siteId: 's-2' }, {}],
      single: { siteId: 's-3' },
      empty: null
    }

    expect(valuesAt(document, 'registrationId')).toEqual(['r-1'])
    expect(valuesAt(document, 'sites[].siteId')).toEqual(['s-1', 's-2'])
    expect(valuesAt(document, 'single[].siteId')).toEqual(['s-3'])
    expect(valuesAt(document, 'missing')).toEqual([])
    expect(valuesAt(document, 'empty')).toEqual([null])
    expect(valuesAt(document, 'empty.siteId')).toEqual([])
  })
})
