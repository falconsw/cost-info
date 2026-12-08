// Prompt cache: how much of the session's input came from the cache, and what that saved.
//
// A cache read is billed at a fraction of the model's input price, so every token read from
// the cache instead of sent fresh saves (input − read) per token. Cache writes cost more than
// fresh input, but by an amount that depends on the cache's lifetime (5 minutes or an hour),
// which a response's usage doesn't say, so the saving shown is the reads' gross one.

import type { ModelUsage } from 'claude-code'

import type { Cache } from '../types'

// USD per million tokens: fresh input, and a cache read. From platform.claude.com/docs/en/about-claude/pricing
// (December 2026). Longest prefix wins, so `claude-opus-5-5` is matched before `claude-opus-5`.
const PRICES: [prefix: string, input: number, read: number][] = [
  ['claude-fable-5-2', 8, 0.2],
  ['claude-mythos-5-2', 8, 0.2],
  ['claude-fable-5-1', 10, 0.25],
  ['claude-mythos-5-1', 10, 0.25],
  ['claude-fable-5', 10, 1],
  ['claude-mythos-5', 10, 1],
  ['claude-opus-5-5', 4, 0.2],
  ['claude-opus-5', 5, 0.5],
  ['claude-opus-4-8', 5, 0.5],
  ['claude-opus-4-7', 5, 0.5],
  ['claude-opus-4-6', 5, 0.5],
  ['claude-opus-4-5', 5, 0.5],
  ['claude-opus-4-1', 15, 1.5],
  ['claude-opus-4', 15, 1.5],
  ['claude-sonnet-5-5', 2, 0.1],
  ['claude-sonnet-5', 2, 0.2],
  ['claude-sonnet-4', 3, 0.3],
  ['claude-haiku-5-5', 0.1, 0.01],
  ['claude-haiku-4-5', 1, 0.1],
]

// The model id as the price table names it: no provider prefix (Bedrock's `us.anthropic.`),
// no context suffix (`[1m]`), no date or version tail (`-20251101`, `@20251101`).
export const modelKey = (model: string): string =>
  model
    .toLowerCase()
    .replace(/\[.*?\]$/, '')
    .replace(/^.*anthropic[./]/, '')
    .replace(/[@-]\d{8}.*$/, '')
    .replace(/-v\d+(:\d+)?$/, '')

// A model's input and cache-read prices, or null for a model the table doesn't know
// (a provider's own model behind ANTHROPIC_BASE_URL, a model newer than this file).
export const priceOf = (model: string | undefined): { input: number; read: number } | null => {
  if (model === undefined) {
    return null
  }
  const key = modelKey(model)
  const hit = PRICES.filter(([prefix]) => key === prefix || key.startsWith(`${prefix}-`)).sort(
    (a, b) => b[0].length - a[0].length,
  )[0]

  return hit === undefined ? null : { input: hit[1], read: hit[2] }
}

export const NO_CACHE: Cache = { fresh: 0, written: 0, read: 0, saved: 0, isPartial: false }

// Adds one model request's usage.
export const addTo = (c: Cache, u: ModelUsage, model: string | undefined): Cache => {
  const price = priceOf(model)
  const read = u.cache_read_input_tokens

  return {
    fresh: c.fresh + u.input_tokens,
    written: c.written + u.cache_creation_input_tokens,
    read: c.read + read,
    saved: c.saved + (price === null ? 0 : (read * (price.input - price.read)) / 1_000_000),
    isPartial: c.isPartial || (price === null && read > 0),
  }
}

// The share of the input read from the cache, 0–100, or null before any input.
export const hitRate = (c: Cache): number | null => {
  const all = c.fresh + c.written + c.read

  return all === 0 ? null : Math.round((c.read / all) * 100)
}
