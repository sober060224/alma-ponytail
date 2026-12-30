import type { RuntimeMode } from './command-parser';

export const START_MARKER = '<!-- alma-ponytail:start -->';
export const END_MARKER = '<!-- alma-ponytail:end -->';

// Remove only regions inside a matched marker pair; never touch unpaired markers or bare text.
export function stripPonytailBlock(text: string): string {
    let out = text;
    for (;;) {
        const s = out.indexOf(START_MARKER);
        if (s < 0) return out;
        const e = out.indexOf(END_MARKER, s + START_MARKER.length);
        if (e < 0) return out;
        let left = out.slice(0, s);
        let right = out.slice(e + END_MARKER.length);
        if (left.endsWith('\n\n') && right === '') left = left.slice(0, -2);
        else if (right.startsWith('\n\n')) right = right.slice(2);
        out = left + right;
    }
}
export interface InstructionsProvider {
    getPonytailInstructions(mode: string): string;
}

// Fail-open: a broken instruction provider must never block a reply.
export function buildSystemPromptAppend(instructions: InstructionsProvider, mode: RuntimeMode): string | null {
    if (mode === 'off') return null;
    try {
        const text = instructions.getPonytailInstructions(mode);
        return typeof text === 'string' && text.trim() ? text : null;
    } catch {
        return null;
    }
}
