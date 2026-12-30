import fs from 'node:fs';
import path from 'node:path';
import { isRuntimeMode, type RuntimeMode } from './command-parser';
import { DEFAULT_MODE, pluginConfigPath, readDefaultMode, writeDefaultModeFile } from './config';

export { DEFAULT_MODE };

export interface ModeFlagIo {
    readModeFlag(file: string): string | null;
    writeModeFlag(file: string, mode: string): void;
}

export type LevelSource = 'thread override' | 'env' | 'config' | 'fallback';

export interface ModeStore {
    read(threadId?: string | null): RuntimeMode | null;
    write(mode: RuntimeMode, threadId?: string | null): void;
    reset(threadId?: string | null): void;
    effective(threadId?: string | null): RuntimeMode;
    effectiveInfo(threadId?: string | null): { mode: RuntimeMode; source: LevelSource };
    getDefaultMode(): RuntimeMode;
}

function safeThreadKey(threadId?: string | null): string | null {
    if (!threadId || typeof threadId !== 'string') return null;
    return threadId.replace(/[^a-zA-Z0-9_.-]/g, '_');
}

export function createModeStore(stateDir: string, io: ModeFlagIo): ModeStore {
    const legacyFile = path.join(stateDir, 'mode');
    const threadsDir = path.join(stateDir, 'threads');

    // One-time migration: legacy global `mode` leaves runtime resolution and is read
    // only when config.json has no valid defaultMode yet.
    try {
        let hasConfigDefault = false;
        try {
            const parsed = JSON.parse(fs.readFileSync(pluginConfigPath(stateDir), 'utf8').replace(/^\uFEFF/, ''));
            hasConfigDefault = isRuntimeMode(parsed?.defaultMode);
        } catch { /* missing or unreadable config */ }
        if (!hasConfigDefault) {
            const legacy = io.readModeFlag(legacyFile);
            if (isRuntimeMode(legacy)) writeDefaultModeFile(stateDir, legacy);
        }
    } catch { /* protected config: keep running without migration */ }

    const threadFile = (threadId?: string | null): string | null => {
        const key = safeThreadKey(threadId);
        return key ? path.join(threadsDir, key + '.mode') : null;
    };
    const readSpecific = (threadId?: string | null): RuntimeMode | null => {
        const file = threadFile(threadId);
        if (!file) return null;
        const specific = io.readModeFlag(file);
        return isRuntimeMode(specific) ? specific : null;
    };
    const getDefaultMode = () => readDefaultMode(stateDir).mode;

    return {
        read: (threadId) => readSpecific(threadId),
        write(mode, threadId) {
            if (!isRuntimeMode(mode)) throw new Error('Invalid ponytail mode: ' + String(mode));
            const file = threadFile(threadId);
            if (!file) return; // Never create __default__.mode for missing thread ids.
            io.writeModeFlag(file, mode);
        },
        reset(threadId) {
            const file = threadFile(threadId);
            if (file) fs.rmSync(file, { force: true });
        },
        effective(threadId) {
            return readSpecific(threadId) ?? getDefaultMode();
        },
        effectiveInfo(threadId) {
            const specific = readSpecific(threadId);
            if (specific) return { mode: specific, source: 'thread override' };
            const def = readDefaultMode(stateDir);
            return { mode: def.mode, source: def.source };
        },
        getDefaultMode,
    };
}
