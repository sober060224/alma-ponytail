import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMapService, scanWorkspace } from '../src/map-builder';

const cleanups: Array<() => void> = [];
afterEach(() => {
    delete process.env.PONYTAIL_MAP_CHARS;
    delete process.env.PONYTAIL_MAP;
    while (cleanups.length) cleanups.pop()!();
});

function makeFetch(overrides?: { workspaces?: any[]; threads?: any[] }) {
    const calls: string[] = [];
    const fetcher = async (url: string) => {
        calls.push(url);
        if (url.endsWith('/api/threads?fields=list')) {
            return overrides?.threads ?? [{ id: 't1', workspaceId: 'w1' }, { id: 't2', workspaceId: 'w1' }, { id: 't3' }];
        }
        if (url.endsWith('/api/workspaces')) {
            return overrides?.workspaces ?? [{ id: 'w1', path: '/proj/a' }];
        }
        throw new Error('unexpected url ' + url);
    };
    return { fetcher, calls };
}

describe('createMapService', () => {
    test('resolves threadId -> workspaceId -> workspace.path and shares map cache across threads', async () => {
        const { fetcher } = makeFetch();
        let scans = 0;
        const service = createMapService({
            fetcher: fetcher as any,
            scanner: async (root) => {
                scans++;
                return `map for ${root}`;
            },
        });
        cleanups.push(() => service.dispose());

        await service.ensureForThread('t1');
        await service.whenIdle();
        await service.ensureForThread('t2');
        await service.whenIdle();
        // t2 resolves to the same workspace path: cache shared, still 1 scan
        expect(service.getCachedForThread('t1')).toBe('map for /proj/a');
        expect(service.getCachedForThread('t2')).toBe('map for /proj/a');
        expect(scans).toBe(1);
    });

    test('no workspace yields no map and never falls back to process.cwd()', async () => {
        const { fetcher } = makeFetch({ workspaces: [{ id: 'other', path: '/other' }] });
        const scanned: string[] = [];
        const service = createMapService({
            fetcher: fetcher as any,
            scanner: async (root) => { scanned.push(root); return 'Codebase map\nx'; },
        });
        cleanups.push(() => service.dispose());

        await service.ensureForThread('t1'); // workspaceId w1 missing from workspaces
        await service.ensureForThread('t3'); // thread without workspaceId
        await service.ensureForThread('unknown-thread');
        expect(service.getCachedForThread('t1')).toBeNull();
        expect(service.getCachedForThread('t3')).toBeNull();
        expect(scanned).toEqual([]);
    });

    test('cache miss injects nothing on first turn; scan result appears on next lookup; unchanged text keeps reference', async () => {
        const { fetcher } = makeFetch();
        let resolveScan!: (s: string) => void;
        const service = createMapService({
            fetcher: fetcher as any,
            scanner: () => new Promise<string>((r) => { resolveScan = r; }),
        });
        cleanups.push(() => service.dispose());

        await service.resolveWorkspacePath('t1');
        // Sync lookup before scan completes: miss
        expect(service.getCachedForThread('t1')).toBeNull();
        service.requestScan('/proj/a');
        service.requestScan('/proj/a'); // merged in-flight
        resolveScan('Codebase map\nsrc/: foo');
        await service.whenIdle();
        const first = service.getCachedForThread('t1');
        expect(first).toContain('Codebase map');
        expect(service.getCachedForThread('t1')).toBe(first);
    });

    test('scanner error drops only the map and is swallowed', async () => {
        const { fetcher } = makeFetch();
        const service = createMapService({
            fetcher: fetcher as any,
            scanner: async () => { throw new Error('scan failed'); },
        });
        cleanups.push(() => service.dispose());
        await service.ensureForThread('t1');
        await service.whenIdle();
        expect(service.getCachedForThread('t1')).toBeNull();
    });

    test('dispose clears timer and prevents a late scan result from writing into cache', async () => {
        const { fetcher } = makeFetch();
        let resolveScan!: (s: string) => void;
        let intervalCleared = false;
        let timerFn: (() => void) | null = null;
        const service = createMapService({
            fetcher: fetcher as any,
            scanner: () => new Promise<string>((r) => { resolveScan = r; }),
            setIntervalFn: ((fn: () => void) => { timerFn = fn; return { unref() {}, clear: () => {} }; }) as any,
            clearIntervalFn: (() => { intervalCleared = true; }) as any,
        });
        await service.resolveWorkspacePath('t1');
        service.requestScan('/proj/a');
        expect(timerFn).not.toBeNull();
        service.dispose();
        expect(intervalCleared).toBe(true);
        resolveScan('LATE MAP');
        await service.whenIdle();
        expect(service.getCachedForThread('t1')).toBeNull();
    });

    test('fetch failure is swallowed and yields null path', async () => {
        const service = createMapService({
            fetcher: (async () => { throw new Error('offline'); }) as any,
            scanner: async () => 'never',
        });
        cleanups.push(() => service.dispose());
        expect(await service.resolveWorkspacePath('t1')).toBeNull();
    });
});

describe('scanWorkspace', () => {
    test('walks non-git directory (via fake exec failure), skips tests/vendor, honours budget & omission hint', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-map-'));
        cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
        fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'vendor'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'src2'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'src2', 'b.ts'), 'export function gammaFn() {}\n');
        fs.writeFileSync(path.join(dir, 'src', 'a.ts'), 'export function alpha() {}\nexport class Beta {}\n');
        fs.writeFileSync(path.join(dir, 'tests', 'a.test.ts'), 'export function shouldSkipMe() {}\n');
        fs.writeFileSync(path.join(dir, 'vendor', 'v.ts'), 'export function vendorFn() {}\n');

        const fakeExec = (_cmd: string, _args: string[], _opts: any, cb: (e: any, out: string) => void) => {
            cb(new Error('not a git repo'), '');
        };
        const map = await scanWorkspace(dir, { execFileImpl: fakeExec as any });
        expect(map).toContain('Codebase map');
        expect(map).toContain('alpha');
        expect(map).not.toContain('shouldSkipMe');
        expect(map).not.toContain('vendorFn');

        process.env.PONYTAIL_MAP_CHARS = '20';
        const tiny = await scanWorkspace(dir, { execFileImpl: fakeExec as any });
        expect(tiny).toContain('more folders not listed');
    });

    test('uses async execFile git ls-files output when available', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-map-git-'));
        cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
        fs.writeFileSync(path.join(dir, 'tracked.ts'), 'export const trackedName = 1;\n');
        fs.writeFileSync(path.join(dir, 'untracked.ts'), 'export const untrackedName = 1;\n');
        let calledArgs: any = null;
        const fakeExec = (cmd: string, args: string[], opts: any, cb: (e: any, out: string) => void) => {
            calledArgs = { cmd, args, opts };
            cb(null, 'tracked.ts\n');
        };
        const map = await scanWorkspace(dir, { execFileImpl: fakeExec as any });
        expect(calledArgs.cmd).toBe('git');
        expect(calledArgs.args).toEqual(['ls-files']);
        expect(calledArgs.opts.timeout).toBe(3000);
        expect(map).toContain('trackedName');
        expect(map).not.toContain('untrackedName');
    });
});
