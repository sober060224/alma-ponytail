import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activate } from '../main';

const repoRoot = path.resolve(import.meta.dir, '..');
const HEADER = '[Message sent-at: 2026-12-30 16:44:42 Wed (Asia/Shanghai, UTC+08:00)]\n';

const dirs: string[] = [];
function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alma-ponytail-plugin-'));
    dirs.push(dir);
    return dir;
}
afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

function mockContext(storagePath: string) {
    const handlers: Record<string, Array<(input: any, output: any) => any>> = {};
    const commands: Record<string, any> = {};
    const logs: string[] = [];
    const ctx = {
        extensionPath: repoRoot,
        storagePath,
        logger: {
            info: (m: string) => logs.push('info: ' + m),
            warn: (m: string) => logs.push('warn: ' + m),
            error: (m: string) => logs.push('error: ' + m),
            debug: () => {},
        },
        events: {
            on(name: string, fn: (input: any, output: any) => any) {
                (handlers[name] ??= []).push(fn);
                return { dispose() { handlers[name] = handlers[name].filter((h) => h !== fn); } };
            },
        },
        commands: {
            register(id: string, def: any) {
                commands[id] = def;
                return { dispose() { delete commands[id]; } };
            },
        },
    };
    return { ctx, handlers, commands, logs };
}

async function fire(handlers: Record<string, any[]>, name: string, input: any, output: any = {}) {
    for (const h of handlers[name] || []) await h(input, output);
    return output;
}

describe('alma-ponytail plugin', () => {
    test('command switch + system prompt injection end to end', async () => {
        const dir = tempDir();
        const { ctx, handlers, commands } = mockContext(dir);
        const plugin = await activate(ctx);

        // Default level is full.
        let out: any = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(out.systemPrompt.startsWith('BASE\n\nPONYTAIL MODE ACTIVE — level: full')).toBe(true);

        // /ponytail lite switches the level and rewrites the message.
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '/ponytail lite' });
        expect(out.content).toBe('PONYTAIL MODE CHANGED — level: lite');
        expect(fs.readFileSync(path.join(dir, 'mode'), 'utf8')).toBe('lite');

        out = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(out.systemPrompt).toContain('PONYTAIL MODE ACTIVE — level: lite');
        expect(out.systemPrompt).toContain('| **lite** |');
        expect(out.systemPrompt).not.toContain('| **ultra** |');

        // Ordinary messages are left alone.
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + 'fix the bug' });
        expect(out.content).toBeUndefined();

        // "stop ponytail" turns it off; nothing is injected afterwards.
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + 'stop ponytail' });
        expect(out.content).toBe('PONYTAIL MODE OFF');
        out = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(out.systemPrompt).toBeUndefined();

        // status command reports the current level and last events.
        const status = await commands.status.handler();
        expect(status.mode).toBe('off');
        expect(status.lastInject.injected).toBe(false);
        expect(status.lastModeChange.feedback).toBe('PONYTAIL MODE OFF');

        // dispose removes every hook and command.
        plugin.dispose();
        expect(Object.keys(commands)).toHaveLength(0);
        expect(Object.values(handlers).every((list) => list.length === 0)).toBe(true);
    });

    test('bare /ponytail reports the active level without changing it', async () => {
        const dir = tempDir();
        const { ctx, handlers } = mockContext(dir);
        await activate(ctx);
        const out: any = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '/ponytail' });
        expect(out.content).toBe('PONYTAIL MODE ACTIVE — level: full');
        expect(fs.existsSync(path.join(dir, 'mode'))).toBe(false);
    });
});
