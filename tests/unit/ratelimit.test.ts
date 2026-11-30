import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rateLimit } from '../../src/lib/ratelimit'

/**
 * rateLimit() reads Date.now() — freeze the clock so windows are
 * deterministic (no real sleeps in the suite).
 */
const NOW = 1_700_000_000_000
let realNow: typeof Date.now
beforeEach(() => {
  realNow = Date.now
  Date.now = () => NOW
})
afterEach(() => {
  Date.now = realNow
})

describe('ratelimit · fixed window counters (security P-19)', () => {
  test('allows up to max, then blocks within the same window', () => {
    const key = 'test-window-1'
    expect(rateLimit(key, 3, 60)).toBe(true)
    expect(rateLimit(key, 3, 60)).toBe(true)
    expect(rateLimit(key, 3, 60)).toBe(true)
    expect(rateLimit(key, 3, 60)).toBe(false) // 4th in window
    expect(rateLimit(key, 3, 60)).toBe(false)
  })

  test('a fresh window resets the counter (no permanent ban)', () => {
    const key = 'test-window-2'
    expect(rateLimit(key, 1, 60)).toBe(true)
    expect(rateLimit(key, 1, 60)).toBe(false)
    Date.now = () => NOW + 61_000 // jump past the 60s window
    expect(rateLimit(key, 1, 60)).toBe(true)
  })

  test('keys are isolated — one flooded caller never blocks another', () => {
    for (let i = 0; i < 5; i++) expect(rateLimit('flood', 5, 60)).toBe(i < 5)
    expect(rateLimit('innocent', 5, 60)).toBe(true)
  })
})
