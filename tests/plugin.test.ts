import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activate } from '../main';
import { SKILL_NAMES, MANAGED_MARKER } from '../src/skills-sync';

const repoRoot = path.resolve(import.meta.dir, '..');
const HEADER = '[Message sent-at: 2026-12-30 16:44:42 Wed (Asia/Shanghai, UTC+08:00)]\n';

const dirs: string[] = [];
let skillsDir = '';
beforeEach(() => {
    skillsDir = tempDir();
});
afterEach(() => {
    delete process.env.PONYTAIL_DEFAULT_MODE;
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});
function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alma-ponytail-plugin-'));
    dirs.push(dir);
    return dir;
}

function mockContext(storagePath: string, withUi = true) {
    const handlers: Record<string, Array<(input: any, output: any) => any>> = {};
    const commands: Record<string, any> = {};
    const logs: string[] = [];
    const notes: Array<{ msg: string; opts: any }> = [];
    const bar = { text: '', tooltip: '', shown: false, show() { this.shown = true; }, dispose() {} };
    const ctx: any = {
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
    if (withUi) {
        ctx.ui = {
            createStatusBarItem: () => bar,
            showNotification: (msg: string, opts: any) => notes.push({ msg, opts }),
        };
    }
    return { ctx, handlers, commands, logs, notes, bar };
}

async function fire(handlers: Record<string, any[]>, name: string, input: any, output: any = {}) {
    for (const h of handlers[name] || []) await h(input, output);
    return output;
}

describe('alma-ponytail plugin (v0.1.0 parity)', () => {
    test('per-thread switch, injection isolation, off + bare /ponytail recovery, default, status', async () => {
        const dir = tempDir();
        const { ctx, handlers, commands, notes, bar } = mockContext(dir);
        const plugin = await activate(ctx, { skillsDir });

        // 7 skills copied into temp skills dir with markers.
        for (const s of SKILL_NAMES) expect(fs.existsSync(path.join(skillsDir, s, MANAGED_MARKER))).toBe(true);
        expect(bar.shown).toBe(true);

        let out: any = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(out.systemPrompt.startsWith('BASE\n\nPONYTAIL MODE ACTIVE — level: full')).toBe(true);

        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', parts: [{ type: 'text', text: '/ponytail lite' }] });
        expect(out.content).toBe('PONYTAIL MODE CHANGED — level: lite');
        expect(notes.length).toBeGreaterThan(0);

        // Thread t1 is lite, thread t2 still default full.
        out = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(out.systemPrompt).toContain('| **lite** |');
        out = await fire(handlers, 'chat.system.transform', { threadId: 't2', systemPrompt: 'BASE' });
        expect(out.systemPrompt).toContain('level: full');

        // Default to ultra, then /ponytail off on t1, bare /ponytail on off t1 -> back to ultra default.
        await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '/ponytail default ultra' });
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '/ponytail off' });
        expect(out.content).toContain('PONYTAIL MODE OFF');
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '/ponytail' });
        expect(out.content).toBe('PONYTAIL MODE CHANGED — level: ultra');

        // Bare /ponytail when already active only reports.
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '/ponytail' });
        expect(out.content).toContain('current thread level: ultra');

        // /ponytail status reports too.
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + '/ponytail status' });
        expect(out.content).toContain('default level: ultra (source: config)');

        // stop ponytail turns off t1 without touching default or t2.
        out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + 'stop ponytail' });
        expect(out.content).toContain('PONYTAIL MODE OFF');
        out = await fire(handlers, 'chat.system.transform', { threadId: 't1', systemPrompt: 'BASE' });
        expect(out.systemPrompt).toBeUndefined();

        // 6 skill aliases rewrite to a Skill invocation instruction.
        for (const s of ['ponytail-review', 'ponytail-audit', 'ponytail-debt', 'ponytail-gain', 'ponytail-help', 'ponytail-task-to-pr']) {
            out = await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: HEADER + `/${s} foo/bar.ts` });
            expect(out.content).toContain(s);
            expect(out.content).toContain('Skill');
            expect(out.content).toContain('foo/bar.ts');
        }

        const status = await commands.status.handler();
        expect(status.defaultMode).toBe('ultra');
        expect(status.defaultSource).toBe('config');
        expect(status.skills.installed.length).toBe(7);

        plugin.dispose();
        expect(Object.keys(commands)).toHaveLength(0);
        expect(Object.values(handlers).every((list) => list.length === 0)).toBe(true);
    });

    test('Task tool.willExecute appends current level rules once and skips off mode', async () => {
        const dir = tempDir();
        const { ctx, handlers } = mockContext(dir, false); // also covers missing context.ui
        await activate(ctx, { skillsDir });
        await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: '/ponytail lite' });

        let out: any = await fire(handlers, 'tool.willExecute', { tool: 'Task', args: { prompt: 'Do X' }, context: { threadId: 't1' } });
        expect(out.args.prompt).toContain('Do X');
        expect(out.args.prompt).toContain('PONYTAIL MODE ACTIVE — level: lite');
        const twice = await fire(handlers, 'tool.willExecute', { tool: 'Task', args: { prompt: out.args.prompt }, context: { threadId: 't1' } });
        expect(twice.args).toBeUndefined();

        // Non-Task tools untouched.
        const bashOut = await fire(handlers, 'tool.willExecute', { tool: 'Bash', args: { command: 'ls' }, context: { threadId: 't1' } });
        expect(bashOut.args).toBeUndefined();

        await fire(handlers, 'chat.message.willSend', { threadId: 't1', content: '/ponytail off' });
        const offOut = await fire(handlers, 'tool.willExecute', { tool: 'Task', args: { prompt: 'Do X' }, context: { threadId: 't1' } });
        expect(offOut.args).toBeUndefined();
    });
});