# Changelog

## 0.2.1 - 2026-12-31

### Fixed

- `skills-sync` now skips symlinked or junction skill directories instead of writing `.alma-ponytail-managed` and copying vendor files into their external targets.

## 0.2.0 - 2026-12-30

### Added

- Session-scoped level semantics: `defaultMode` only affects threads without their own `threads/<tid>.mode` override; `/ponytail reset` drops a thread's override idempotently and `/ponytail default <mode>` never touches the current thread's level.
- `/ponytail review` and `/ponytail band` are rejected with a message pointing to `/ponytail-review` and to `band` being unsupported on Alma; no level or setting changes.
- Atomic `config.json` writes (refuses symlinked, hardlinked, invalid or non-object targets), one-way config → Alma setting sync, and a single lenient config reader shared by the mode store and config flags.
- `PONYTAIL_HIDE_STATUS` / `hideStatus` and `PONYTAIL_QUIET_STARTUP` / `quietStartup` switches (env wins over config; quiet suppresses background toasts).
- Budgeted per-thread codebase map (`ponytail-map`): resolves the thread's workspace path via the Alma API, scans it asynchronously with `PONYTAIL_MAP_CHARS` budget, injects the cached map on the next turn; `PONYTAIL_MAP=0` disables it.
- `Task` subagent matcher (`PONYTAIL_SUBAGENT_MATCHER`) and ownership markers (`.alma-ponytail-managed`) for synced skills; unmanaged same-named skill directories are never overwritten.

### Fixed

- Status bar follows the activated thread (`thread.activated`), and prompt injection strips the old paired-marker block before re-injecting so `PONYTAIL MODE ACTIVE` never duplicates.
- Legacy global `mode` file is no longer read at runtime; it is migrated once into `config.json` only when `config.json` has no valid `defaultMode`.

## 0.1.3 - 2026-12-30

### Fixed

- Default mode now stays in sync across all storages: the plugin contributes a `defaultMode` setting (Alma extension settings dialog, permission `settings:write`), changing it updates `config.json`, the legacy global `mode` file and the status bar, and `/ponytail default <mode>` also writes the extension setting. The set-default confirmation now reports the current thread level too.
- Effective-level precedence is now explicit thread flag > configured/env default > legacy global `mode` file > `full`, so a leftover legacy file no longer overrides a configured default.

### Changed

- Local-only agent docs (`AGENTS.md`, `docs/adr/0001`–`0003`) are no longer tracked in git; they stay on disk and in `.git/info/exclude`.

## 0.1.2 - 2026-12-30

### Fixed

- Tightened ponytail tag parsing: only a matching `</ponytail>` closes the block, stray or mismatched closing-tag fragments are stripped from the arguments, and the tag-based skill aliases (`<ponytail-review>` etc.) were removed. Slash aliases (`/ponytail-review`, …) are unchanged.
- Status bar now shows the effective level of the last active thread, falling back to that thread when the thread id is missing, null, or empty, and refreshes on Alma's `thread.activated` event so switching threads without sending a message no longer leaves it stale.
- `package.json` version now matches `manifest.json` (both 0.1.2); READMEs updated to describe the status bar and document the `<ponytail>` tag syntax.

## 0.1.1 - 2026-12-30

### Fixed

- Recognise tag-wrapped ponytail commands such as `<ponytail> ultra` and `<ponytail>ultra</ponytail>` (`lite` / `off` / `status` / `default <mode>` / `review` and bare `<ponytail>`), matching `/ponytail` semantics; previously these messages bypassed the plugin so the model replied conversationally without switching modes.
- Status bar now shows the effective level of the last active thread instead of the static default level, refreshes immediately after `set` / `set-default` / `deactivate` and on every `chat.message.willSend` and `chat.system.transform`, and the `status` command resolves the thread's effective level (passed `threadId` or last active thread).

## 0.1.0 — 2026-12-30

### Added

- Per-thread ponytail levels (`off` / `lite` / `full` / `ultra`) stored under `threads/<threadId>.mode`, with the legacy single `mode` file read as a fallback.
- Default mode configuration isolated from Codex/Pi state: `PONYTAIL_DEFAULT_MODE` env → plugin `config.json` → `full`.
- Full command parity with upstream ponytail 5.4.0: `/ponytail status`, `/ponytail default <mode>`, bare `/ponytail` (report when active, restore default or `full` when off), `/ponytail <mode>`, and `stop ponytail` / `normal mode`.
- Six skill slash aliases (`/ponytail-review`, `/ponytail-audit`, `/ponytail-debt`, `/ponytail-gain`, `/ponytail-help`, `/ponytail-task-to-pr`) rewritten into instructions for the model to invoke the matching skill.
- Vendored the remaining six skills and `skills/plugin.json`; activation syncs all seven skills into Alma's personal skills directory using an ownership marker (`.alma-ponytail-managed`). Unmanaged same-named directories are never overwritten and are reported in status/logs.
- `Task` subagent rule injection via `tool.willExecute` (appends current thread rules to `prompt`, skips when `PONYTAIL MODE ACTIVE` is present).
- Status bar item showing the default level and toast notifications on level changes (when available).
- English `README.md`, Chinese `README.zh-CN.md`, unit tests for the new semantics, and CI.

### Notes

- Task subagents were verified empirically not to receive plugin `chat.system.transform`; rule injection happens at tool execution time.
