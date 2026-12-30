export type RuntimeMode = 'off' | 'lite' | 'full' | 'ultra';

export type ParsedCommand =
    | { kind: 'set'; mode: RuntimeMode }
    | { kind: 'report' }
    | { kind: 'deactivate' };

export function isRuntimeMode(value: unknown): value is RuntimeMode {
    return value === 'off' || value === 'lite' || value === 'full' || value === 'ultra';
}

// Alma prepends "[Message sent-at: ...]\n" to user text before hooks see it.
export function extractUserPrompt(content: string): string {
    return String(content ?? '')
        .replace(/^\s*(?:\[Message sent-at:[^\]]*\]\s*)+/, '')
        .trim();
}

const COMMAND_RE = /^[/@$]ponytail(?::ponytail)?(?:\s+(\S+))?(?=\s|$)/i;

export function parsePonytailCommand(content: string): ParsedCommand | null {
    const text = extractUserPrompt(content);
    if (!text) return null;

    const command = text.match(COMMAND_RE);
    if (command) {
        const arg = (command[1] || '').toLowerCase();
        if (!arg) return { kind: 'report' };
        if (isRuntimeMode(arg)) return { kind: 'set', mode: arg };
        return null;
    }

    // Deactivation only as a standalone command; "add a normal mode toggle" must not turn it off.
    const plain = text.toLowerCase().replace(/[.!?\s]+$/, '');
    if (plain === 'stop ponytail' || plain === 'normal mode') return { kind: 'deactivate' };

    return null;
}
