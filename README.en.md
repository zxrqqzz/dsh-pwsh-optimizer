# dsh-pwsh-optimizer

> [中文](README.md) | English

> Makes the PowerShell an AI agent writes **faster**: blocks constructs that hang or are guaranteed slow,
> and puts every command's wall time directly in front of the model.

A [DSH](https://github.com/deepseek-ai/deepseek-harness) (DeepSeek Harness) plugin for Windows.
Defaults to **report-only** (`mode: learn`) — it will not block a single command until you opt in.

## The problem

Two things an agent cannot see while it writes PowerShell:

1. **Successful commands carry no timing.** A 3-minute command and a 3-millisecond command look
   identical to the model. With no signal that it just burned time, there is no reason to optimize.
2. **Some spellings are slow or wedged by construction.** `Get-ChildItem -Recurse` turns every file
   into a PSObject; `Get-Content -Wait` never returns and burns the whole timeout.

This plugin adds the missing signal and stops the bad spellings before they run.

## What it looks like

**Blocked before it wastes two minutes:**

```
Error: [pwsh-guard] This is not a command failure — it is an efficiency hint.
This will be slow: recursive enumeration turns every file into a PSObject…
Use instead: [System.IO.Directory]::EnumerateFiles($p,'*.js','AllDirectories')
Or: add -Filter *.ext / -Depth N first
(One block per rule per session; to run it anyway, add `# pwsh-guard:allow` and resend.)
```

**A slow command gets a fact line appended to its result:**

```
[pwsh-guard] measured 5.1s (threshold 5.0s).
```

**Plus a notice that teaches the faster spelling:**

```
[pwsh-guard] The previous command took 5.1s.
Slow because: recursive enumeration…
Faster: [System.IO.Directory]::EnumerateFiles($p,'*.js','AllDirectories')
Or: -Filter *.ext first
```

Same tree, same result, measured on the author's machine: **5,100 ms → 1,131 ms** (4.5×).

## Install

Requires DSH (`dsh` on PATH) and pnpm.

```powershell
# from npm (recommended, one line)
dsh plugin --profile web add dsh-pwsh-optimizer

# or straight from the GitHub sources
dsh plugin --profile web add github:zxrqqzz/dsh-pwsh-optimizer
```

Restart dsh, then open a new session and check:

- the system prompt contains `## PowerShell efficiency`
- `Start-Sleep -Seconds 6` gets `[pwsh-guard] measured 6.x s` appended to its result

## Configuration

```yaml
- id: pwsh-guard
  config:
    mode: guard        # learn (default, report only) | guard (block high) | strict (block high + medium)
    slowMs: 5000       # anything slower is reported
```

| Key | Default | Meaning |
|---|---|---|
| `mode` | `learn` | `learn` reports; `guard` blocks high; `strict` also blocks medium |
| `slowMs` | `5000` | slow threshold |
| `tools` | `["pwsh"]` | tools to watch |
| `denyOncePerSession` | `true` | deny each rule once per session |
| `silentFamilies` | `[]` | turn a whole family off (e.g. `[output]`) |
| `rulesFile` | `null` | point at your own rules JSON |
| `appendTiming` / `slowNotice` | `true` | toggle the two feedback channels |
| `predictiveAfter` / `predictiveMinMs` | `3` / `10000` | switch to a predictive tone after repeats |
| `liftDenyOnceAfter` | `0` | >0: withdraw the once-only grace after N repeats |

**Escape hatch**: put `# pwsh-guard:allow` in a comment and that command is not blocked, not reported,
not measured.

## What it will not do

- **Not rewrite your commands.** It only denies with an explanation.
- **Not compress output.** That is a different class of plugin.
- **No persistence.** Session-local state only; nothing is written to disk.
- **No approval handling, no permission escalation, no sandbox replacement.**
- **Not touch commands that are legitimately slow** (builds, installs, tests) — only slow *spellings*.

## Safety

It returns `allow` or `deny`, nothing else: it never changes arguments, never touches the sandbox,
never requests permissions, and stays out of `danger-full-access` sessions entirely. Any internal
error degrades to "allow", so the plugin can never block a command by itself.

The rules are data. Replacing them at worst blocks more commands (an availability issue); it cannot
escalate privileges or execute anything. All suggestions are read-only operations.

The real security boundary is `dsh-pwsh-sandbox`. This plugin is an efficiency layer — it neither
helps nor weakens security.

## How it decides

- **Per statement, on code only**: comments, strings and here-strings are stripped first, then the
  command is split on `;` / newlines (a `;` inside parentheses does not split). So `# don't use -Recurse`
  is not a command, and `gci -Recurse; gci -Filter *.js` is not excused by its second statement.
- **Case-insensitive**, like PowerShell itself: `-filter` and `-Filter` are the same.
- **Timeout promotion is recognized**: the host promotes a timed-out command to a background job;
  the plugin says "use job_output" instead of mistaking the wait for command time.
- Full decision flow: [`docs/09-策略流程图.md`](docs/09-策略流程图.md) (Chinese, Mermaid).
  Measured numbers and host contracts: [`docs/02-实测依据.md`](docs/02-实测依据.md).

## Compatibility

| | |
|---|---|
| Platform | Windows (needs dsh's `pwsh` tool) |
| Verified on | DSH 0.2.1-rc.2 + Windows PowerShell 5.1 |
| Version policy | No `engines.dsh` — loads on any dsh version; run `npm run check:host` after upgrading dsh |
| pwsh 7 | The rules apply, but the timings in this README are from PowerShell 5.1 |

## Development

```powershell
npm test              # 93 tests, zero dependencies, node:test
npm run check:host    # asserts the 5 host contracts this plugin relies on
```

Maintainer-facing notes: [`docs/10-开发者说明.md`](docs/10-开发者说明.md) (Chinese).

## Listing authorization

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

## License

MIT
