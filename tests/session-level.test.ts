import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activate } from '../main';
import { createModeStore } from '../src/mode-store';
import { readDefaultMode, writeDefaultModeFile } from '../src/config';
import { parsePonytailCommand } from '../src/command-parser';

const repoRoot = path.resolve(import.meta.dir, '..');
const ptConfig = require('../vendor/ponytail/hooks/ponytail-config.js');

const dirs: string[] = [];
function tempDir() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-sess-'));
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
    const logs: string[] = [];
    const ctx: any = {
        extensionPath: repoRoot,
        storagePath,
        logger: { info(m: string) { logs.push(m); }, warn(m: string) { logs.push('warn: ' + m); }, error(m: string) { logs.push('err: ' + m); } },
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
                return { dispose() {} };
            },
        },
    };
    const emitSettings = (key: string, newValue: unknown) => {
        const oldValue = data[key];
        data[key] = newValue;
        for (const fn of settingsListeners) fn({ key, oldValue, newValue });
    };
    return { ctx, handlers, commands, bar, data, emitSettings, logs };
}
async function fire(handlers: Record<string, any[]>, name: string, input: any) {
    const out: any = {};
    for (const h of handlers[name] || []) await h(input, out);
    return out;
}

describe('Ticket #6: parser semantics', () => {
    test('tolerates extra words, case/spacing and tag forms including reset', () => {
        expect(parsePonytailCommand('/ponytail ultra extra words')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('  /PONYTAIL   Reset  ')).toEqual({ kind: 'reset' });
        expect(parsePonytailCommand('<ponytail>reset</ponytail>')).toEqual({ kind: 'reset' });
        expect(parsePonytailCommand('<ponytail> ultra</ponytail>')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('<ponytail> default lite</ponytail>')).toEqual({ kind: 'set-default', mode: 'lite' });
    });
    test('review rejected in mode and default forms; band unsupported; bare default no-op', () => {
        for (const input of ['/ponytail review', '/ponytail default review', '/ponytail default review extra']) {
            const cmd = parsePonytailCommand(input) as any;
            expect(cmd.kind).toBe('invalid');
        }
        const band = parsePonytailCommand('/ponytail band on') as any;
        expect(band.kind).toBe('band-unsupported');
        expect(parsePonytailCommand('/ponytail default')).toEqual({ kind: 'invalid', input: 'default' });
    });
    test('punctuation-tolerant deactivation, exact phrase match, confirmation never re-triggers', () => {
        for (const s of ['Stop Ponytail.', 'normal mode!', 'STOP PONYTAIL。', 'normal mode！', '  stop ponytail ?. ']) {
            expect(parsePonytailCommand(s)).toEqual({ kind: 'deactivate' });
        }
        for (const s of ['please stop ponytail', 'stop ponytail now', 'normal mode please']) {
            expect(parsePonytailCommand(s)).toBeNull();
        }
    });
});

describe('Ticket #6: mode store & precedence', () => {
    test('legacy mode ignored at runtime when config defaultMode=ultra, migrated once when config lacks defaultMode', () => {
        const dir = tempDir();
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ defaultMode: 'ultra' }));
        fs.writeFileSync(path.join(dir, 'mode'), 'off');
        const store = createModeStore(dir, ptConfig);
        expect(store.effective('t1')).toBe('ultra');
        expect(store.getDefaultMode()).toBe('ultra');

        const dir2 = tempDir();
        fs.writeFileSync(path.join(dir2, 'mode'), 'off');
        const store2 = createModeStore(dir2, ptConfig);
        expect(JSON.parse(fs.readFileSync(path.join(dir2, 'config.json'), 'utf8')).defaultMode).toBe('off');
        expect(store2.effective('t1')).toBe('off');
        // Later legacy edits are ignored; config is now populated.
        fs.writeFileSync(path.join(dir2, 'mode'), 'ultra');
        expect(store2.effective('t1')).toBe('off');
        expect(readDefaultMode(dir2).mode).toBe('off');
    });

    test('reset removes override file, is idempotent, and thread follows later default changes', () => {
        const dir = tempDir();
        writeDefaultModeFile(dir, 'ultra');
        const store = createModeStore(dir, ptConfig);
        store.write('lite', 'A');
        store.reset('A');
        expect(fs.existsSync(path.join(dir, 'threads', 'A.mode'))).toBe(false);
        store.reset('A');
        expect(store.effective('A')).toBe('ultra');
        writeDefaultModeFile(dir, 'off');
        expect(store.effective('A')).toBe('off');
        expect(store.read('A')).toBeNull();
    });

    test('null/empty thread id never creates __default__.mode', () => {
        const dir = tempDir();
        const store = createModeStore(dir, ptConfig);
        store.write('ultra', null);
        store.write('lite', '');
        expect(fs.existsSync(path.join(dir, 'threads', '__default__.mode'))).toBe(false);
    });

    test('writeDefaultModeFile is atomic and refuses invalid/non-object JSON and hardlinks intact without temp residue', () => {
        const dir = tempDir();
        const cfg = path.join(dir, 'config.json');
        fs.writeFileSync(cfg, '{"other":1}\n');
        writeDefaultModeFile(dir, 'lite');
        expect(JSON.parse(fs.readFileSync(cfg, 'utf8'))).toEqual({ other: 1, defaultMode: 'lite' });
        expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);

        for (const bad of ['{not json', '[1,2]', '"str"', 'null']) {
            fs.writeFileSync(cfg, bad);
            expect(() => writeDefaultModeFile(dir, 'ultra')).toThrow();
            expect(fs.readFileSync(cfg, 'utf8')).toBe(bad);
            expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
        }

        fs.writeFileSync(cfg, '{"defaultMode":"full"}');
        const link = path.join(dir, 'hard.json');
        fs.linkSync(cfg, link);
        expect(() => writeDefaultModeFile(dir, 'ultra')).toThrow();
        expect(fs.readFileSync(cfg, 'utf8')).toBe('{"defaultMode":"full"}');
        expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
        fs.unlinkSync(link);

        const real = path.join(dir, 'real.json');
        fs.writeFileSync(real, '{"defaultMode":"full"}');
        fs.unlinkSync(cfg);
        try {
            fs.symlinkSync(real, cfg);
            expect(() => writeDefaultModeFile(dir, 'ultra')).toThrow();
            expect(fs.readFileSync(real, 'utf8')).toBe('{"defaultMode":"full"}');
        } catch (err: any) {
            if (err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err;
        }
        expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
    });
});

describe('Ticket #6: plugin session semantics and settings sync', () => {
    test('startup syncs settings from config, never overwrites config from settings, and self-sync does not write back', async () => {
        const dir = tempDir();
        writeDefaultModeFile(dir, 'ultra');
        const m = mockContext(dir, { defaultMode: 'lite' });
        await activate(m.ctx, { skillsDir: tempDir() });
        await new Promise((r) => setTimeout(r, 10));
        expect(m.data.defaultMode).toBe('ultra');
        expect(readDefaultMode(dir).mode).toBe('ultra');

        // Plugin-initiated settings update must not rewrite config.json.
        const before = fs.statSync(path.join(dir, 'config.json')).mtimeMs;
        await m.ctx.settings.update('defaultMode', 'ultra');
        expect(fs.statSync(path.join(dir, 'config.json')).mtimeMs).toBe(before);

        // User-initiated settings edit writes back to config.json, never legacy mode.
        m.emitSettings('defaultMode', 'lite');
        expect(readDefaultMode(dir).mode).toBe('lite');
        expect(fs.existsSync(path.join(dir, 'mode'))).toBe(false);
    });

    test('default changes only config; locked thread keeps level, unset follows; reset restores following', async () => {
        const dir = tempDir();
        fs.writeFileSync(path.join(dir, 'mode'), 'off'); // legacy stays untouched at 'off'
        writeDefaultModeFile(dir, 'ultra');
        const m = mockContext(dir);
        await activate(m.ctx, { skillsDir: tempDir() });

        await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail lite' });
        let out = await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail default full' });
        expect(out.content).toContain('full');
        expect(out.content).toMatch(/lite/); // distinguishes current thread effective level
        expect(fs.readFileSync(path.join(dir, 'mode'), 'utf8')).toBe('off');
        expect((await m.commands.status.handler({ threadId: 'A' })).mode).toBe('lite');
        expect((await m.commands.status.handler({ threadId: 'B' })).mode).toBe('full');
        expect(fs.existsSync(path.join(dir, 'threads', 'B.mode'))).toBe(false);

        out = await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail default review' });
        expect(out.content).toContain('/ponytail-review');
        expect(readDefaultMode(dir).mode).toBe('full');

        out = await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail band on' });
        expect(out.content.toLowerCase()).toContain('claude code');
        expect(fs.existsSync(path.join(dir, 'threads', 'A.mode'))).toBe(true);
        expect((await m.commands.status.handler({ threadId: 'A' })).mode).toBe('lite');

        // reset is idempotent and thread follows later default changes.
        await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail reset' });
        expect(fs.existsSync(path.join(dir, 'threads', 'A.mode'))).toBe(false);
        await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail reset' });
        await fire(m.handlers, 'chat.message.willSend', { threadId: 'B', content: '/ponytail default off' });
        expect((await m.commands.status.handler({ threadId: 'A' })).mode).toBe('off');
        expect(m.data.defaultMode).toBe('off');
        expect(fs.readFileSync(path.join(dir, 'mode'), 'utf8')).toBe('off');
    });

    test('best-effort settings sync failure is logged and does not affect default effectiveness', async () => {
        const dir = tempDir();
        const m = mockContext(dir);
        m.ctx.settings.update = async () => { throw new Error('settings locked'); };
        await activate(m.ctx, { skillsDir: tempDir() });
        await fire(m.handlers, 'chat.message.willSend', { threadId: 't1', content: '/ponytail default ultra' });
        expect(readDefaultMode(dir).mode).toBe('ultra');
        expect((await m.commands.status.handler({ threadId: 't2' })).mode).toBe('ultra');
        expect(m.logs.some((l) => l.startsWith('warn:'))).toBe(true);
    });

    test('confirmation prompt after deactivation does not re-trigger deactivation', async () => {
        const dir = tempDir();
        const m = mockContext(dir);
        await activate(m.ctx, { skillsDir: tempDir() });
        const out = await fire(m.handlers, 'chat.message.willSend', { threadId: 't1', content: 'Stop Ponytail.' });
        expect(out.content).toBeTruthy();
        expect(parsePonytailCommand(out.content)).toBeNull();
        expect(out.content.toLowerCase()).not.toContain('stop ponytail');
        expect(out.content.toLowerCase()).not.toContain('normal mode');
    });

    test('missing thread id falls back to last active thread without creating __default__.mode', async () => {
        const dir = tempDir();
        const m = mockContext(dir);
        await activate(m.ctx, { skillsDir: tempDir() });
        await fire(m.handlers, 'chat.message.willSend', { threadId: 't-real', content: '/ponytail lite' });
        await fire(m.handlers, 'chat.message.willSend', { threadId: '', content: '/ponytail ultra' });
        expect((await m.commands.status.handler({ threadId: 't-real' })).mode).toBe('ultra');
        expect(fs.existsSync(path.join(dir, 'threads', '__default__.mode'))).toBe(false);
    });
});

describe('Ticket #6 extra acceptance coverage', () => {
    test('/ponytail review reply points at /ponytail-review and changes no state', async () => {
        const dir = tempDir();
        const m = mockContext(dir);
        await activate(m.ctx, { skillsDir: tempDir() });
        await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail lite' });
        for (const cmd of ['/ponytail review', '/ponytail default review']) {
            const out = await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: cmd });
            expect(out.content).toContain('/ponytail-review');
        }
        expect((await m.commands.status.handler({ threadId: 'A' })).mode).toBe('lite');
    });
    test('plain level switching stays isolated between threads and default with no mode is a no-op with hint', async () => {
        const dir = tempDir();
        const m = mockContext(dir);
        await activate(m.ctx, { skillsDir: tempDir() });
        await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail lite' });
        await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail ultra' });
        expect((await m.commands.status.handler({ threadId: 'B' })).mode).toBe('full');
        const out = await fire(m.handlers, 'chat.message.willSend', { threadId: 'A', content: '/ponytail default' });
        expect(out.content).toContain('Usage: /ponytail default');
        expect(readDefaultMode(dir).source).toBe('fallback');
    });
    test('PONYTAIL_DEFAULT_MODE env beats config.json when no thread override', () => {
        const dir = tempDir();
        writeDefaultModeFile(dir, 'ultra');
        process.env.PONYTAIL_DEFAULT_MODE = 'lite';
        const store = createModeStore(dir, ptConfig);
        expect(store.effective('unset')).toBe('lite');
        store.write('off', 'locked');
        expect(store.effective('locked')).toBe('off');
    });
});
