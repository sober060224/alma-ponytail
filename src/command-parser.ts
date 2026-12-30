export type RuntimeMode = 'off' | 'lite' | 'full' | 'ultra';

export const SKILL_ALIAS_NAMES = [
    'ponytail-review',
    'ponytail-audit',
    'ponytail-debt',
    'ponytail-gain',
    'ponytail-help',
    'ponytail-task-to-pr',
] as const;

export type SkillAliasName = (typeof SKILL_ALIAS_NAMES)[number];

export type ParsedCommand =
    | { kind: 'set'; mode: RuntimeMode }
    | { kind: 'report' }
    | { kind: 'deactivate' }
    | { kind: 'set-default'; mode: RuntimeMode }
    | { kind: 'skill-alias'; skill: SkillAliasName; args: string }
    | { kind: 'invalid'; input: string };

export function isRuntimeMode(value: unknown): value is RuntimeMode {
    return value === 'off' || value === 'lite' || value === 'full' || value === 'ultra';
}

// Alma prepends "[Message sent-at: ...]\n" to user text before hooks see it.
export function extractUserPrompt(content: string): string {
    return String(content ?? '')
        .replace(/^\s*(?:\[Message sent-at:[^\]]*\]\s*)+/, '')
        .trim();
}

// Accepts text or an input object carrying content / parts (original user text lives in parts).
export function extractPromptText(inputOrContent: unknown): string {
    if (typeof inputOrContent === 'string') return extractUserPrompt(inputOrContent);
    const obj = inputOrContent as { parts?: unknown; content?: unknown } | null | undefined;
    if (obj && Array.isArray(obj.parts)) {
        const texts = obj.parts
            .filter((p): p is { type?: string; text?: string } => !!p && typeof (p as any).text === 'string')
            .map((p) => p.text as string);
        if (texts.length) return extractUserPrompt(texts.join('\n'));
    }
    if (obj && typeof obj.content === 'string') return extractUserPrompt(obj.content);
    return '';
}

const COMMAND_RE = /^([/@$])(ponytail(?:-review|-audit|-debt|-gain|-help|-task-to-pr)?|ponytail:ponytail)(?:\s+([\s\S]*))?$/i;

export function parsePonytailCommand(content: string, currentMode: RuntimeMode = 'full', defaultMode: RuntimeMode = 'full'): ParsedCommand | null {
    const text = extractUserPrompt(content);
    if (!text) return null;

    const match = text.match(COMMAND_RE);
    if (match) {
        const name = match[2].toLowerCase();
        const rest = (match[3] || '').trim();

        if (name !== 'ponytail' && name !== 'ponytail:ponytail') {
            const skill = name as SkillAliasName;
            if ((SKILL_ALIAS_NAMES as readonly string[]).includes(skill)) {
                return { kind: 'skill-alias', skill, args: rest };
            }
            return null;
        }

        if (!rest) {
            // pi parity (#639): bare /ponytail reports when active, switches to default (or full) when off.
            if (currentMode !== 'off') return { kind: 'report' };
            return { kind: 'set', mode: defaultMode === 'off' ? 'full' : defaultMode };
        }

        const tokens = rest.toLowerCase().split(/\s+/);
        const primary = tokens[0];
        if (primary === 'status') return { kind: 'report' };

        if (primary === 'default') {
            const target = tokens[1];
            if (tokens.length === 2 && isRuntimeMode(target)) return { kind: 'set-default', mode: target };
            return { kind: 'invalid', input: rest };
        }

        if (tokens.length === 1 && isRuntimeMode(primary)) return { kind: 'set', mode: primary };
        return { kind: 'invalid', input: rest };
    }

    const plain = text.toLowerCase().replace(/[.!?\s]+$/, '');
    if (plain === 'stop ponytail' || plain === 'normal mode') return { kind: 'deactivate' };

    return null;
}

export function buildSkillAliasInstruction(skill: SkillAliasName, args: string): string {
    const clean = String(args || '').trim();
    const suffix = clean ? `\nUser-supplied arguments (pass them to the skill verbatim):\n${clean}` : '';
    return `Use the Skill tool to invoke the "${skill}" skill immediately and follow its instructions.${suffix}`;
}

export function buildTaskPromptWithRules(prompt: string, rules: string | null): string {
    const base = String(prompt ?? '');
    if (!rules || !rules.trim()) return base;
    if (base.includes('PONYTAIL MODE ACTIVE')) return base;
    return base + '\n\n' + rules;
}
