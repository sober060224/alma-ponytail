# ADR 0002: Isolate default-mode configuration from Codex/Pi ponytail state

## Status
Accepted

## Context
Upstream `ponytail-config.js` resolves its default-mode file in the shared `%APPDATA%\ponytail` directory and its mode flag environment variables. Reading or writing that location couples this Alma plugin's behaviour to Codex/Pi installations and to machine-wide environment variables in ways an Alma user cannot see from the plugin.

## Decision
Store default mode in `config.json` inside the plugin's own storage directory (`context.storagePath`) and store thread flags under `threads/<safeThreadKey>.mode` (characters outside `[a-zA-Z0-9_.-]` replaced with `_`) within the same directory. Precedence for Default Mode is `PONYTAIL_DEFAULT_MODE` (explicit environment override), then this plugin's `config.json`, then `full`. Per-thread flags take precedence over a legacy global `mode` flag file, which is only read as a fallback, and `off` is written as a literal flag rather than deleting the file. The upstream config helper is reused only for reading/writing mode flag files, never for its config-directory resolution.

## Consequences
- Setting a default from Alma never mutates Codex/Pi configuration.
- Users who also run upstream ponytail must set defaults separately per tool.
- An explicit `PONYTAIL_DEFAULT_MODE` still wins over `config.json`, so status output always reports the resolution source.