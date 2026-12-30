import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parsePonytailCommand, extractPromptText, buildSkillAliasInstruction, buildTaskPromptWithRules } from './src/command-parser';
import { createModeStore } from './src/mode-store';
import { buildSystemPromptAppend } from './src/prompt-injector';
import { buildStatus, formatModeStatusReport, readJsonSafe } from './src/status';
import { readDefaultMode, resolveAlmaSkillsDir, writeDefaultModeFile } from './src/config';
import { syncSkills } from './src/skills-sync';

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

export async function activate(context: any, options?: { skillsDir?: string }) {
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

    // 1. Sync the 7 vendored skills into Alma's personal skills directory (managed-only).
    let skillSyncResult: any = null;
    try {
        skillSyncResult = syncSkills(path.join(vendorPonytail, 'skills'), resolveAlmaSkillsDir(options?.skillsDir), context.logger);
    } catch (err: any) {
        context.logger.error('ponytail: skill sync failed: ' + (err?.message || String(err)));
        skillSyncResult = { error: err?.message || String(err) };
    }

    // 2. Status bar indicator: shows the last active thread's effective level.
    let statusBar: any = null;
    let lastThreadId: string | null = null;
    const updateStatusBar = (threadId?: string | null) => {
        if (threadId !== undefined && threadId !== null) lastThreadId = threadId;
        const tid = threadId === undefined ? lastThreadId : threadId;
        if (!statusBar) return;
        try {
            const level = tid ? store.effective(tid) : store.getDefaultMode();
            statusBar.text = 'Ponytail: ' + level.toUpperCase();
            statusBar.tooltip = tid
                ? 'Ponytail current thread level: ' + level + ' (thread ' + tid + ') | default: ' + store.getDefaultMode()
                : 'Ponytail default level: ' + level;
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

    // 3. User command handling (/ponytail ..., stop ponytail, /ponytail-* aliases).
    disposables.push(context.events.on('chat.message.willSend', async (input: any, output: any) => {
        try {
            const prompt = extractPromptText(input);
            const threadId = typeof input?.threadId === 'string' ? input.threadId : null;
            lastThreadId = threadId || lastThreadId;
            const currentMode = store.effective(threadId);
            const command = parsePonytailCommand(prompt, currentMode, store.getDefaultMode());
            if (!command) {
                updateStatusBar(threadId);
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
                writeDefaultModeFile(stateDir, command.mode);
                header = `PONYTAIL DEFAULT MODE SAVED — default: ${command.mode}` +
                    (process.env.PONYTAIL_DEFAULT_MODE ? ` (note: PONYTAIL_DEFAULT_MODE=${process.env.PONYTAIL_DEFAULT_MODE} still overrides it)` : '');
                context.logger.info('ponytail: default saved ' + command.mode);
                notify(context, `Ponytail default level: ${command.mode}`);
            } else if (command.kind === 'deactivate') {
                store.write('off', threadId);
                header = `PONYTAIL MODE OFF (thread ${threadId || 'default'})`;
                context.logger.info('ponytail: ' + header);
                notify(context, 'Ponytail turned off for this thread');
            } else {
                header = `PONYTAIL INVALID COMMAND — "${command.input}". Usage: /ponytail [off|lite|full|ultra|status|default <mode>]`;
                context.logger.warn('ponytail: invalid command ' + command.input);
                notify(context, header, 'warning');
            }

            // Replace the command text so the model only sees the short confirmation/instruction.
            // Alma willSend only consumes output.content (it rewrites text parts from output.content).
            output.content = header;
            writeJson(lastModeFile, {
                mode: store.effective(threadId),
                kind: command.kind,
                feedback: header,
                threadId,
                prompt: prompt.slice(0, 200),
            });
            updateStatusBar(threadId);
        } catch (err: any) {
            context.logger.error('ponytail: failed to handle command: ' + (err?.message || String(err)));
        }
    }));

    // 4. Per-turn system prompt injection (fail-open).
    disposables.push(context.events.on('chat.system.transform', async (input: any, output: any) => {
        const threadId = typeof input?.threadId === 'string' ? input.threadId : null;
        lastThreadId = threadId || lastThreadId;
        const mode = store.effective(threadId);
        updateStatusBar(threadId);
        try {
            const rules = buildSystemPromptAppend(ptInstructions, mode);
            if (!rules) {
                writeJson(lastInjectFile, { mode, injected: false, threadId });
                return;
            }
            output.systemPrompt = String(input?.systemPrompt || '') + '\n\n' + rules;
            writeJson(lastInjectFile, {
                mode,
                injected: true,
                ruleLength: rules.length,
                head: rules.slice(0, 60),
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
            const currentPrompt = String(input?.args?.prompt ?? '');
            const nextPrompt = buildTaskPromptWithRules(currentPrompt, rules);
            if (nextPrompt !== currentPrompt) {
                output.args = { ...(input.args || {}), prompt: nextPrompt };
            }
        } catch (err: any) {
            context.logger.error('ponytail: Task rule append failed: ' + (err?.message || String(err)));
        }
    }));

    disposables.push(context.commands.register('status', {
        title: 'Ponytail status',
        handler: async (args?: any) => {
            const def = readDefaultMode(stateDir);
            const tid = typeof args === 'string' ? args : (args && typeof args.threadId === 'string' ? args.threadId : lastThreadId);
            return buildStatus(
                store.effective(tid),
                def,
                readJsonSafe(lastInjectFile),
                readJsonSafe(lastModeFile),
                skillSyncResult,
            );
        },
    }));

    return {
        dispose() {
            for (const d of disposables) {
                try { d.dispose(); } catch { /* already disposed */ }
            }
        },
    };
}
