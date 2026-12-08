export type Limit = { label: string; percent: number; resetsAt: number | null }

// The session's input by where it came from, and what reading from the cache saved.
export type Cache = {
  // Input tokens sent fresh, written to the cache, and read from it.
  fresh: number
  written: number
  read: number
  // What the reads saved against fresh input, in USD, on the models the price table knows.
  saved: number
  // Whether some reads were on a model the table doesn't know, so `saved` leaves them out.
  isPartial: boolean
}

export type Totals = {
  session: number | null
  total: number
  turnBase: number
  last: number | null
  turns: number
  turnsCost: number
  priciest: number
  warned: boolean
  tokens: number
  turnTokens: number
  isWorking: boolean
  limits: Limit[]
  // The windows of a plan read from its provider (MiniMax, Z.ai), and the plan's name.
  provider: Limit[]
  plan: string | null
  // The windows a reset notice went out for, as `label@resetsAt`, so each reset is told once.
  told: string[]
  // The session's input by where it came from (fresh, cache write, cache read), and what the reads saved.
  cache: Cache
}

declare module 'claude-code' {
  interface PluginState {
    'cost-info': { meter: Totals }
  }
}
