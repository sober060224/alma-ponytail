import fs from 'node:fs';

export function readJsonSafe(file: string): unknown | null {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

export function buildStatus(mode: string, lastInject: unknown | null, lastModeChange: unknown | null) {
    return { mode, lastInject, lastModeChange };
}
