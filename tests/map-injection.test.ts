import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activate } from '../main';
import { createMapService } from '../src/map-builder';

const dirs: string[] = [];
afterEach(() => {
    delete process.env.PONYTAIL_MAP;
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

async function setup(scanner: (root: string) => Promise<string>, mode = 'full') {
    const storagePath = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-map-inj-'));
    dirs.push(storagePath);
    fs.writeFileSync(path.join(storagePath, '.mode'), mode);
    const handlers: Record<string, any[]> = {};
    const ctx: any = {
        extensionPath: path.resolve(import.meta.dir, '..'),
        storagePath,
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        events: { on(name: string, fn: any) { (handlers[name] ??= []).push(fn); return { dispose() {} }; } },
        commands: { register() { return { dispose() {} }; } },
    };
    const mapService = createMapService({
        fetcher: (async (url: string) => url.includes('threads')
            ? [{ id: 't1', workspaceId: 'w1' }]
            : [{ id: 'w1', path: '/fake/proj' }]) as any,
        scanner,
    });
    const plugin = await activate(ctx, { skillsDir: path.join(storagePath, 'skills'), mapService });
    const run = async () => {
        const output: any = {};
        for (const h of handlers['chat.system.transform'] || []) await h({ threadId: 't1', systemPrompt: 'BASE' }, output);
        return output.systemPrompt as string;
    };
    return { run, mapService, dispose: () => plugin.dispose() };
}

describe('map injection in chat.system.transform', () => {
    test('first transform starts scan without map, second transform includes Codebase map; PONYTAIL_MAP=0 disables', async () => {
        let calls = 0;
        const s = await setup(async () => { calls++; return 'Codebase map (x):\nsrc/: a'; });
        try {
            const first = await s.run();
            expect(first).not.toContain('Codebase map');
            await s.mapService.whenIdle();
            // give resolveWorkspacePath microtasks a chance
            await new Promise((r) => setTimeout(r, 10));
            const second = await s.run();
            expect(second).toContain('PONYTAIL MODE ACTIVE');
            expect(second).toContain('Codebase map');

            process.env.PONYTAIL_MAP = '0';
            const disabled = await s.run();
            expect(disabled).not.toContain('Codebase map');
        } finally { s.dispose(); }
    });

    test('scanner error still injects rules; level off injects nothing', async () => {
        const s = await setup(async () => { throw new Error('boom'); });
        try {
            await s.run();
            await new Promise((r) => setTimeout(r, 10));
            const out = await s.run();
            expect(out).toContain('PONYTAIL MODE ACTIVE');
            expect(out).not.toContain('Codebase map');
        } finally { s.dispose(); }
    });
});
