import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parsePonytailCommand, extractPromptText, buildSkillAliasInstruction, buildTaskPromptWithRules, matchesSubagentMatcher } from './src/command-parser';
import { createModeStore } from './src/mode-store';
import { buildSystemPromptAppend, START_MARKER, END_MARKER, stripPonytailBlock } from './src/prompt-injector';
import { buildStatus, formatModeStatusReport, formatStatusBar, readJsonSafe } from './src/status';
import { DEFAULT_MODE, getHideStatus, getQuietStartup, isRuntimeMode, readConfigObject, readDefaultMode, resolveAlmaSkillsDir, writeDefaultModeFile } from './src/config';
import { syncSkills } from './src/skills-sync';
import { createMapService } from './src/map-builder';

function resolveStateDir(context: any): string {
    if (typeof context.storagePath === 'string' && context.storagePath) return context.storagePath;
    return path.join(os.homedir(), '.config', 'alma', 'ponytail');
}

function writeJson(file: string, data: any) {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ ...data, at: new Date().toISOString() }, null, 2), 'utf8');
    } catch { /* evidence logging is best effort */ }
}

function notify(context: any, message: string, type: 'info' | 'warning' | 'error' = 'info') {
    try {
        context.ui?.showNotification?.(message, { type, duration: 4000 });
    } catch {
        // Notifications are optional UX sugar.
    }
}

// Background (non-command) toasts are silenced by quietStartup/quiet; errors always show.
function notifyBackground(context: any, stateDir: string, message: string, type: 'info' | 'warning' | 'error' = 'info') {
    if (type !== 'error' && getQuietStartup(stateDir)) return;
    notify(context, message, type);
}

export async function activate(context: any, options?: { skillsDir?: string; mapService?: ReturnType<typeof createMapService> }) {
    const extensionPath: string = context.extensionPath;
    // Vendored modules are loaded at runtime from the plugin directory, so the path
    // must be absolute (the bundler does not rewrite dynamic require calls).
    const require = createRequire(path.join(extensionPath, 'package.json'));
    const vendorPonytail = path.join(extensionPath, 'vendor', 'ponytail');
    const hooksDir = path.join(vendorPonytail, 'hooks');
    const ptConfig = require(path.join(hooksDir, 'ponytail-config.js'));
    const ptInstructions = require(path.join(hooksDir, 'ponytail-instructions.js'));

    const stateDir = resolveStateDir(context);
    const store = createModeStore(stateDir, ptConfig);
    const lastInjectFile = path.join(stateDir, 'last-system-inject.json');
    const lastModeFile = path.join(stateDir, 'last-mode-change.json');
    const disposables: Array<{ dispose(): void }> = [];
    const mapService = options?.mapService || createMapService();

    // 1. Sync the 7 vendored skills into Alma's personal skills directory (managed-only).
    let skillSyncResult: any = null;
    try {
        skillSyncResult = syncSkills(path.join(vendorPonytail, 'skills'), resolveAlmaSkillsDir(options?.skillsDir), context.logger);
    } catch (err: any) {
        context.logger.error('ponytail: skill sync failed: ' + (err?.message || String(err)));
        skillSyncResult = { error: err?.message || String(err) };
    }
    if (skillSyncResult?.skipped?.length) {
        notifyBackground(context, stateDir, `Ponytail skills skipped (unmanaged directories left untouched): ${skillSyncResult.skipped.length}`, 'warning');
    }

    // 2. Status bar indicator: follows only the activated thread.
    let statusBar: any = null;
    let lastThreadId: string | null = null;
    let activeTid: string | null = null;
    try {
        const current = await Promise.resolve(context.threads?.getActiveThread?.());
        activeTid = normTid(current?.threadId || current?.id);
    } catch { /* host context threads API optional */ }
    // Missing, null, and empty-string thread ids all mean "no thread": fall back to last active thread.
    function normTid(tid?: unknown): string | null { return typeof tid === 'string' && tid ? tid : null; }
    const resolveEffective = (threadId?: unknown): { tid: string | null; level: ReturnType<typeof store.effective> } => {
        const tid = normTid(threadId) || activeTid || lastThreadId;
        return { tid, level: store.effective(tid) };
    };
    const updateStatusBar = (threadId?: string | null) => {
        // Explicit override only used by direct refresh calls; hook callers pass nothing so activeTid wins.
        const { tid, level } = resolveEffective(threadId || null);
        if (tid && !activeTid) lastThreadId = tid;
        if (!statusBar) return;
        try {
            if (getHideStatus(stateDir)) {
                statusBar.text = '';
                statusBar.tooltip = 'Ponytail hidden by setting (level: ' + level + ')';
            } else {
                statusBar.text = formatStatusBar(level);
                const source = store.hasOverride(tid) ? 'thread override' : 'default';
                statusBar.tooltip = 'Ponytail level: ' + level + ' (source: ' + source + ', thread ' + (tid || 'default') + ') | default: ' + store.getDefaultMode();
            }
            statusBar.show();
        } catch (err: any) {
            context.logger.warn('ponytail: status bar update failed: ' + (err?.message || String(err)));
        }
    };
    try {
        if (typeof context.ui?.createStatusBarItem === 'function') {
            statusBar = context.ui.createStatusBarItem({ id: 'ponytail-mode', alignment: 'right', priority: 100 });
            disposables.push(statusBar);
            updateStatusBar();
        }
    } catch (err: any) {
        statusBar = null;
        context.logger.warn('ponytail: status bar unavailable: ' + (err?.message || String(err)));
    }

    // config.json `defaultMode` is the single source of truth. Settings sync from config is
    // one-way at startup; only user-initiated settings edits write back to config.json.
    const syncSettingsTo = (mode: string) => {
        try {
            const update = context.settings?.update;
            if (typeof update === 'function' && context.settings.get('defaultMode', undefined) !== mode) {
                Promise.resolve(update.call(context.settings, 'defaultMode', mode)).catch((err: any) =>
                    context.logger.warn('ponytail: settings.defaultMode sync skipped: ' + (err?.message || String(err))));
            }
        } catch (err: any) {
            context.logger.warn('ponytail: settings.defaultMode sync skipped: ' + (err?.message || String(err)));
        }
    };
    const applyDefaultMode = (mode: ReturnType<typeof readDefaultMode>['mode'], fromSettings = false) => {
        writeDefaultModeFile(stateDir, mode);
        if (!fromSettings) syncSettingsTo(mode);
        updateStatusBar();
    };

    // Extension settings dialog writes context.settings ('defaultMode' in plugin settings).
    try {
        if (typeof context.settings?.onDidChange === 'function') {
            disposables.push(context.settings.onDidChange((evt: any) => {
                if (evt?.key === 'defaultMode' && isRuntimeMode(evt?.newValue)) {
                    // Skip write-back when config.json already holds this value (own sync or no-op).
                    // Compare the raw config.json value (env never participates in this dedup).
                    const rawDefault = readConfigObject(stateDir)?.defaultMode;
                    if ((isRuntimeMode(rawDefault) ? rawDefault : DEFAULT_MODE) === evt.newValue) return;
                    try {
                        applyDefaultMode(evt.newValue, true);
                        context.logger.info('ponytail: default synced from extension settings: ' + evt.newValue);
                    } catch (err: any) {
                        context.logger.warn('ponytail: settings.defaultMode write-back skipped: ' + (err?.message || String(err)));
                    }
                }
            }));
        }
        // Startup: config wins — push config defaultMode into Alma settings, never the reverse.
        syncSettingsTo(readDefaultMode(stateDir).mode);
    } catch (err: any) {
        context.logger.warn('ponytail: settings.onDidChange unavailable: ' + (err?.message || String(err)));
    }

    // 3. User command handling (/ponytail ..., stop ponytail, /ponytail-* aliases).
    disposables.push(context.events.on('chat.message.willSend', async (input: any, output: any) => {
        try {
            const prompt = extractPromptText(input);
            const rawTid = normTid(input?.threadId);
            const threadId = rawTid || activeTid || lastThreadId;
            if (rawTid && !activeTid) lastThreadId = rawTid;
            const currentMode = resolveEffective(threadId).level;
            const command = parsePonytailCommand(prompt, currentMode, store.getDefaultMode());
            if (!command) {
                if (!activeTid || threadId === activeTid) updateStatusBar();
                return;
            }

            let header: string;
            if (command.kind === 'skill-alias') {
                header = buildSkillAliasInstruction(command.skill, command.args);
                context.logger.info(`ponytail: skill alias -> ${command.skill}`);
            } else if (command.kind === 'set') {
                store.write(command.mode, threadId);
                header = command.mode === 'off'
                    ? `PONYTAIL MODE OFF (thread ${threadId || 'default'})`
                    : `PONYTAIL MODE CHANGED — level: ${command.mode}`;
                context.logger.info('ponytail: ' + header);
                notify(context, `Ponytail thread level: ${command.mode}`);
            } else if (command.kind === 'report') {
                header = formatModeStatusReport(currentMode, readDefaultMode(stateDir));
                context.logger.info('ponytail: ' + header);
            } else if (command.kind === 'set-default') {
                try {
                    applyDefaultMode(command.mode);
                    const info = store.effectiveInfo(threadId);
                    header = `PONYTAIL DEFAULT MODE SAVED — global default: ${command.mode}, current thread effective level: ${info.mode} (source: ${info.source})` +
                        (process.env.PONYTAIL_DEFAULT_MODE ? ` (note: PONYTAIL_DEFAULT_MODE=${process.env.PONYTAIL_DEFAULT_MODE} still overrides it)` : '');
                } catch (err: any) {
                    header = `PONYTAIL DEFAULT SAVE FAILED — ${err?.message || String(err)}`;
                }
                context.logger.info('ponytail: ' + header);
                notify(context, header);
            } else if (command.kind === 'reset') {
                store.reset(threadId);
                const info = store.effectiveInfo(threadId);
                header = `PONYTAIL THREAD RESET — following default; current thread effective level: ${info.mode} (source: ${info.source})`;
                context.logger.info('ponytail: ' + header);
                notify(context, header);
            } else if (command.kind === 'band-unsupported') {
                header = 'PONYTAIL BAND UNSUPPORTED — band is Claude Code only. No ponytail level or setting was changed.';
                context.logger.info('ponytail: band unsupported');
            } else if (command.kind === 'deactivate') {
                store.write('off', threadId);
                header = `PONYTAIL MODE OFF (thread ${threadId || 'default'}) — rules disabled for this thread`;
                context.logger.info('ponytail: ' + header);
                notify(context, 'Ponytail turned off for this thread');
            } else {
                if (command.input.toLowerCase().startsWith('default')) {
                    header = command.input.toLowerCase().startsWith('default review')
                        ? 'PONYTAIL INVALID COMMAND — review is not a default level. Use the /ponytail-review skill alias instead.'
                        : `PONYTAIL INVALID COMMAND — "${command.input}". Usage: /ponytail default <off|lite|full|ultra>`;
                } else if (command.input.toLowerCase().startsWith('review')) {
                    header = 'PONYTAIL INVALID COMMAND — review is not a session level. Use the /ponytail-review skill alias instead.';
                } else {
                    header = `PONYTAIL INVALID COMMAND — "${command.input}". Usage: /ponytail [off|lite|full|ultra|status|reset|default <mode>]`;
                }
                context.logger.warn('ponytail: invalid command ' + command.input);
                notify(context, header, 'warning');
            }

            // Replace the command text so the model only sees the short confirmation/instruction.
            // Alma willSend only consumes output.content (it rewrites text parts from output.content).
            output.content = header;
            if (!activeTid) lastThreadId = threadId;
            writeJson(lastModeFile, {
                mode: store.effective(threadId),
                kind: command.kind,
                feedback: header,
                threadId,
                prompt: prompt.slice(0, 200),
            });
            if (!activeTid || threadId === activeTid) updateStatusBar();
        } catch (err: any) {
            context.logger.error('ponytail: failed to handle command: ' + (err?.message || String(err)));
        }
    }));

    // 4. Per-turn system prompt injection (fail-open).
    disposables.push(context.events.on('chat.system.transform', async (input: any, output: any) => {
        const rawPrompt = String(input?.systemPrompt || '');
        // Strip old paired block BEFORE checking off so turning off removes prior injection cleanly.
        const cleaned = stripPonytailBlock(rawPrompt);
        const threadId = normTid(input?.threadId) || activeTid || lastThreadId;
        if (threadId && !activeTid) lastThreadId = threadId;
        const mode = resolveEffective(threadId).level;
        if (!activeTid || threadId === activeTid) updateStatusBar();
        try {
            const rules = mode === 'off' ? null : buildSystemPromptAppend(ptInstructions, mode);
            if (!rules) {
                if (cleaned !== rawPrompt) output.systemPrompt = cleaned;
                writeJson(lastInjectFile, { mode, injected: false, threadId });
                return;
            }
            let text = rules;
            if (mode !== 'off' && process.env.PONYTAIL_MAP !== '0' && threadId) {
                try {
                    // Sync cache lookup only; kick off path resolution + background scan for next turn.
                    void mapService.resolveWorkspacePath(threadId);
                    const map = mapService.getCachedForThread(threadId);
                    if (map) text = text + '\n\n' + map;
                } catch { /* map failure never drops rules */ }
            }
            output.systemPrompt = cleaned + '\n\n' + START_MARKER + '\n' + text + '\n' + END_MARKER;
            writeJson(lastInjectFile, {
                mode,
                injected: true,
                ruleLength: text.length,
                head: text.slice(0, 60),
                threadId,
                systemPromptLength: output.systemPrompt.length,
            });
        } catch (err: any) {
            // Fail-open: never block a reply because rule injection failed.
            context.logger.error('ponytail: rule injection failed: ' + (err?.message || String(err)));
        }
    }));

    // 5. Task subagent guard: tool.willExecute is NOT filtered by isolated/subagent threadId,
    // so ensure Task prompts carry the parent thread's ponytail rules (without duplicating).
    disposables.push(context.events.on('tool.willExecute', (input: any, output: any) => {
        try {
            if (input?.tool !== 'Task') return;
            const threadId = input?.context?.threadId || input?.threadId || null;
            const mode = store.effective(typeof threadId === 'string' ? threadId : null);
            const rules = buildSystemPromptAppend(ptInstructions, mode);
            if (!rules) return;
            if (!matchesSubagentMatcher(process.env.PONYTAIL_SUBAGENT_MATCHER, [input?.args?.subagent_type, input?.args?.agent_id])) return;
            const currentPrompt = String(input?.args?.prompt ?? '');
            const nextPrompt = buildTaskPromptWithRules(currentPrompt, rules);
            if (nextPrompt !== currentPrompt) {
                output.args = { ...(input.args || {}), prompt: nextPrompt };
            }
        } catch (err: any) {
            context.logger.error('ponytail: Task rule append failed: ' + (err?.message || String(err)));
        }
    }));

    // 6. Refresh status bar when switching threads (Alma emits thread.activated with { threadId, ... }).
    disposables.push(context.events.on('thread.activated', (input: any) => {
        try {
            const next = normTid(input?.threadId);
            if (next) { activeTid = next; lastThreadId = next; }
            updateStatusBar();
        } catch { /* best effort */ }
    }));

    disposables.push(context.commands.register('status', {
        title: 'Ponytail status',
        handler: async (args?: any) => {
            const def = readDefaultMode(stateDir);
            const tid = typeof args === 'string' ? args : args?.threadId;
            return buildStatus(
                resolveEffective(tid).level,
                def,
                readJsonSafe(lastInjectFile),
                readJsonSafe(lastModeFile),
                skillSyncResult,
            );
        },
    }));

    return {
        dispose() {
            try { mapService.dispose(); } catch { /* best effort */ }
            for (const d of disposables) {
                try { d.dispose(); } catch { /* already disposed */ }
            }
        },
    };
}
