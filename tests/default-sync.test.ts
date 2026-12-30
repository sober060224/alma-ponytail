import { formatStatusBar } from '../src/status';
import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activate } from '../main';
import { readDefaultMode } from '../src/config';

const repoRoot = path.resolve(import.meta.dir, '..');
const dirs: string[] = [];

function tempDir() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-defsync-'));
    dirs.push(d);
    return d;
}

afterEach(() => {
    delete process.env.PONYTAIL_DEFAULT_MODE;
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

function mockContext(storagePath: string, initialSettings: Record<string, unknown> = {}) {
    const handlers: Record<string, any[]> = {};
    const commands: Record<string, any> = {};
    const settingsListeners: Array<(e: any) => void> = [];
    const bar = { text: '', tooltip: '', show() {}, dispose() {} };
    const data: Record<string, unknown> = { ...initialSettings };
    const ctx: any = {
        extensionPath: repoRoot,
        storagePath,
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        events: { on(n: string, f: any) { (handlers[n] ??= []).push(f); return { dispose() {} }; } },
        commands: { register(id: string, def: any) { commands[id] = def; return { dispose() {} }; } },
        ui: { createStatusBarItem: () => bar, showNotification() {} },
        settings: {
            get(k: string, def?: unknown) { return data[k] !== undefined ? data[k] : def; },
            async update(k: string, v: unknown) {
                const oldValue = data[k];
                data[k] = v;
                for (const fn of settingsListeners) fn({ key: k, oldValue, newValue: v });
            },
            onDidChange(fn: (e: any) => void) {
                settingsListeners.push(fn);
                return { dispose() { const i = settingsListeners.indexOf(fn); if (i >= 0) settingsListeners.splice(i, 1); } };
            },
        },
    };
    const emitSettings = (key: string, newValue: unknown) => {
        const oldValue = data[key];
        data[key] = newValue;
        for (const fn of settingsListeners) fn({ key, oldValue, newValue });
    };
    return { ctx, handlers, commands, bar, data, emitSettings };
}

async function fire(handlers: Record<string, any[]>, name: string, input: any) {
    const out: any = {};
    for (const h of handlers[name] || []) await h(input, out);
    return out;
}

describe('default mode sync with current effective level', () => {
    test('extension setting defaultMode change overrides legacy mode file and updates injection + status bar', async () => {
        const dir = tempDir();
        // Exact real-machine repro: config.json defaultMode=ultra, legacy global mode=full.
        fs.writeFileSync(path.join(dir, 'mode'), 'full');
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ defaultMode: 'ultra' }));

        const { ctx, handlers, commands, bar, data, emitSettings } = mockContext(dir, {});
        await activate(ctx, { skillsDir: tempDir() });

        expect((await commands.status.handler({ threadId: 't-new' })).mode).toBe('ultra');
        await fire(handlers, 'chat.system.transform', { threadId: 't-new', systemPrompt: 'BASE' });
        expect(bar.text).toBe('○ 🐴 ponytail: 🔥 ULTRA');

        for (const target of ['full', 'off', 'lite', 'ultra'] as const) {
            emitSettings('defaultMode', target);
            const status = await commands.status.handler({ threadId: 't-new' });
            expect(status.mode).toBe(target);
            expect(status.defaultMode).toBe(target);
            expect(bar.text).toBe(target === 'off' ? '○ 🐴 ponytail: OFF' : formatStatusBar(target));
            expect(readDefaultMode(dir).mode).toBe(target);
            expect(data.defaultMode).toBe(target);
            const inj = await fire(handlers, 'chat.system.transform', { threadId: 't-new', systemPrompt: 'BASE' });
            if (target === 'off') expect(inj.systemPrompt).toBeUndefined();
            else expect(inj.systemPrompt).toContain(`level: ${target}`);
        }
    });

    test('plugin startup reconciles extension setting defaultMode into config.json', async () => {
        const dir = tempDir();
        fs.writeFileSync(path.join(dir, 'mode'), 'full');
        const { commands } = mockContext(dir, { defaultMode: 'ultra' });
        const m = mockContext(dir, { defaultMode: 'ultra' });
        await activate(m.ctx, { skillsDir: tempDir() });
        expect((await m.commands.status.handler({ threadId: 't1' })).mode).toBe('ultra');
        expect(readDefaultMode(dir).mode).toBe('ultra');
        void commands;
    });

    test('/ponytail default command updates extension setting too, and preserves explicit thread overrides', async () => {
        const dir = tempDir();
        const { ctx, handlers, commands, data } = mockContext(dir, { defaultMode: 'full' });
        await activate(ctx, { skillsDir: tempDir() });

        // t-exp sets its own lite explicitly; t-plain never set its own level.
        await fire(handlers, 'chat.message.willSend', { threadId: 't-exp', content: '/ponytail lite' });
        await fire(handlers, 'chat.message.willSend', { threadId: 't-plain', content: '/ponytail default ultra' });

        expect(data.defaultMode).toBe('ultra');
        expect((await commands.status.handler({ threadId: 't-plain' })).mode).toBe('ultra');
        expect((await commands.status.handler({ threadId: 't-exp' })).mode).toBe('lite');
        expect(fs.existsSync(path.join(dir, 'mode')) ? fs.readFileSync(path.join(dir, 'mode'), 'utf8') : '').toBe('ultra');
    });

    test('config.json edited externally is picked up immediately (no stale default cache)', async () => {
        const dir = tempDir();
        const { ctx, commands } = mockContext(dir);
        await activate(ctx, { skillsDir: tempDir() });
        expect((await commands.status.handler({ threadId: 't' })).mode).toBe('full');
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ defaultMode: 'off' }));
        expect((await commands.status.handler({ threadId: 't' })).mode).toBe('off');
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ defaultMode: 'ultra' }));
        expect((await commands.status.handler({ threadId: 't' })).mode).toBe('ultra');
    });
});
