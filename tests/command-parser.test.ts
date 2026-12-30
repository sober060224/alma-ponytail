import { describe, expect, test } from 'bun:test';
import { extractUserPrompt, parsePonytailCommand } from '../src/command-parser';

const HEADER = '[Message sent-at: 2026-12-30 16:44:42 Wed (Asia/Shanghai, UTC+08:00) host local time; sender timezone not recorded (= 2026-12-30T08:44:42.483Z); message time is not event/due/completion time.]\n';

describe('extractUserPrompt', () => {
    test('strips the sent-at header Alma prepends', () => {
        expect(extractUserPrompt(HEADER + '/ponytail lite')).toBe('/ponytail lite');
    });

    test('handles plain text and empty input', () => {
        expect(extractUserPrompt('  hello  ')).toBe('hello');
        expect(extractUserPrompt('')).toBe('');
        expect(extractUserPrompt(undefined as any)).toBe('');
    });
});

describe('parsePonytailCommand', () => {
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

    test('bare /ponytail reports the current level', () => {
        expect(parsePonytailCommand('/ponytail')).toEqual({ kind: 'report' });
        expect(parsePonytailCommand('/ponytail   ')).toEqual({ kind: 'report' });
    });

    test('unknown arguments and non-commands are ignored', () => {
        expect(parsePonytailCommand('/ponytail review')).toBeNull();
        expect(parsePonytailCommand('/ponytail default full')).toBeNull();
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
