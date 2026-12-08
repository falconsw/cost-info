import { describe, expect, test } from 'claude-code/testing'

import { addTo, hitRate, modelKey, NO_CACHE, priceOf } from '../hooks/cache'

describe('cache', () => {
  test('reads the model id however the session names it', () => {
    expect(modelKey('claude-opus-5-5[1m]')).toBe('claude-opus-5-5')
    expect(modelKey('us.anthropic.claude-opus-4-5-20251101-v1:0')).toBe('claude-opus-4-5')
    expect(modelKey('claude-opus-4-5@20251101')).toBe('claude-opus-4-5')
  })

  test('prices the longest matching model, and no model it does not know', () => {
    expect(priceOf('claude-opus-5-5')).toEqual({ input: 4, read: 0.2 })
    expect(priceOf('claude-opus-5')).toEqual({ input: 5, read: 0.5 })
    expect(priceOf('claude-sonnet-4-6')).toEqual({ input: 3, read: 0.3 })
    expect(priceOf('claude-fable-5-2')).toEqual({ input: 8, read: 0.2 })
    expect(priceOf('MiniMax-M2')).toBeNull()
    expect(priceOf('glm-4.6')).toBeNull()
    expect(priceOf(undefined)).toBeNull()
  })

  test('counts the hit rate over all input and the saving on known models only', () => {
    const u = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 }
    const known = addTo(NO_CACHE, u, 'claude-sonnet-5-5')
    expect(hitRate(known)).toBe(90)
    expect(Math.round(known.saved * 1e6)).toBe(17100) // 9000 × (2 − 0.10) / 1M
    expect(known.isPartial).toBe(false)

    const both = addTo(known, u, 'glm-4.6')
    expect(hitRate(both)).toBe(90)
    expect(Math.round(both.saved * 1e6)).toBe(17100)
    expect(both.isPartial).toBe(true)
    expect(hitRate(NO_CACHE)).toBeNull()
  })
})
