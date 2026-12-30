import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncSkills, MANAGED_MARKER, SKILL_NAMES } from '../src/skills-sync';

const repoRoot = path.resolve(import.meta.dir, '..');
const vendorSkills = path.join(repoRoot, 'vendor', 'ponytail', 'skills');

const dirs: string[] = [];
function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alma-ponytail-skills-'));
    dirs.push(dir);
    return dir;
}
afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('syncSkills managed-only semantics', () => {
    test('fresh install copies all 7 skills and writes the managed marker', () => {
        const target = tempDir();
        const res = syncSkills(vendorSkills, target);
        expect(res.installed.sort()).toEqual([...SKILL_NAMES].sort());
        expect(res.skipped).toEqual([]);
        for (const name of SKILL_NAMES) {
            expect(fs.existsSync(path.join(target, name, 'SKILL.md'))).toBe(true);
            expect(fs.existsSync(path.join(target, name, MANAGED_MARKER))).toBe(true);
        }
        // Second sync updates managed dirs instead of skipping them.
        const second = syncSkills(vendorSkills, target);
        expect(second.updated.sort()).toEqual([...SKILL_NAMES].sort());
        expect(second.installed).toEqual([]);
    });

    test('never overwrites an existing directory without the managed marker', () => {
        const target = tempDir();
        const foreign = path.join(target, 'ponytail');
        fs.mkdirSync(foreign, { recursive: true });
        fs.writeFileSync(path.join(foreign, 'SKILL.md'), 'CUSTOM USER SKILL — DO NOT TOUCH', 'utf8');
        const logs: string[] = [];
        const res = syncSkills(vendorSkills, target, { info: () => {}, warn: (m) => logs.push(m) });
        expect(fs.readFileSync(path.join(foreign, 'SKILL.md'), 'utf8')).toBe('CUSTOM USER SKILL — DO NOT TOUCH');
        expect(fs.existsSync(path.join(foreign, MANAGED_MARKER))).toBe(false);
        expect(res.skipped.find((s) => s.name === 'ponytail')).toBeDefined();
        expect(logs.some((l) => l.includes('ponytail') && l.includes('skipped'))).toBe(true);
        // Other 6 skills still install.
        expect(res.installed.length).toBe(6);
    });
});