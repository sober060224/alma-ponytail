# ADR 0001: Write vendored skills into Alma's global personal skills directory with an ownership marker

## Status
Accepted

## Context
Alma loads personal skills only from its global personal skills directory (`~/.config/alma/skills`). Keeping the seven upstream skill files solely inside the plugin folder leaves them undiscoverable to the model. Conversely, overwriting same-named directories that the user or another tool already installed risks destroying user data.

## Decision
On activation, copy the seven vendored skills into Alma's personal skills directory (default `~/.config/alma/skills`, overridable via `ALMA_SKILLS_DIR` or `options.skillsDir`). Each copied directory receives an ownership marker file (`.alma-ponytail-managed`). A directory is refreshed only when the marker is present; a same-named directory without the marker is skipped, left byte-for-byte untouched, logged as a warning, and surfaced in the plugin status output. Tests and callers may pass an alternate destination directory.

## Consequences
- Skills become natively discoverable by Alma's skill loader.
- An existing unmanaged `ponytail-*` folder shadows that skill and the user is told via status/logs rather than silently losing files.
- Uninstalling or disabling the plugin does not automatically delete already-synced skill directories.