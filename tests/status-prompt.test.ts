import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activate } from '../main';
import { formatStatusBar } from '../src/status';
import { getHideStatus, getQuietStartup } from '../src/config';
import { START_MARKER, END_MARKER, stripPonytailBlock } from '../src/prompt-injector';

const repoRoot = path.resolve(import.meta.dir, '..');
const dirs: string[] = [];
let skillsDir = '';
const envKeys = ['PONYTAIL_HIDE_STATUS', 'PONYTAIL_QUIET_STARTUP', 'PONYTAIL_DEFAULT_MODE'];
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
    skillsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-status-skills-'));
    for (const k of envKeys) { savedEnv[k] = process.env[k]; delete process.env[k]; }
});
afterEach(() => {
    for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
    }
    fs.rmSync(skillsDir, { recursive: true, force: true });
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});
function tempDir() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-status-'));
    dirs.push(d);
    return d;
}

function mockContext(storagePath: string) {
    const handlers: Record<string, any[]> = {};
    const commands: Record<string, any> = {};
    const notes: string[] = [];
    const bar = { text: '', tooltip: '', shown: false, show() { this.shown = true; }, dispose() {} };
    const ctx: any = {
        extensionPath: repoRoot,
        storagePath,
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        events: { on(n: string, f: any) { (handlers[n] ??= []).push(f); return { dispose() {} }; } },
        commands: { register(id: string, def: any) { commands[id] = def; return { dispose() {} }; } },
        ui: { createStatusBarItem: () => bar, showNotification: (m: string) => { notes.push(m); } },
    };
    return { ctx, handlers, commands, notes, bar };
}
async function fire(handlers: Record<string, any[]>, name: string, input: any) {
    const out: any = {};
    for (const h of handlers[name] || []) await h(input, out);
    return out;
}

describe('formatStatusBar', () => {
    test('renders icon + ponytail label for every mode', () => {
        expect(formatStatusBar('lite')).toBe('○ 🐴 ponytail: 🌿 LITE');
        expect(formatStatusBar('full')).toBe('○ 🐴 ponytail: ⚡ FULL');
        expect(formatStatusBar('ultra')).toBe('○ 🐴 ponytail: 🔥 ULTRA');
        expect(formatStatusBar('off')).toBe('○ 🐴 ponytail: OFF');
        for (const m of ['lite', 'full', 'ultra']) expect(formatStatusBar(m)).toContain('ponytail:');
    });
});

describe('hideStatus / quietStartup truthiness', () => {
    test('env truthiness matrix takes priority over config', () => {
        const dir = tempDir();
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ hideStatus: true, quietStartup: true }));
        for (const v of ['', '0', 'false', 'no', 'FALSE', ' No ']) {
            process.env.PONYTAIL_HIDE_STATUS = v;
            process.env.PONYTAIL_QUIET_STARTUP = v;
            expect(getHideStatus(dir)).toBe(false);
            expect(getQuietStartup(dir)).toBe(false);
        }
        for (const v of ['1', 'true', 'yes', 'on']) {
            process.env.PONYTAIL_HIDE_STATUS = v;
            process.env.PONYTAIL_QUIET_STARTUP = v;
            expect(getHideStatus(dir)).toBe(true);
            expect(getQuietStartup(dir)).toBe(true);
        }
        delete process.env.PONYTAIL_QUIET_STARTUP;
        // false env overrides true config; unset env falls back to config === true
        process.env.PONYTAIL_HIDE_STATUS = 'false';
        expect(getHideStatus(dir)).toBe(false);
        delete process.env.PONYTAIL_HIDE_STATUS;
        expect(getHideStatus(dir)).toBe(true);
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ hideStatus: 'true', quietStartup: 1 }));
        expect(getHideStatus(dir)).toBe(false);
        expect(getQuietStartup(dir)).toBe(false);
    });

    test('config read failure falls back to false', () => {
        const dir = tempDir();
        fs.writeFileSync(path.join(dir, 'config.json'), '{broken json');
        expect(getHideStatus(dir)).toBe(false);
        expect(getQuietStartup(dir)).toBe(false);
        expect(getHideStatus(path.join(dir, 'missing'))).toBe(false);
    });
});

describe('paired-marker prompt stripping', () => {
    test('stripPonytailBlock removes only paired region and keeps user text verbatim', () => {
        const userText = 'User prompt mentions PONYTAIL MODE ACTIVE — level: ultra verbatim';
        const block = `${START_MARKER}\nPONYTAIL MODE ACTIVE — level: full\n${END_MARKER}`;
        expect(stripPonytailBlock(`${userText}\n\n${block}`)).toBe(userText);
        // no markers: never strip bare PONYTAIL MODE ACTIVE text
        expect(stripPonytailBlock(userText)).toBe(userText);
        // unpaired marker: no removal
        const unpaired = `${userText}\n${START_MARKER}\nbroken`;
        expect(stripPonytailBlock(unpaired)).toBe(unpaired);
    });

    test('transform keeps exactly one block, preserves outside text, strips before off check', async () => {
        const dir = tempDir();
        const { ctx, handlers } = mockContext(dir);
        await activate(ctx, { skillsDir });
        const userText = 'Custom rules PONYTAIL MODE ACTIVE (user text)';
        const first = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: userText });
        expect(first.systemPrompt).toContain(START_MARKER);
        const second = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: first.systemPrompt });
        expect(second.systemPrompt.split(START_MARKER).length).toBe(2);
        expect(second.systemPrompt.startsWith(userText)).toBe(true);

        await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: '<ponytail> off' });
        const offOut = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: second.systemPrompt });
        expect(offOut.systemPrompt).toBe(userText);
        expect(offOut.systemPrompt).not.toContain(END_MARKER);

        const cleanOff = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(cleanOff.systemPrompt).toBeUndefined();
    });
});

describe('status bar follows activeTid, hideStatus and quietStartup wiring', () => {
    test('active thread A stays on bar when background B sends or transforms; thread.activated B re-renders', async () => {
        const dir = tempDir();
        const { ctx, handlers, bar } = mockContext(dir);
        await activate(ctx, { skillsDir });
        await fire(handlers, 'chat.message.willSend', { threadId: 'A', content: '<ponytail> lite' });
        await fire(handlers, 'thread.activated', { threadId: 'A' });
        expect(bar.text).toBe(formatStatusBar('lite'));
        await fire(handlers, 'chat.message.willSend', { threadId: 'B', content: '<ponytail> ultra' });
        expect(bar.text).toBe(formatStatusBar('lite'));
        expect(bar.tooltip).toContain('A');
        expect(bar.tooltip).toContain('thread override');
        await fire(handlers, 'chat.system.transform', { threadId: 'B', systemPrompt: 'BASE' });
        expect(bar.text).toBe(formatStatusBar('lite'));
        await fire(handlers, 'thread.activated', { threadId: 'B' });
        expect(bar.text).toBe(formatStatusBar('ultra'));
        expect(bar.tooltip).toContain('B');

        // null / empty threadId falls back and never writes __default__.mode
        for (const tid of [null, '']) {
            await fire(handlers, 'chat.system.transform', { threadId: tid, systemPrompt: 'BASE' });
            expect(bar.text).toBe(formatStatusBar('ultra'));
        }
        expect(fs.existsSync(path.join(dir, 'threads', '__default__.mode'))).toBe(false);
    });

    test('hideStatus yields empty text + hidden by setting tooltip while rules still inject; quiet keeps command replies', async () => {
        const dir = tempDir();
        process.env.PONYTAIL_HIDE_STATUS = '1';
        process.env.PONYTAIL_QUIET_STARTUP = '1';
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ hideStatus: false }));
        const { ctx, handlers, notes, bar } = mockContext(dir);
        await activate(ctx, { skillsDir });
        expect(bar.text).toBe('');
        expect(bar.tooltip).toContain('hidden by setting');
        const out = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(out.systemPrompt).toContain('PONYTAIL MODE ACTIVE');
        const cmd = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: '<ponytail> lite' });
        expect(cmd.content).toContain('lite');
        expect(notes.length).toBeGreaterThan(0);
    });

    test('quietStartup suppresses background toasts but not command notifications', async () => {
        const dir = tempDir();
        // An unmanaged same-named skill dir makes skill sync skip and emit the background warning toast.
        const skills = tempDir();
        fs.mkdirSync(path.join(skills, 'ponytail'), { recursive: true });
        const { ctx, notes } = mockContext(dir);
        await activate(ctx, { skillsDir: skills });
        expect(notes.some((m) => m.includes('skills skipped'))).toBe(true);

        const quietDir = tempDir();
        process.env.PONYTAIL_QUIET_STARTUP = '1';
        const quiet = mockContext(quietDir);
        await activate(quiet.ctx, { skillsDir: skills });
        expect(quiet.notes.length).toBe(0);
        await fire(quiet.handlers, 'chat.message.willSend', { threadId: 't1', content: '<ponytail> lite' });
        expect(quiet.notes.some((m) => m.includes('thread level'))).toBe(true);
    });

    test('off shows compact OFF text (not empty) with normal tooltip', async () => {
        const dir = tempDir();
        const { ctx, handlers, bar } = mockContext(dir);
        await activate(ctx, { skillsDir });
        await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: '<ponytail> off' });
        expect(bar.text).toBe('○ 🐴 ponytail: OFF');
        expect(bar.tooltip.includes('hidden by setting')).toBe(false);
    });
});
