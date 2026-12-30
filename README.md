# alma-ponytail

**Ponytail — the lazy-senior developer mode — ported to Alma.** Per-thread levels, a configurable default, all seven skills synced into Alma, and subagent rule injection.

[中文说明 →](./README.zh-CN.md)

> **Community port, not official.** This plugin ports [ponytail](https://github.com/DietrichGebert/ponytail) by Dietrich Gebert (v5.4.0) to the [Alma](https://alma.app) plugin API. It is not affiliated with the upstream author.

[![CI](https://github.com/sober060224/alma-ponytail/actions/workflows/ci.yml/badge.svg)](https://github.com/sober060224/alma-ponytail/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sober060224/alma-ponytail)](https://github.com/sober060224/alma-ponytail/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
![Alma](https://img.shields.io/badge/Alma-%3E%3D0.1.0-blue)

## Features

- 🎚️ **Four levels** — `off`, `lite`, `full`, `ultra`. Rules are injected into the system prompt every turn.
- 🧵 **Per-thread isolation** — each conversation thread keeps its own level.
- ⚙️ **Configurable default** — set the level new threads inherit (`/ponytail default <mode>`).
- 🛠️ **Seven skills synced** — the main `ponytail` skill plus `ponytail-audit`, `-debt`, `-gain`, `-help`, `-review`, `-task-to-pr`, copied into Alma's personal skills directory on activation (managed-only, never overwrites your own).
- 🔤 **Skill slash aliases** — `/ponytail-review`, `/ponytail-audit`, … ask the model to invoke the matching skill.
- 🤖 **Subagent coverage** — current thread rules are appended to `Task` subagent prompts so helpers obey the same level.
- 📊 **Status bar** — shows the effective level of the last active thread and refreshes when you switch threads; a toast confirms each switch.

## Demo

```
You: /ponytail ultra
Alma: PONYTAIL MODE CHANGED — level: ultra

You: /ponytail status
Alma: Ponytail status — current thread level: ultra | default level: full (source: fallback)

You: /ponytail default lite
Alma: PONYTAIL DEFAULT MODE SAVED — default: lite

You: /ponytail
Alma: Ponytail status — current thread level: ultra | default level: lite (source: config)

You: /ponytail-review src/auth.ts
Alma: Use the Skill tool to invoke the "ponytail-review" skill immediately and follow its instructions.
      User-supplied arguments (pass them to the skill verbatim):
      src/auth.ts

You: <ponytail> lite
Alma: PONYTAIL MODE CHANGED — level: lite
```

## Install

Ponytail is a standard Alma plugin. Pick either method.

**Option A — Alma desktop app.** Open **Settings → Plugins → Install**, paste the GitHub URL, confirm:

```
https://github.com/sober060224/alma-ponytail
```

**Option B — HTTP API** (Alma server default port `23001`). The install endpoint takes a `sourcePath` field:

```bash
curl -sS -X POST http://127.0.0.1:23001/api/plugins \
  -H "Content-Type: application/json" \
  -d '{"sourcePath":"https://github.com/sober060224/alma-ponytail","source":"global"}'
```

**Option C — from a local clone.** Clone the repo, then install by local path:

```bash
git clone https://github.com/sober060224/alma-ponytail.git
curl -sS -X POST http://127.0.0.1:23001/api/plugins \
  -H "Content-Type: application/json" \
  -d '{"sourcePath":"/absolute/path/to/alma-ponytail","source":"global"}'
```

After installing, enable the plugin in Settings if it is not already active.

> The installer pulls the `main` branch and expects `manifest.json` at the repository root. No `npm install` is run — all runtime dependencies are vendored.

## Usage

| Command | Effect |
| --- | --- |
| `/ponytail lite` / `full` / `ultra` / `off` | Set this thread's level |
| `/ponytail status` | Report current + default level |
| `/ponytail default <off\|lite\|full\|ultra>` | Set only the global default level (never touches this thread's override) |
| `/ponytail reset` | Remove this thread's override and follow the global default again (idempotent) |
| `/ponytail` (no arg) | When active: report status. When `off`: switch back to the default (or `full` if the default is `off`) |
| `stop ponytail` / `normal mode` | Turn ponytail off for this thread (legacy-compatible) |

Tag syntax (the same commands can be written as a message starting with the `<ponytail>` tag):

| Tag form | Effect |
| --- | --- |
| `<ponytail> ultra` / `lite` / `full` / `off` | Set this thread's level |
| `<ponytail>status</ponytail>` | Report current + default level |
| `<ponytail> default <off\|lite\|full\|ultra>` | Set the default level |
| `<ponytail>` (bare) | Same as `/ponytail` with no argument |

A closing `</ponytail>` is optional. Only a matching `</ponytail>` closes the block; any stray or mismatched closing tag (e.g. `</ponytail>` after another tag name) is stripped from the arguments. Skill aliases are slash-only — `<ponytail-review>` is not a recognised tag form.

Skill aliases (model invokes the matching skill; your extra args are passed through):

| Alias | Skill |
| --- | --- |
| `/ponytail-review` | `ponytail-review` |
| `/ponytail-audit` | `ponytail-audit` |
| `/ponytail-debt` | `ponytail-debt` |
| `/ponytail-gain` | `ponytail-gain` |
| `/ponytail-help` | `ponytail-help` |
| `/ponytail-task-to-pr` | `ponytail-task-to-pr` |

The `status` command (contributed command id `alma-ponytail.status`) returns JSON with the current thread level, default level, resolution source, config path, last injection and last mode change.

## Configuration

**Default mode resolution** (highest priority first):

1. `PONYTAIL_DEFAULT_MODE` environment variable
2. This plugin's own `config.json` — written by `/ponytail default <mode>` and by the plugin setting **Ponytail → defaultMode** in Alma's extension settings dialog
3. `full`

`config.json` `defaultMode` is the single source of truth: at startup Alma's setting is synced from config (never the reverse), and only a user edit in the settings dialog writes back to `config.json`. `/ponytail default <mode>` writes `config.json` atomically and best-effort syncs the Alma setting. Legacy `mode` is never read at runtime; it is only migrated once into `config.json` when `config.json` has no `defaultMode`. Effective level for a thread: thread override (`threads/<tid>.mode`) > `PONYTAIL_DEFAULT_MODE` env > `config.json` `defaultMode` > `full`.

State location: the plugin's storage directory (`context.storagePath`, typically `%APPDATA%\alma\plugin-storage\alma-ponytail`):

- `config.json` — `{ "defaultMode": "<mode>" }` plus optional `"hideStatus"` / `"quietStartup"` booleans
- `threads/<threadId>.mode` — per-thread level
- `mode` — legacy single-flag file, never written by `/ponytail default` and read only once for one-time migration

Environment variables and `config.json` flags (an env var, when set, wins over the matching `config.json` key):

| Env var / `config.json` key | Default | Effect |
| --- | --- | --- |
| `PONYTAIL_HIDE_STATUS` / `"hideStatus"` | `false` | Empties the status bar text (its tooltip still shows the level, marked `hidden by setting`); rules still inject |
| `PONYTAIL_QUIET_STARTUP` / `"quietStartup"` | `false` | Suppresses background (non-command, non-error) toasts such as the skipped-skills warning; command replies are unaffected |
| `PONYTAIL_MAP` | `1` | Set to `0` to disable the codebase map appended to injected rules |
| `PONYTAIL_MAP_CHARS` | `2000` | Character budget for the codebase map; invalid or non-positive values fall back to `2000` |
| `PONYTAIL_SUBAGENT_MATCHER` | (none) | Case-insensitive regex; only `Task` calls whose `subagent_type` or `agent_id` matches get rules appended (invalid regex or one longer than 200 chars means no filter) |

Boolean env vars treat `0`, `false`, `no` and empty as false, anything else as true. `/ponytail band ...` is not supported on Alma: it is rejected with a message and changes no level or setting. `/ponytail review` is likewise rejected and points to the `/ponytail-review` skill alias.

This plugin deliberately does **not** read Codex/Pi's `%APPDATA%\ponytail` directory, so changing a level here never affects other tools.

## Known limitations

- **Switch commands take one model round.** Alma's `chat.message.willSend` cannot cancel a turn, so `/ponytail …` is rewritten into a short confirmation and the model replies — it is not instant host-side handling.
- **Isolated threads don't get chat hooks.** Alma does not deliver `chat.system.transform` / `chat.message.willSend` to `isolated` threads; ponytail commands and injection do not apply there.
- **Slash commands are not native.** Alma has no native slash-command registry for plugins, so these are plain messages recognised by the plugin.
- **Subagents are covered by Task injection, not system transform.** Verified empirically: Task subagents do not receive plugin `chat.system.transform`. The plugin appends the current thread's rules to the `Task` tool's `prompt` instead (skipping when `PONYTAIL MODE ACTIVE` is already present).
- **Status bar / toasts depend on the Alma build.** If `createStatusBarItem` / `showNotification` are unavailable or the `notifications` permission is not granted, that UI is silently skipped; core behaviour is unaffected.

## Development

```bash
bun test                 # run unit tests
bun build main.ts --target node --format esm --external electron --external zod --outfile dist/main.mjs
```

CI (`.github/workflows/ci.yml`) runs both on every push and pull request.

## Credits and License

- Upstream ponytail © 2026 Dietrich Gebert — <https://github.com/DietrichGebert/ponytail>, MIT.
- Ported to Alma by sober060224 as a community port.

Licensed under the MIT License. See [LICENSE](./LICENSE); the upstream license is preserved in [`vendor/ponytail/LICENSE`](./vendor/ponytail/LICENSE).
