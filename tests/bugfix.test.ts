import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePonytailCommand } from '../src/command-parser';
import { activate } from '../main';

const repoRoot = path.resolve(import.meta.dir, '..');
const HEADER = '[Message sent-at: 2026-12-30 17:49:00 Wed (Asia/Shanghai, UTC+08:00)]\n';
const dirs: string[] = [];
let skillsDir = '';

beforeEach(() => { skillsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-skills-')); });
afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
    fs.rmSync(skillsDir, { recursive: true, force: true });
});
function tempDir() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-bug-'));
    dirs.push(d);
    return d;
}

describe('Bug A: tag command syntax <ponytail> ...', () => {
    test('supports <ponytail> lite / ultra / off / status / default', () => {
        expect(parsePonytailCommand('<ponytail> ultra')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('<ponytail>ultra</ponytail>')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('<ponytail> lite')).toEqual({ kind: 'set', mode: 'lite' });
        expect(parsePonytailCommand('<ponytail> off')).toEqual({ kind: 'set', mode: 'off' });
        expect(parsePonytailCommand('<ponytail> status')).toEqual({ kind: 'report' });
        expect(parsePonytailCommand('<ponytail> default lite')).toEqual({ kind: 'set-default', mode: 'lite' });
        expect(parsePonytailCommand('<ponytail> default off')).toEqual({ kind: 'set-default', mode: 'off' });
        expect(parsePonytailCommand(HEADER + '<ponytail> ultra')).toEqual({ kind: 'set', mode: 'ultra' });
    });

    test('bare tag, review alias, and non-tag isolation', () => {
        expect(parsePonytailCommand('<ponytail>', 'full')).toEqual({ kind: 'report' });
        expect(parsePonytailCommand('<ponytail>', 'off', 'ultra')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('<ponytail> review src')).toEqual({ kind: 'invalid', input: 'review src' });
        expect(parsePonytailCommand('<ponytail> review')).toEqual({ kind: 'invalid', input: 'review' });
        expect(parsePonytailCommand('<ponytail-review> src')).toBeNull();
        expect(parsePonytailCommand('<ponytail-review> src</ponytail>')).toBeNull();
        expect(parsePonytailCommand('<ponytail> ultra</wrong>')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('<ponytail>')).toBeTruthy();
        expect(parsePonytailCommand('<other> ultra')).toBeNull();
        expect(parsePonytailCommand('stop ponytail')).toEqual({ kind: 'deactivate' });
        expect(parsePonytailCommand('normal mode')).toEqual({ kind: 'deactivate' });
    });
});

function mockContext(storagePath: string) {
    const handlers: Record<string, any[]> = {};
    const commands: Record<string, any> = {};
    const bar = { text: '', tooltip: '', shown: false, show() { this.shown = true; }, dispose() {} };
    const ctx: any = {
        extensionPath: repoRoot,
        storagePath,
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        events: { on(n: string, f: any) { (handlers[n] ??= []).push(f); return { dispose() {} }; } },
        commands: { register(id: string, def: any) { commands[id] = def; return { dispose() {} }; } },
        ui: { createStatusBarItem: () => bar, showNotification() {} },
    };
    return { ctx, handlers, commands, bar };
}

async function fire(handlers: Record<string, any[]>, name: string, input: any) {
    const out: any = {};
    for (const h of handlers[name] || []) await h(input, out);
    return out;
}

describe('Bug B: status bar reflects thread effective level', () => {
    test('text changes immediately on switch/deactivate and follows threadId', async () => {
        const { ctx, handlers, commands, bar } = mockContext(tempDir());
        await activate(ctx, { skillsDir });
        expect(bar.text).toBe('○ 🐴 ponytail: ⚡ FULL');

        const r1 = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '<ponytail> ultra' });
        expect(r1.content).toContain('ultra');
        await fire(handlers, 'thread.activated', { threadId: 't1' });
        expect(bar.text).toBe('○ 🐴 ponytail: 🔥 ULTRA');

        // Background t2 activity does not move bar away from active t1
        await fire(handlers, 'chat.message.willSend', { threadId: 't2', content: 'hello' });
        expect(bar.text).toBe('○ 🐴 ponytail: 🔥 ULTRA');
        await fire(handlers, 'thread.activated', { threadId: 't2' });
        expect(bar.text).toBe('○ 🐴 ponytail: ⚡ FULL');
        await fire(handlers, 'thread.activated', { threadId: 't1' });

        // system.transform also refreshes bar for active thread
        await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(bar.text).toBe('○ 🐴 ponytail: 🔥 ULTRA');
        expect(bar.tooltip).toContain('t1');

        await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: 'stop ponytail' });
        expect(bar.text).toBe('○ 🐴 ponytail: OFF');

        await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: '<ponytail> default lite' });
        expect(bar.text).toBe('○ 🐴 ponytail: OFF');

        const s1 = await commands.status.handler({ threadId: 't1' });
        const s2 = await commands.status.handler({ threadId: 't2' });
        expect(s1.mode).toBe('off');
        expect(s2.mode).toBe('lite'); // default was set to lite, t2 has no specific mode
    });
});
