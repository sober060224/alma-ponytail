import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { buildSystemPromptAppend } from '../src/prompt-injector';

const repoRoot = path.resolve(import.meta.dir, '..');
const ptInstructions = require(path.join(repoRoot, 'vendor', 'ponytail', 'hooks', 'ponytail-instructions.js'));

describe('vendored ponytail instructions', () => {
    test.each(['lite', 'full', 'ultra'] as const)('mode %s keeps only its own row and examples', (mode) => {
        const text: string = ptInstructions.getPonytailInstructions(mode);
        expect(text.startsWith('PONYTAIL MODE ACTIVE — level: ' + mode)).toBe(true);
        // Row from the intensity table in SKILL.md (the fallback text has no table).
        expect(text).toContain(`| **${mode}** |`);
        for (const other of ['lite', 'full', 'ultra'].filter((m) => m !== mode)) {
            expect(text).not.toContain(`| **${other}** |`);
        }
    });

    test('different levels produce different rule text', () => {
        const lite = ptInstructions.getPonytailInstructions('lite');
        const full = ptInstructions.getPonytailInstructions('full');
        const ultra = ptInstructions.getPonytailInstructions('ultra');
        expect(lite).not.toBe(full);
        expect(full).not.toBe(ultra);
        expect(ultra).toContain('question the request');
    });
});

describe('buildSystemPromptAppend', () => {
    test('returns the rule text for an active level', () => {
        const out = buildSystemPromptAppend(ptInstructions, 'full');
        expect(out).toContain('PONYTAIL MODE ACTIVE — level: full');
    });

    test('returns null for off', () => {
        expect(buildSystemPromptAppend(ptInstructions, 'off')).toBeNull();
    });

    test('is fail-open when the provider throws or returns empty', () => {
        expect(buildSystemPromptAppend({ getPonytailInstructions() { throw new Error('boom'); } }, 'full')).toBeNull();
        expect(buildSystemPromptAppend({ getPonytailInstructions() { return '   '; } }, 'full')).toBeNull();
    });
});
