# Changelog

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
