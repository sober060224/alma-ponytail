import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { extractUserPrompt, parsePonytailCommand } from './src/command-parser';
import { createModeStore } from './src/mode-store';
import { buildSystemPromptAppend } from './src/prompt-injector';
import { buildStatus, readJsonSafe } from './src/status';

// context.storagePath is Alma's per-plugin storage dir; the fallback keeps the same layout
// as the earlier combined plugin when a host does not provide it.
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

export async function activate(context: any) {
    const extensionPath: string = context.extensionPath;
    // Vendored modules are loaded at runtime from the plugin directory, so the path
    // must be absolute (the bundler does not rewrite dynamic require calls).
    const require = createRequire(path.join(extensionPath, 'package.json'));
    const hooksDir = path.join(extensionPath, 'vendor', 'ponytail', 'hooks');
    const ptConfig = require(path.join(hooksDir, 'ponytail-config.js'));
    const ptInstructions = require(path.join(hooksDir, 'ponytail-instructions.js'));

    const stateDir = resolveStateDir(context);
    const store = createModeStore(stateDir, ptConfig);
    const lastInjectFile = path.join(stateDir, 'last-system-inject.json');
    const lastModeFile = path.join(stateDir, 'last-mode-change.json');
    const disposables: Array<{ dispose(): void }> = [];

    disposables.push(context.events.on('chat.message.willSend', async (input: any, output: any) => {
        try {
            const prompt = extractUserPrompt(input?.content || '');
            const command = parsePonytailCommand(prompt);
            if (!command) return;

            let header: string;
            if (command.kind === 'set') {
                store.write(command.mode);
                header = command.mode === 'off' ? 'PONYTAIL MODE OFF' : 'PONYTAIL MODE CHANGED — level: ' + command.mode;
            } else if (command.kind === 'report') {
                header = 'PONYTAIL MODE ACTIVE — level: ' + store.effective();
            } else {
                store.write('off');
                header = 'PONYTAIL MODE OFF';
            }

            // Replace the command text so the model only sees the short confirmation.
            output.content = header;
            context.logger.info('ponytail: ' + header);
            writeJson(lastModeFile, {
                mode: store.effective(),
                feedback: header,
                threadId: input?.threadId || null,
                prompt: prompt.slice(0, 200),
            });
        } catch (err: any) {
            context.logger.error('ponytail: failed to handle command: ' + (err?.message || String(err)));
        }
    }));

    disposables.push(context.events.on('chat.system.transform', async (input: any, output: any) => {
        const mode = store.effective();
        try {
            const rules = buildSystemPromptAppend(ptInstructions, mode);
            if (!rules) {
                writeJson(lastInjectFile, { mode, injected: false, threadId: input?.threadId || null });
                return;
            }
            output.systemPrompt = String(input?.systemPrompt || '') + '\n\n' + rules;
            writeJson(lastInjectFile, {
                mode,
                injected: true,
                ruleLength: rules.length,
                head: rules.slice(0, 60),
                threadId: input?.threadId || null,
                systemPromptLength: output.systemPrompt.length,
            });
        } catch (err: any) {
            // Fail-open: never block a reply because rule injection failed.
            context.logger.error('ponytail: rule injection failed: ' + (err?.message || String(err)));
        }
    }));

    disposables.push(context.commands.register('status', {
        title: 'Ponytail status',
        handler: async () => buildStatus(store.effective(), readJsonSafe(lastInjectFile), readJsonSafe(lastModeFile)),
    }));

    return {
        dispose() {
            for (const d of disposables) {
                try { d.dispose(); } catch { /* already disposed */ }
            }
        },
    };
}
