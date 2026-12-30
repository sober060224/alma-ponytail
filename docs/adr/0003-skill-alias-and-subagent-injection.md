# ADR 0003: Rewrite skill aliases into model instructions and inject rules into Task prompts

## Status
Accepted

## Context
Alma's `chat.message.willSend` hook cannot cancel a turn or natively register slash commands, and Task subagents do not receive `chat.system.transform` injections from plugins. Executing skill bodies or review logic inside the hook would mix plugin orchestration with model behaviour and drift from upstream prompt semantics.

## Decision
Rewrite recognised skill-alias messages into a short instruction telling the model to invoke the same-named Skill with the user's extra arguments, and let the turn run one round through the model. Because subagents run inside tool execution rather than the main chat pipeline, append the current thread's Ponytail rules to the `Task` tool's `prompt` argument (skipping when `PONYTAIL MODE ACTIVE` is already present).

## Consequences
- Skill handling stays aligned with upstream SKILL.md text without duplicating skill logic in TypeScript.
- Alias messages consume one model round and are not native host slash commands.
- Subagent behaviour follows the parent thread's Mode as of tool execution time.