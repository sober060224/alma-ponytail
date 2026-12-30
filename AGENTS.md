# AGENTS.md

Engineering guide for contributors and coding agents working on `alma-ponytail`.

## Commands

- Install dev dependencies: `bun install`
- Run unit tests: `bun run test` (runs `bun test tests`, covering `tests/*.test.ts`)
- Build bundle: `bun run build` (runs `bun build main.ts --target node --format esm --external electron --external zod --outfile dist/main.mjs`)
- Run `bun run test` and `bun run build` locally on Windows before pushing. Do not replace `bun run test` with bare `bun test`.

## Release and version sync

Keep these three versions identical at release time:

1. `manifest.json` `version`
2. `package.json` `version` (easy to forget — it previously lagged at `0.1.0`)
3. Release tag `v<version>` (CI enforces all three on `refs/tags/v*` pushes, and checks `manifest.json === package.json` on every run)

CI (`.github/workflows/ci.yml`) runs version check, `bun run test`, and `bun run build` on both `ubuntu-latest` and `windows-latest` for pushes to `main`, tags `v*`, and pull requests. Releases use Conventional Commits on `main` and an annotated tag after CI passes on the target commit. Do not force-push `main`.

## Architecture

- Entry point: `main.ts` (`activate(context, options?)`), bundling to `dist/main.mjs`. Vendored CommonJS modules are loaded at runtime via `createRequire` from `context.extensionPath/vendor/ponytail`, so `vendor/` must ship unbundled.
- `src/command-parser.ts`: parses `/ponytail` commands and `<ponytail>` tags, rewrites skill aliases into Skill-invocation instructions, and provides `buildTaskPromptWithRules` (skips prompts already containing `PONYTAIL MODE ACTIVE`).
- `src/config.ts`: default-mode resolution with precedence `PONYTAIL_DEFAULT_MODE` env > plugin `config.json` (`context.storagePath/config.json`) > `full`. Never reads Codex/Pi's shared `%APPDATA%\ponytail` config.
- `src/mode-store.ts`: thread-scoped mode flags in `threads/<safeThreadKey>.mode` under the plugin state dir (`off` is written literally, never deleted). Legacy global `mode` file is read as fallback. `off` is distinct from deleting state.
- `src/prompt-injector.ts` + `src/status.ts`: builds per-mode system prompt rules (fail-open on error or `off`) and status text/status bar output.
- `src/skills-sync.ts`: on activation copies the 7 skills from `vendor/ponytail/skills/` into `~/.config/alma/skills/` (overridable via `ALMA_SKILLS_DIR` or `options.skillsDir`). Directories containing the `.alma-ponytail-managed` marker are refreshed; same-named directories **without** the marker are never overwritten (skipped, warned, and reported in status).
- `vendor/ponytail/`: vendored upstream ponytail 5.4.0 files (hooks and SKILL.md). Do not edit vendored files to change plugin behaviour — adapt in `src/` or `main.ts`.
- Subagent injection: `chat.system.transform` does not reach Task subagents, so `tool.willExecute` on `Task` appends the parent thread's rules to `args.prompt` when rules exist and `PONYTAIL MODE ACTIVE` is absent.

## Parallel tickets and merges

- Assign one file to one ticket wherever possible to avoid cross-ticket conflicts.
- If README or CHANGELOG must be shared across parallel tickets, pre-partition sections (or entries) per ticket before dispatch.
- After merging ticket branches, verify programmatically that every ticket's expected marker strings are present and all removed strings are absent, then run `bun run test` and `bun run build`.
