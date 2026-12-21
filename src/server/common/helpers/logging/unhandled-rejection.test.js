import { describe, expect, test } from 'vitest'

import { unhandledRejectionFields } from './unhandled-rejection.js'

describe('What is logged for an unhandled rejection', () => {
  test('a failed fetch gives its type, the code from its cause and its stack frames, never its message', () => {
    const error = new TypeError(
      'fetch failed: https://backend.example/admin/search?q=Jane%20Smith',
      { cause: { code: 'ECONNREFUSED' } }
    )

    const fields = unhandledRejectionFields(error)

    expect(fields.error.type).toBe('TypeError')
    expect(fields.error.code).toBe('ECONNREFUSED')
    expect(fields.error.stack_trace).toMatch(/^\s+at /)
    expect(JSON.stringify(fields)).not.toContain('Jane')
    expect(JSON.stringify(fields)).not.toContain('backend.example')
  })

  test("an error's own code is preferred to its cause's", () => {
    const error = Object.assign(new Error('nope'), { code: 'ERR_OWN' })
    error.cause = { code: 'ERR_CAUSE' }

    expect(unhandledRejectionFields(error).error.code).toBe('ERR_OWN')
  })

  test('an error with no code and no stack gives its type alone', () => {
    const error = new RangeError('Jane Smith')
    error.stack = undefined

    expect(unhandledRejectionFields(error)).toEqual({
      error: { type: 'RangeError' }
    })
  })

  test('a rejection with something other than an error gives only what kind of value it was', () => {
    expect(unhandledRejectionFields('Jane Smith')).toEqual({
      error: { type: 'string' }
    })
    expect(unhandledRejectionFields(undefined)).toEqual({
      error: { type: 'undefined' }
    })
  })
})
