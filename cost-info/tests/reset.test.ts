import { describe, expect, mock, test } from 'claude-code/testing'

const T0 = 1_800_000_000_000

const engine = (on: any, limits: unknown[]) => {
  on('session.start', ($: any, e: any) => ({ cwd: e.cwd }))
  on('command.register', ($: any, e: any) => ({ value: { command: e.name } }))
  on('session.usage', () => ({
    value: { startedAt: 0, rateLimits: limits, context: { tokens: 1, window: 200000, percent: 0 }, cost: { usd: 0.5 } },
  }))
}

describe('reset notice', () => {
  test('tells once when a window in use resets, and not for an unused one', async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    mock.env(on, {})
    const sent: { text: string; title?: string }[] = []
    on('ui.notify', ($: any, e: any) => {
      sent.push({ text: e.text, title: e.title })
      return { value: { isSent: true, channel: 'terminal' } }
    })
    engine(on, [
      { kind: 'five_hour', percentUsed: 37, resetsAt: (T0 + 90_000) / 1000 },
      { kind: 'seven_day', percentUsed: 0, resetsAt: (T0 + 90_000) / 1000 },
    ])

    await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true } as any)
    await clock.advance(60_000)
    expect(sent.length).toBe(0)

    await clock.advance(60_000)
    expect(sent.map(s => s.text)).toEqual(['Your 5-hour limit has reset.'])
    expect(sent[0]?.title).toBe('Cost Info')

    await clock.advance(120_000)
    expect(sent.length).toBe(1)
  })

  test('stays quiet when the notice is turned off', { options: { resetNotice: false } }, async ($, on) => {
    const clock = mock.clock(on, { now: T0 })
    mock.env(on, {})
    let count = 0
    on('ui.notify', () => {
      count++
      return { value: { isSent: true, channel: 'terminal' } }
    })
    engine(on, [{ kind: 'five_hour', percentUsed: 80, resetsAt: (T0 + 30_000) / 1000 }])

    await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true } as any)
    await clock.advance(120_000)
    expect(count).toBe(0)
  })
})
