import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createModeStore, DEFAULT_MODE } from '../src/mode-store';
import { readDefaultMode, writeDefaultModeFile } from '../src/config';

const ptConfig = require('../vendor/ponytail/hooks/ponytail-config.js');

const dirs: string[] = [];
function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alma-ponytail-mode-'));
    dirs.push(dir);
    return dir;
}
afterEach(() => {
    delete process.env.PONYTAIL_DEFAULT_MODE;
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('createModeStore per-thread isolation', () => {
    test('defaults to full when no flag file exists', () => {
        const store = createModeStore(tempDir(), ptConfig);
        expect(DEFAULT_MODE).toBe('full');
        expect(store.read('t1')).toBeNull();
        expect(store.effective('t1')).toBe('full');
    });

    test('threads are isolated from one another and share the configured default', () => {
        const dir = tempDir();
        writeDefaultModeFile(dir, 'ultra');
        const store = createModeStore(dir, ptConfig);
        store.write('lite', 't1');
        store.write('off', 't2');
        expect(store.effective('t1')).toBe('lite');
        expect(store.effective('t2')).toBe('off');
        expect(store.effective('t3-unset')).toBe('ultra');
        expect(store.effective()).toBe('ultra');
    });

    test('off is written to threads/<id>.mode as a flag, not deleted, and beats legacy mode file', () => {
        const dir = tempDir();
        const store = createModeStore(dir, ptConfig);
        store.write('ultra', 't1');
        expect(fs.readFileSync(path.join(dir, 'threads', 't1.mode'), 'utf8')).toBe('ultra');
        store.write('off', 't1');
        expect(fs.existsSync(path.join(dir, 'threads', 't1.mode'))).toBe(true);
        expect(store.effective('t1')).toBe('off');
        // Legacy v1 global `mode` is no longer respected at runtime when config has a default.
        writeDefaultModeFile(dir, 'full');
        fs.writeFileSync(path.join(dir, 'mode'), 'lite');
        expect(store.effective('legacy-thread')).toBe('full');
        expect(store.effective('t1')).toBe('off');
    });

    test('rejects invalid modes', () => {
        const store = createModeStore(tempDir(), ptConfig);
        expect(() => store.write('review' as any, 't1')).toThrow();
        expect(() => store.write('bogus' as any, 't1')).toThrow();
        expect(store.effective('t1')).toBe('full');
    });
});

describe('readDefaultMode config isolation and precedence', () => {
    test('env PONYTAIL_DEFAULT_MODE wins over plugin config.json, which wins over full', () => {
        const dir = tempDir();
        expect(readDefaultMode(dir)).toMatchObject({ mode: 'full', source: 'fallback' });
        writeDefaultModeFile(dir, 'lite');
        expect(readDefaultMode(dir)).toMatchObject({ mode: 'lite', source: 'config' });
        process.env.PONYTAIL_DEFAULT_MODE = 'ultra';
        expect(readDefaultMode(dir)).toMatchObject({ mode: 'ultra', source: 'env' });
    });

    test('never reads Codex %APPDATA%\\ponytail\\config.json', () => {
        const fakeAppData = tempDir();
        // Both env vars must be faked: upstream uses XDG_CONFIG_HOME on Linux, APPDATA on Windows.
        const prevAppData = process.env.APPDATA;
        const prevXdg = process.env.XDG_CONFIG_HOME;
        process.env.APPDATA = fakeAppData;
        process.env.XDG_CONFIG_HOME = fakeAppData;
        try {
            const codexDir = path.join(fakeAppData, 'ponytail');
            fs.mkdirSync(codexDir, { recursive: true });
            fs.writeFileSync(path.join(codexDir, 'config.json'), JSON.stringify({ defaultMode: 'ultra' }));
            const storeDir = tempDir();
            expect(readDefaultMode(storeDir).mode).toBe('full');
            expect(ptConfig.getConfigPath()).toBe(path.join(codexDir, 'config.json'));
            expect(ptConfig.getDefaultMode()).toBe('ultra'); // upstream reads Codex dir, ours must not
            expect(createModeStore(storeDir, ptConfig).effective('x')).toBe('full');
        } finally {
            if (prevAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = prevAppData;
            if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = prevXdg;
        }
    });

    test('off is a valid default in plugin config.json', () => {
        const dir = tempDir();
        writeDefaultModeFile(dir, 'off');
        expect(readDefaultMode(dir).mode).toBe('off');
    });
});