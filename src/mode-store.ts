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
    writeLegacy(mode: RuntimeMode): void;
}

const FALLBACK_THREAD_KEY = '__default__';

function safeThreadKey(threadId?: string | null): string {
    if (!threadId || typeof threadId !== 'string') return FALLBACK_THREAD_KEY;
    return threadId.replace(/[^a-zA-Z0-9_.-]/g, '_');
}

export function createModeStore(stateDir: string, io: ModeFlagIo): ModeStore {
    const legacyFile = path.join(stateDir, 'mode');
    const threadsDir = path.join(stateDir, 'threads');

    const threadFile = (threadId?: string | null) => path.join(threadsDir, safeThreadKey(threadId) + '.mode');

    const readSpecific = (threadId?: string | null): RuntimeMode | null => {
        const specific = io.readModeFlag(threadFile(threadId));
        return isRuntimeMode(specific) ? specific : null;
    };
    const readLegacy = (): RuntimeMode | null => {
        const legacy = io.readModeFlag(legacyFile);
        return isRuntimeMode(legacy) ? legacy : null;
    };
    const getDefaultMode = () => readDefaultMode(stateDir).mode;

    return {
        read: (threadId) => readSpecific(threadId) ?? readLegacy(),
        write(mode, threadId) {
            if (!isRuntimeMode(mode)) throw new Error('Invalid ponytail mode: ' + String(mode));
            // Write "off" literally (deleting would fall back to default).
            io.writeModeFlag(threadFile(threadId), mode);
        },
        writeLegacy(mode) {
            io.writeModeFlag(legacyFile, mode);
        },
        effective(threadId) {
            // Precedence: explicit thread flag > configured/env default > legacy global file > full.
            // Legacy global `mode` must not override a user-configured default.
            return readSpecific(threadId)
                ?? (readDefaultMode(stateDir).source !== 'fallback' ? getDefaultMode() : readLegacy() ?? getDefaultMode());
        },
        getDefaultMode,
    };
}
