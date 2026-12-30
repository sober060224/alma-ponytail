import { describe, expect, test } from 'bun:test';
import { extractUserPrompt, extractPromptText, parsePonytailCommand, buildSkillAliasInstruction, buildTaskPromptWithRules } from '../src/command-parser';

const HEADER = '[Message sent-at: 2026-12-30 16:44:42 Wed (Asia/Shanghai, UTC+08:00) host local time; sender timezone not recorded (= 2026-12-30T08:44:42.483Z); message time is not event/due/completion time.]\n';

describe('extractUserPrompt / extractPromptText', () => {
    test('strips the sent-at header Alma prepends', () => {
        expect(extractUserPrompt(HEADER + '/ponytail lite')).toBe('/ponytail lite');
    });

    test('handles plain text and empty input', () => {
        expect(extractUserPrompt('  hello  ')).toBe('hello');
        expect(extractUserPrompt('')).toBe('');
        expect(extractUserPrompt(undefined as any)).toBe('');
    });

    test('extractPromptText prefers parts text over content and strips header', () => {
        expect(extractPromptText({ content: HEADER + 'wrong', parts: [{ type: 'text', text: '/ponytail ultra' }] })).toBe('/ponytail ultra');
        expect(extractPromptText({ content: HEADER + '/ponytail lite' })).toBe('/ponytail lite');
        expect(extractPromptText({ parts: [{ type: 'text', text: HEADER + 'stop ponytail' }] })).toBe('stop ponytail');
    });
});

describe('parsePonytailCommand (pi 5.4.0 parity)', () => {
    test.each(['lite', 'full', 'ultra', 'off'] as const)('/ponytail %s sets the mode', (mode) => {
        expect(parsePonytailCommand(`/ponytail ${mode}`)).toEqual({ kind: 'set', mode });
    });

    test('is case-insensitive and accepts @ / $ prefixes and :ponytail suffix', () => {
        expect(parsePonytailCommand('/PONYTAIL ULTRA')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('@ponytail lite')).toEqual({ kind: 'set', mode: 'lite' });
        expect(parsePonytailCommand('$ponytail full')).toEqual({ kind: 'set', mode: 'full' });
        expect(parsePonytailCommand('/ponytail:ponytail ultra')).toEqual({ kind: 'set', mode: 'ultra' });
    });

    test('works after the sent-at header', () => {
        expect(parsePonytailCommand(HEADER + '/ponytail lite')).toEqual({ kind: 'set', mode: 'lite' });
        expect(parsePonytailCommand(HEADER + 'stop ponytail')).toEqual({ kind: 'deactivate' });
    });

    test('bare /ponytail reports when active, switches to default (or full) when off', () => {
        expect(parsePonytailCommand('/ponytail', 'full', 'lite')).toEqual({ kind: 'report' });
        expect(parsePonytailCommand('/ponytail   ', 'ultra', 'off')).toEqual({ kind: 'report' });
        expect(parsePonytailCommand('/ponytail', 'off', 'lite')).toEqual({ kind: 'set', mode: 'lite' });
        expect(parsePonytailCommand('/ponytail', 'off', 'ultra')).toEqual({ kind: 'set', mode: 'ultra' });
        expect(parsePonytailCommand('/ponytail', 'off', 'off')).toEqual({ kind: 'set', mode: 'full' });
    });

    test('status subcommand reports without switching', () => {
        expect(parsePonytailCommand('/ponytail status', 'off', 'full')).toEqual({ kind: 'report' });
    });

    test('default subcommand sets runtime default or rejects invalid values', () => {
        for (const m of ['lite', 'full', 'ultra', 'off'] as const) {
            expect(parsePonytailCommand(`/ponytail default ${m}`)).toEqual({ kind: 'set-default', mode: m });
        }
        expect(parsePonytailCommand('/ponytail default')).toEqual({ kind: 'invalid', input: 'default' });
        expect(parsePonytailCommand('/ponytail default review')).toEqual({ kind: 'invalid', input: 'default review' });
        expect(parsePonytailCommand('/ponytail default full extra')).toEqual({ kind: 'invalid', input: 'default full extra' });
    });

    test('6 skill aliases rewrite to skill-alias with args', () => {
        const skills = ['ponytail-review', 'ponytail-audit', 'ponytail-debt', 'ponytail-gain', 'ponytail-help', 'ponytail-task-to-pr'] as const;
        for (const s of skills) {
            expect(parsePonytailCommand(`/${s}`)).toEqual({ kind: 'skill-alias', skill: s, args: '' });
            expect(parsePonytailCommand(`${HEADER}/${s} src/foo.ts --strict`)).toEqual({ kind: 'skill-alias', skill: s, args: 'src/foo.ts --strict' });
        }
    });

    test('buildSkillAliasInstruction tells the model to invoke Skill with args', () => {
        const instr = buildSkillAliasInstruction('ponytail-review', 'src/a.ts');
        expect(instr).toContain('"ponytail-review"');
        expect(instr).toContain('Skill');
        expect(instr).toContain('src/a.ts');
        expect(buildSkillAliasInstruction('ponytail-help', '')).not.toContain('arguments');
    });

    test('unknown arguments and non-commands are ignored or invalid', () => {
        expect(parsePonytailCommand('/ponytail review')).toEqual({ kind: 'invalid', input: 'review' });
        expect(parsePonytailCommand('/ponytailx lite')).toBeNull();
        expect(parsePonytailCommand('hello')).toBeNull();
        expect(parsePonytailCommand('')).toBeNull();
    });

    test('deactivation commands must be the whole message', () => {
        expect(parsePonytailCommand('stop ponytail')).toEqual({ kind: 'deactivate' });
        expect(parsePonytailCommand('Stop ponytail.')).toEqual({ kind: 'deactivate' });
        expect(parsePonytailCommand('normal mode')).toEqual({ kind: 'deactivate' });
        expect(parsePonytailCommand('add a normal mode toggle')).toBeNull();
        expect(parsePonytailCommand('please stop ponytail now')).toBeNull();
    });
});

describe('buildTaskPromptWithRules', () => {
    test('appends rules once and skips when already present or rules empty', () => {
        const rules = 'PONYTAIL MODE ACTIVE — level: full\nrule body';
        const once = buildTaskPromptWithRules('Do task X', rules);
        expect(once.startsWith('Do task X\n\n')).toBe(true);
        expect(buildTaskPromptWithRules(once, rules)).toBe(once);
        expect(buildTaskPromptWithRules('Do task X', null)).toBe('Do task X');
    });
});