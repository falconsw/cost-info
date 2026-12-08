// Cost Info: what this session has cost so far, and the tokens it took, live.
//
// The figure is the one /cost shows ($.session.usage().cost.usd): every priced
// API response this session, subagents included. On a Pro or Max plan it is
// what the same usage would have cost on the API. Tokens are every model
// request's four counts summed (input, cache writes, cache reads, output),
// subagents included, counted from when the mod loaded into the session.

import { atom, read, update } from 'claude-code'
import type { BoxProps, ElementConstructor, EngineInterface, ModelUsage, Register, TextProps, Timer } from 'claude-code'

import { addTo, hitRate, NO_CACHE } from './cache'
import { glmOrigin, limitsOf as glmLimitsOf, PATH as GLM_PATH, planOf as glmPlanOf } from './glm'
import { limitsOf as minimaxLimitsOf, minimaxOrigin, PATH as MINIMAX_PATH } from './minimax'
import type { Limit, Totals } from '../types'

const EMPTY: Totals = {
  session: null,
  total: 0,
  turnBase: 0,
  last: null,
  turns: 0,
  turnsCost: 0,
  priciest: 0,
  warned: false,
  tokens: 0,
  turnTokens: 0,
  isWorking: false,
  limits: [],
  provider: [],
  plan: null,
  cache: NO_CACHE,
  told: [],
}
// Held by the host, so the totals survive a hot reload of this file.
const meter = atom({ plugin: 'cost-info', key: 'meter' } as const, EMPTY)
// VS Code draws no prompt footer, so there the meter opens in a pane of its own.
const PANE = 'cost-info'
const TITLE = 'Cost'
const COMMAND = 'spend'
const NOTHING = 'Nothing spent yet this session.'
// Below this many columns the footer leaves the turn out.
const WIDE = 120
// How often the plan's own windows are read again.
const POLL_MS = 60_000

type Kit = { Box: ElementConstructor<BoxProps>; Text: ElementConstructor<TextProps> }

// One run of the meter's text: a figure, drawn green, or the words around the figures.
type Piece = { text: string; isFigure?: boolean; color?: string }

const money = (usd: number): string => `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`

const count = (n: number): string =>
  n < 1000 ? `${n}` : n < 999_500 ? `${(n / 1000).toFixed(n < 9_950 ? 1 : 0)}k` : `${(n / 1_000_000).toFixed(2)}M`

const tok = (n: number): string => `${count(n)} tok`

// A plan's rate-limit window, read from whatever shape the host reports it in. Plans that have
// none (API billing) report an empty list, which is how the meter knows to show cost instead.
const WINDOWS: Record<string, string> = {
  five_hour: '5h',
  seven_day: 'wk',
  seven_day_opus: 'wk Opus',
  seven_day_sonnet: 'wk Sonnet',
}

const limitOf = (raw: unknown): Limit | null => {
  const r = raw as Record<string, unknown> | null
  if (r === null || typeof r !== 'object') {
    return null
  }
  const pick = (...keys: string[]): unknown => keys.map(k => r[k]).find(v => v !== undefined && v !== null)
  const used = pick('percentUsed', 'usedPercentage', 'used_percentage', 'usedPercent', 'percent', 'utilization')
  if (typeof used !== 'number') {
    return null
  }
  const name = String(pick('kind', 'label', 'name', 'type', 'rateLimitType', 'window', 'id') ?? 'limit')
  const at = pick('resetsAt', 'resets_at', 'resetAt', 'reset')
  const ms = typeof at === 'number' ? (at < 1e11 ? at * 1000 : at) : typeof at === 'string' ? Date.parse(at) : NaN

  return {
    label: WINDOWS[name] ?? name,
    percent: Math.round(used <= 1 && !Number.isInteger(used) ? used * 100 : used),
    resetsAt: Number.isNaN(ms) ? null : ms,
  }
}

const limitsOf = (raw: unknown): Limit[] => (Array.isArray(raw) ? raw.map(limitOf).filter((l): l is Limit => l !== null) : [])

// Time until a window resets, in its largest units: 6d, 3h 20m, 45m. Empty when unknown or past.
const left = (resetsAt: number | null, now = Date.now()): string => {
  if (resetsAt === null || resetsAt <= now) {
    return ''
  }
  const min = Math.ceil((resetsAt - now) / 60_000)
  if (min >= 1440) {
    const days = Math.floor(min / 1440)
    const hours = Math.floor((min % 1440) / 60)

    return days >= 2 || hours === 0 ? `${days}d` : `${days}d ${hours}h`
  }

  return min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`
}

const tokensOf = (u: ModelUsage): number =>
  u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens

// The separator between the meter's parts.
const SEP = ' · '

// A round gauge: a circle filled by quarters with the used share (at least a quarter once anything
// is used), green, yellow from 70% and red from 90%.
const RING = ['○', '◔', '◑', '◕', '●']

const gauge = (percent: number): Piece[] => {
  const quarter = percent <= 0 ? 0 : percent >= 88 ? 4 : percent >= 63 ? 3 : percent >= 38 ? 2 : 1

  return [{ text: RING[quarter] ?? '○', color: percent >= 90 ? 'red' : percent >= 70 ? 'yellow' : 'green' }]
}

// The plan's windows as gauges, and when the soonest one resets.
const limitsPieces = (limits: Limit[]): Piece[] => {
  const next = limits.filter(l => left(l.resetsAt) !== '').sort((a, b) => a.resetsAt! - b.resetsAt!)[0]
  const reset = next === undefined ? '' : left(next.resetsAt)

  return [
    ...limits.flatMap((l, i): Piece[] => [
      { text: i > 0 ? SEP : '' },
      { text: `${l.label} `, color: 'gray' },
      ...gauge(l.percent),
      { text: ` ${l.percent}%`, isFigure: false },
    ]),
    ...(reset === '' ? [] : [{ text: SEP }, { text: `↻ ${reset}`, color: 'gray' }]),
  ]
}

// The plan's windows: the ones Claude Code reports, or the provider's when the
// session talks to MiniMax or Z.ai, which report none to Claude Code.
const planLimits = (m: Totals): Limit[] => (m.limits.length > 0 ? m.limits : m.provider)

// Which plan the windows belong to.
const planOf = (m: Totals): string | null =>
  m.limits.length > 0 ? "Claude's plan" : m.provider.length > 0 ? m.plan : null

// A meter stored before 0.10.0 has no cache counts yet.
const cacheIn = (m: Totals) => m.cache ?? NO_CACHE

// The share of the input read from the prompt cache, once there is some, as `Cache 87%`.
const cacheOf = (m: Totals): string | null => {
  const rate = hitRate(cacheIn(m))

  return rate === null || cacheIn(m).read === 0 ? null : `cache ${rate}%`
}

// Tokens used: the session's total, then the running or last turn's, as `104k/70k tok`.
const usageOf = (m: Totals, withLast: boolean): string =>
  `${count(m.tokens)}${withLast && m.turnTokens > 0 ? `/${count(m.turnTokens)}` : ''} tok`

// The session's cost and tokens behind its mark, and the budget where one is shown.
// On a plan with rate limits the dollars mean nothing, so the limits' used share stands in for them.
const sessionOf = (m: Totals, budget = 0, withLast = false): Piece[] => [
  { text: '◉ ' },
  ...(planLimits(m).length > 0 ? limitsPieces(planLimits(m)) : [{ text: money(m.total), isFigure: true }]),
  ...(m.tokens > 0 ? [{ text: SEP }, { text: usageOf(m, withLast), isFigure: true }] : []),
  ...(withLast && cacheOf(m) !== null ? [{ text: SEP }, { text: cacheOf(m)!, isFigure: true }] : []),
  ...(budget > 0 && planLimits(m).length === 0 ? [{ text: ` of ${money(budget)} budget` }] : []),
]

// The running turn's cost while it works, the last turn's after; null before the first and on a
// plan, where the dollars mean nothing and the turn's tokens already sit beside the session's.
const turnOf = (m: Totals, withCount = false): Piece[] | null => {
  const cost = m.isWorking ? m.total - m.turnBase : m.last
  if (cost === null || planLimits(m).length > 0) {
    return null
  }

  return [
    { text: m.isWorking ? 'now ' : 'last ' },
    { text: money(cost), isFigure: true },
    ...(withCount && !m.isWorking ? [{ text: ` · ${m.turns} ${m.turns === 1 ? 'turn' : 'turns'}` }] : []),
  ]
}

const draw = ({ Box, Text }: Kit, key: string, pieces: Piece[]) => (
  <Box key={key} flexDirection="row">
    {pieces.map(piece =>
      piece.text === '' ? null : piece.isFigure || piece.color !== undefined ? (
        <Text color={piece.isFigure ? 'green' : piece.color}>{piece.text}</Text>
      ) : (
        <Text>{piece.text}</Text>
      ),
    )}
  </Box>
)

// Reads the provider's windows (MiniMax's or Z.ai's), keeping the last ones when
// the endpoint says nothing.
const refresh = async ($: EngineInterface): Promise<void> => {
  let limits: Limit[] | null = null
  let plan = ''
  try {
    const base = await $.env.get("ANTHROPIC_BASE_URL")
    const key = (await $.env.get("ANTHROPIC_AUTH_TOKEN")) ?? (await $.env.get("ANTHROPIC_API_KEY"))
    const minimax = minimaxOrigin(base)
    const glm = glmOrigin(base)
    const url = minimax !== null ? `${minimax}${MINIMAX_PATH}` : glm !== null ? `${glm}${GLM_PATH}` : null
    if (url !== null && key !== undefined) {
      const response = await $.http.fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      })
      if (response.ok && minimax !== null) {
        limits = minimaxLimitsOf(response.text, await $.clock.now())
        plan = 'MiniMax M Plan'
      } else if (response.ok) {
        limits = glmLimitsOf(response.text)
        plan = glmPlanOf(response.text)
      }
    }
  } catch {
    limits = null
  }
  if (limits === null) {
    return
  }
  await update($, meter, m => ({ ...m, provider: limits!, plan }))
}

// The window names a reset notice spells out.
const SPOKEN: Record<string, string> = { '5h': '5-hour', wk: 'weekly', 'wk Opus': 'weekly Opus', 'wk Sonnet': 'weekly Sonnet' }

// Sends a native notification for each window that was in use and has now reset, once per reset.
const tellResets = async ($: EngineInterface): Promise<void> => {
  const now = await $.clock.now()
  const m = await read($, meter)
  const due = planLimits(m).filter(
    l => l.percent > 0 && l.resetsAt !== null && l.resetsAt <= now && !(m.told ?? []).includes(`${l.label}@${l.resetsAt}`),
  )
  if (due.length === 0) {
    return
  }
  await update($, meter, v => ({ ...v, told: [...(v.told ?? []), ...due.map(l => `${l.label}@${l.resetsAt}`)].slice(-20) }))
  for (const l of due) {
    try {
      await $.ui.notify(`Your ${SPOKEN[l.label] ?? l.label} limit has reset.`, { title: 'Cost Info', key: `reset-${l.label}` })
    } catch {
      // a Notification hook refused it, or the channel failed: nothing more to do
    }
  }
}

export const register: Register = (on, options) => {
  const budget = typeof options.budget === 'number' ? options.budget : 0
  const isTelling = options.resetNotice !== false
  // The plan's own windows, read from MiniMax or Z.ai when the session talks to one of them.
  let poll: Timer | undefined

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const { startedAt, cost, rateLimits } = await $.session.usage()
    await spend($, startedAt, cost?.usd, budget, undefined, limitsOf(rateLimits)) // a new session starts from zero, a reload keeps its totals
    await $.command.register({ name: COMMAND, description: 'Show what this session has cost, turn by turn' })
    await refresh($)
    poll?.cancel()
    poll = $.clock.every(POLL_MS, () => {
      void refresh($).then(() => (isTelling ? tellResets($) : undefined))
    })

    return result
  })

  // Fires whenever the status line's figures move, mid-turn too, so the meter keeps up live.
  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    if (e.changed.includes('cost') && e.cost !== undefined) {
      await spend($, (await $.session.usage()).startedAt, e.cost.usd, budget, undefined, limitsOf(e.rateLimits))
    } else if (e.changed.some(c => (c as string) === 'rateLimits')) {
      await update($, meter, m => ({ ...m, limits: limitsOf(e.rateLimits) }))
    }

    return result
  })

  on('turn.start', async ($, e, next) => {
    await update($, meter, m => ({ ...m, turnTokens: 0, isWorking: true }))

    return next(e)
  })

  // One model request, the main loop's or a subagent's: its tokens count once its response is in.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (result.usage !== null) {
      const n = tokensOf(result.usage)
      await update($, meter, m => ({
        ...m,
        tokens: m.tokens + n,
        cache: addTo(cacheIn(m), result.usage!, e.model),
        turnTokens: m.isWorking ? m.turnTokens + n : m.turnTokens,
      }))
    }

    return result
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      const { startedAt, cost, rateLimits } = await $.session.usage()
      await spend($, startedAt, cost?.usd, budget, m => {
        const last = m.total - m.turnBase

        return {
          ...m,
          turnBase: m.total,
          last,
          turns: m.turns + 1,
          turnsCost: m.turnsCost + last,
          priciest: Math.max(m.priciest, last),
          isWorking: false,
        }
      }, limitsOf(rateLimits))
      void refresh($) // the plan's windows moved with this turn
    }

    return result
  })

  on('session.end', async ($, e, next) => {
    poll?.cancel()
    poll = undefined

    return next(e)
  })

  on('session.attach', { surface: 'vscode' }, async ($, e, next) => {
    const result = await next(e)
    void $.ui.open({ id: PANE, title: TITLE })

    return result
  })

  on('command.run', { command: COMMAND }, async $ => {
    const m = await read($, meter)
    if ((await $.session.surfaces()).includes('vscode')) {
      await $.ui.open({ id: PANE, title: TITLE }) // asked for, so it is placed at any width
    }

    return { text: report(m, budget) }
  })

  // Under the prompt, left of the engine's own mode labels, which stay as the engine drew them.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const modes = await next(e)
    const m = await read($, meter)
    if (m.total === 0 && m.tokens === 0 && planLimits(m).length === 0) {
      return modes
    }
    const isWide = (e.viewport?.columns ?? WIDE) >= WIDE
    const turn = isWide ? turnOf(m) : null
    const pieces = turn === null ? sessionOf(m, 0, isWide) : [...sessionOf(m, 0, true), { text: SEP }, ...turn]
    const kit = $.ui.resolve(e)

    return (
      <kit.Box flexDirection="row">
        {draw(kit, 'meter', pieces)}
        {e.props.modes.length > 0 && <kit.Text>{'  '}</kit.Text>}
        {modes}
      </kit.Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const m = await read($, meter)
    const kit = $.ui.resolve(e)
    if (m.total === 0 && planLimits(m).length === 0) {
      return <kit.Text>{NOTHING}</kit.Text>
    }
    const turn = turnOf(m, true)

    return (
      <kit.Box flexDirection="column" paddingX={1}>
        {draw(kit, 'session', sessionOf(m, budget, true))}
        {turn !== null && draw(kit, 'turn', turn)}
      </kit.Box>
    )
  })
}

// The stored totals, or empty ones if they belong to an earlier session.
const fresh = (m: Totals, startedAt: number): Totals =>
  m.session === startedAt ? { ...EMPTY, ...m } : { ...EMPTY, session: startedAt }

// Moves the session's cost to `usd` (kept where the host has no ledger) and applies `then`,
// warning once when the cost passes the budget.
const spend = async (
  $: EngineInterface,
  startedAt: number,
  usd: number | undefined,
  budget: number,
  then: (m: Totals) => Totals = m => m,
  limits?: Limit[],
): Promise<Totals> => {
  let isCrossed = false
  const m = await update($, meter, value => {
    const m = fresh(value, startedAt)
    const total = usd ?? m.total
    const isOver = budget > 0 && total >= budget && (limits ?? m.limits).length === 0 && m.provider.length === 0
    isCrossed = isOver && !m.warned
    // A meter that starts mid-session (installed into it, a resumed session) counts turns from here.
    const turnBase = value.session === startedAt ? Math.min(m.turnBase, total) : total

    return then({ ...m, total, turnBase, warned: m.warned || isOver, limits: limits ?? m.limits })
  })
  if (isCrossed) {
    await $.ui.toast(`Cost Info: this session passed your ${money(budget)} budget`)
  }

  return m
}

// The prompt cache in /spend: its hit rate, and on API billing what the reads saved.
const cacheLines = (m: Totals, withSaved: boolean, width: number): string[] => {
  const c = cacheIn(m)
  const rate = hitRate(c)
  if (rate === null || c.read === 0) {
    return []
  }
  const lines = [`${'Cache'.padEnd(width)}${rate}% of input read from cache (${tok(c.read)})`]
  if (withSaved && c.saved > 0) {
    lines.push(`${'Cache saved'.padEnd(width)}~${money(c.saved)}${c.isPartial ? ' (known models only)' : ''}`)
  }

  return lines
}

const report = (m: Totals, budget: number): string => {
  const limits = planLimits(m)
  if (m.total === 0 && limits.length === 0) {
    return NOTHING
  }
  if (limits.length > 0) {
    return [
      `${planOf(m) ?? 'Plan'} usage:`,
      ...limits.map(l => `  ${l.label.padEnd(10)} ${l.percent}% used${left(l.resetsAt) === '' ? '' : ` (resets in ${left(l.resetsAt)})`}`),
      ...(m.tokens > 0 ? [`  Tokens     ${tok(m.tokens)} this session`] : []),
      ...(m.turns > 0 ? [`  Turns      ${m.turns}`] : []),
      ...cacheLines(m, false, 11).map(l => `  ${l}`),
    ].join('\n')
  }
  const lines = [`This session: ${money(m.total)}`]
  if (m.tokens > 0) {
    lines.push(`  Tokens        ${tok(m.tokens)}`)
  }
  if (m.turns > 0) {
    lines.push(`  Turns         ${m.turns}`)
    lines.push(`  Per turn      ${money(m.turnsCost / m.turns)} on average`)
    lines.push(`  Priciest turn ${money(m.priciest)}`)
  }
  lines.push(...cacheLines(m, true, 14).map(l => `  ${l}`))
  if (budget > 0) {
    lines.push(`  Budget        ${money(budget)} (${Math.round((m.total / budget) * 100)}% used)`)
  }

  return lines.join('\n')
}
