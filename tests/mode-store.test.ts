import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createModeStore, DEFAULT_MODE } from '../src/mode-store';

const ptConfig = require('../vendor/ponytail/hooks/ponytail-config.js');

const dirs: string[] = [];
function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alma-ponytail-mode-'));
    dirs.push(dir);
    return dir;
}
afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('createModeStore', () => {
    test('defaults to full when no flag file exists', () => {
        const store = createModeStore(tempDir(), ptConfig);
        expect(DEFAULT_MODE).toBe('full');
        expect(store.read()).toBeNull();
        expect(store.effective()).toBe('full');
    });

    test.each(['lite', 'full', 'ultra', 'off'] as const)('write(%s) round-trips', (mode) => {
        const dir = tempDir();
        const store = createModeStore(dir, ptConfig);
        store.write(mode);
        expect(store.read()).toBe(mode);
        expect(store.effective()).toBe(mode);
        expect(fs.readFileSync(path.join(dir, 'mode'), 'utf8')).toBe(mode);
    });

    test('off is written as a flag, not deleted, and stays off', () => {
        const dir = tempDir();
        const store = createModeStore(dir, ptConfig);
        store.write('ultra');
        store.write('off');
        expect(fs.existsSync(path.join(dir, 'mode'))).toBe(true);
        expect(store.effective()).toBe('off');
    });

    test('rejects invalid modes', () => {
        const store = createModeStore(tempDir(), ptConfig);
        expect(() => store.write('review' as any)).toThrow();
        expect(() => store.write('bogus' as any)).toThrow();
        expect(store.effective()).toBe('full');
    });
});
