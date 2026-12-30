import path from 'node:path';
import { isRuntimeMode, type RuntimeMode } from './command-parser';
import { DEFAULT_MODE, readDefaultMode } from './config';

export { DEFAULT_MODE };

export interface ModeFlagIo {
    readModeFlag(file: string): string | null;
    writeModeFlag(file: string, mode: string): void;
}

export interface ModeStore {
    read(threadId?: string | null): RuntimeMode | null;
    write(mode: RuntimeMode, threadId?: string | null): void;
    effective(threadId?: string | null): RuntimeMode;
    getDefaultMode(): RuntimeMode;
}

const FALLBACK_THREAD_KEY = '__default__';

function safeThreadKey(threadId?: string | null): string {
    if (!threadId || typeof threadId !== 'string') return FALLBACK_THREAD_KEY;
    return threadId.replace(/[^a-zA-Z0-9_.-]/g, '_');
}

export function createModeStore(stateDir: string, io: ModeFlagIo): ModeStore {
    // v1 layout used a single mode file; v0.1.0 keeps per-thread flags under threads/<key>
    // and reads a legacy global `mode` file as a fallback so old installs keep their level.
    const legacyFile = path.join(stateDir, 'mode');
    const threadsDir = path.join(stateDir, 'threads');

    const threadFile = (threadId?: string | null) => path.join(threadsDir, safeThreadKey(threadId) + '.mode');

    const read = (threadId?: string | null): RuntimeMode | null => {
        const specific = io.readModeFlag(threadFile(threadId));
        if (isRuntimeMode(specific)) return specific;
        const legacy = io.readModeFlag(legacyFile);
        return isRuntimeMode(legacy) ? legacy : null;
    };

    const getDefaultMode = () => readDefaultMode(stateDir).mode;

    return {
        read,
        write(mode, threadId) {
            if (!isRuntimeMode(mode)) throw new Error('Invalid ponytail mode: ' + String(mode));
            // Write "off" literally (deleting would fall back to default). Also clear a stale
            // legacy single-flag file on write? No: keep legacy untouched, specific file wins.
            io.writeModeFlag(threadFile(threadId), mode);
        },
        effective(threadId) {
            return read(threadId) ?? getDefaultMode();
        },
        getDefaultMode,
    };
}
