import fs from 'node:fs';
import type { DefaultModeResolution } from './config';
import type { RuntimeMode } from './command-parser';

export function readJsonSafe(file: string): unknown | null {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

export function formatModeStatusReport(currentMode: string, defaultInfo: DefaultModeResolution): string {
    return `Ponytail status — current thread level: ${currentMode} | default level: ${defaultInfo.mode} (source: ${defaultInfo.source})`;
}

export function buildStatus(
    mode: string,
    defaultInfo: DefaultModeResolution,
    lastInject: unknown | null,
    lastModeChange: unknown | null,
    skillSync: unknown | null,
) {
    return {
        mode,
        defaultMode: defaultInfo.mode,
        defaultSource: defaultInfo.source,
        configPath: defaultInfo.configPath,
        skills: skillSync,
        lastInject,
        lastModeChange,
    };
}

// Live check: statusBar.text = '' keeps the host item visible (blank), so only hideStatus uses ''.
export function formatStatusBar(mode: RuntimeMode): string {
    if (mode === 'off') return '○ 🐴 ponytail: OFF';
    const icon = mode === 'lite' ? '🌿' : mode === 'ultra' ? '🔥' : '⚡';
    return `○ 🐴 ponytail: ${icon} ${mode.toUpperCase()}`;
}
