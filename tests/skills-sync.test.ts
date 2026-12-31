import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncSkills, MANAGED_MARKER, MANAGED_MARKER_CONTENT, SKILL_NAMES } from '../src/skills-sync';
import { createHash } from 'node:crypto';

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
describe('Ticket #9: ownership marker content and hash gate', () => {
    test('marker content is exactly managed by alma-ponytail\\n and hash mismatch leaves unmarked', () => {
        expect(MANAGED_MARKER_CONTENT).toBe('managed by alma-ponytail\n');
        const target = tempDir();
        const dir = path.join(target, 'ponytail');
        fs.mkdirSync(dir, { recursive: true });
        const content = 'different skill';
        fs.writeFileSync(path.join(dir, 'SKILL.md'), content);
        const sha = createHash('sha256').update(content).digest('hex');
        const vendorSha = createHash('sha256').update(fs.readFileSync(path.join(vendorSkills, 'ponytail', 'SKILL.md'))).digest('hex');
        if (sha !== vendorSha) {
            expect(fs.existsSync(path.join(dir, MANAGED_MARKER))).toBe(false);
            const res = syncSkills(vendorSkills, target);
            expect(res.skipped.find((s) => s.name === 'ponytail')).toBeDefined();
            expect(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')).toBe(content);
        }
        expect(fs.readFileSync(path.join(target, 'ponytail-help', MANAGED_MARKER), 'utf8')).toBe(MANAGED_MARKER_CONTENT);
    });

    test('skips symlinked skill directory and never writes marker into its target', () => {
        const target = tempDir();
        const outside = tempDir();
        const linkPath = path.join(target, 'ponytail');
        fs.symlinkSync(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
        // Even if target already holds the marker, a link must never be followed/overwritten.
        fs.writeFileSync(path.join(outside, MANAGED_MARKER), MANAGED_MARKER_CONTENT, 'utf8');
        fs.writeFileSync(path.join(outside, 'SKILL.md'), 'EXTERNAL TARGET — DO NOT TOUCH', 'utf8');
        const res = syncSkills(vendorSkills, target);
        expect(fs.existsSync(path.join(outside, 'SKILL.md'))).toBe(true);
        expect(fs.readFileSync(path.join(outside, 'SKILL.md'), 'utf8')).toBe('EXTERNAL TARGET — DO NOT TOUCH');
        expect(fs.readdirSync(outside).sort()).toEqual([MANAGED_MARKER, 'SKILL.md'].sort());
        expect(res.skipped.find((s) => s.name === 'ponytail')).toBeDefined();
        expect(res.installed).not.toContain('ponytail');
        expect(res.updated).not.toContain('ponytail');
    });
});