import type { RuntimeMode } from './command-parser';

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
