import { describe, expect, test } from 'vitest'

import { LOOKUPS_AT_ONCE, linkResolver } from './linked-records.js'

// The limit on lookups in flight is an algorithm with a timing edge the
// page tests cannot reach on purpose, so it is tested here, directly.
describe('linkResolver', () => {
  // Lookups that stay in flight until released, counting how many are.
  function heldLookups() {
    const releases = new Map()
    let inFlight = 0
    let mostInFlight = 0
    const lookup = (key) => ({
      key,
      find() {
        inFlight++
        mostInFlight = Math.max(mostInFlight, inFlight)
        // A native promise, so its lookup's slot is given up one microtask
        // after its release.
        return new Promise((resolve) => {
          releases.set(key, () => {
            inFlight--
            resolve({ ok: true, records: [] })
          })
        })
      }
    })
    return {
      lookup,
      release: (key) => releases.get(key)(),
      mostInFlight: () => mostInFlight
    }
  }

  test('never has more than LOOKUPS_AT_ONCE lookups in flight, even when one is asked for as a slot is handed to a waiting one', async () => {
    const held = heldLookups()
    const resolve = linkResolver({})
    const keys = Array.from({ length: LOOKUPS_AT_ONCE + 1 }, (_v, i) => `${i}`)
    const answers = keys.map((key) => resolve(held.lookup(key)))
    await Promise.resolve()

    // The first one finishes, waking the one waiting; in the microtask
    // queued just behind its release, before the woken one runs, a new
    // lookup is asked for.
    let late
    held.release('0')
    queueMicrotask(() => {
      late = resolve(held.lookup('late'))
    })
    await answers[0]
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(held.mostInFlight()).toBe(LOOKUPS_AT_ONCE)
    // Each still gets its turn.
    for (const key of [...keys.slice(1), 'late']) {
      held.release(key)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    await expect(Promise.all([...answers, late])).resolves.toHaveLength(
      keys.length + 1
    )
  })
})
