# Cost Info

A Claude Code mod that shows what your session has cost so far, and the tokens it took, live.

Video and walkthrough (Turkish): [Claude Code limit ve token takibi on SkillHane](https://skillhane.vercel.app/video/claude-code-limit-ve-token-takibi)

![Cost Info at the right of the line under the Claude Code prompt: ◉ 5h ◔ 15% · wk ◔ 7% · ↻ 3h 55m · 104k/70k tok · cache 87%](docs/screenshot.svg)

- **Under the prompt.** `◉ $0.16 · 142k/30k tok · cache 87% · now $0.02` at the right of the line under the prompt, the figures in green, live, mid-turn too; once the turn ends `now` becomes `last`. A narrow terminal (under 120 columns) shows the session alone. The cost is the same figure `/cost` shows, subagents included.
- **Tokens.** Every model request's input, cache writes, cache reads and output, summed, subagents included.
- **Cache.** `cache 87%` beside the tokens on a wide terminal: how much of the session's input was read from the prompt cache instead of sent fresh. On API billing `/spend` adds roughly what those reads saved, priced per model (subagents on a cheaper model included); a model the price table doesn't know counts toward the share but not the saving.
- **Budget.** A one-time warning when the session crosses it.
- **Reset notice.** A native notification when a 5-hour or weekly window you were using resets (`Your 5-hour limit has reset.`), through the notification channel Claude Code already uses. It's checked every minute while Claude Code is open; a session that's closed can't tell you. Turn it off with `resetNotice=false`.
- **`/spend`.** Tokens, turns, average per turn, your priciest turn, the cache hit rate and what it saved, and how much of the budget is used.
- **VS Code.** The extension doesn't draw that line, so there the meter opens as a **Cost** pane. Run `/spend` to bring it back if you close it.

On a Pro or Max plan the dollars aren't what you're billed, so when Claude Code reports rate limits the meter shows how much of each is used instead: `◉ 5h ◔ 15% · wk ◔ 7% · ↻ 3h 55m · 104k/70k tok · cache 87%`: a round gauge for the 5-hour and weekly windows that fills by quarters (green, yellow from 70%, red from 90%), and after ↻ the time until the sooner one resets. It reads what Claude Code already receives, so it costs nothing extra. Without rate limits (API billing) it shows cost as before. Tokens count from when the mod loaded into the session, so a resumed session's earlier tokens aren't in the total.

## MiniMax

On **MiniMax M Plan** Claude Code reports no rate limits of its own, so the meter reads the plan's windows from MiniMax instead, and draws them the same way: `◉ 5h ◔ 23% · wk ◔ 3% · ↻ 4h 16m`. It asks MiniMax's `coding_plan/remains` for the share left in the 5-hour and the weekly window, with the key the session already authenticates with, and reads them again every minute and after every turn. Nothing to configure: a session whose `ANTHROPIC_BASE_URL` points at MiniMax is found on its own, and any other provider is left alone.

## GLM (Z.ai)

On the **GLM Coding Plan** it works the same way: a session whose `ANTHROPIC_BASE_URL` points at Z.ai (`api.z.ai`, or `open.bigmodel.cn`) gets the 5-hour and weekly windows from Z.ai's `monitor/usage/quota/limit`, with the key the session already uses, and `/spend` names the plan (`GLM Coding Lite usage:`). The monthly MCP tool-call quota isn't shown.

## Install

Requires Claude Code 2.1.288 or later. Run these in a shell, not inside a Claude Code session:

```
claude plugin marketplace add falconsw/cost-info
claude plugin install cost-info@falconsw-mods
```

Then load it into your open Claude Code session:

```
/reload-plugins
```

Or start a new session, in the terminal or in VS Code.

To get a new version, run `claude plugin update cost-info@falconsw-mods`, then `/reload-plugins`. If it says it's already at the latest version, run `claude plugin marketplace update falconsw-mods` first. To remove it, run `claude plugin uninstall cost-info@falconsw-mods`.

## Configure

The budget is $5 unless you set it; 0 turns it off. Set it from a shell, the value written as a string, then restart Claude Code:

```
echo '{"budget": "10"}' | claude plugin configure cost-info@falconsw-mods --values-stdin
```

Or set it while installing:

```
claude plugin install cost-info@falconsw-mods --config budget=10
```

To turn off the reset notice:

```
echo '{"resetNotice": "false"}' | claude plugin configure cost-info@falconsw-mods --values-stdin
```

`claude plugin configure cost-info@falconsw-mods` shows whether it's set.

## Develop

```
claude plugin validate ./cost-info
claude plugin test ./cost-info
claude --plugin-dir ./cost-info   # reloads as you save
```

A mod runs inside Claude Code with the same access Claude Code has. Read the source before you install it: it's four files, [`cost-info/hooks/register.tsx`](cost-info/hooks/register.tsx), [`cost-info/hooks/cache.ts`](cost-info/hooks/cache.ts), [`cost-info/hooks/minimax.ts`](cost-info/hooks/minimax.ts) and [`cost-info/hooks/glm.ts`](cost-info/hooks/glm.ts).
