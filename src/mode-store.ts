import path from 'node:path';
import { isRuntimeMode, type RuntimeMode } from './command-parser';

export const DEFAULT_MODE: RuntimeMode = 'full';

export interface ModeFlagIo {
    readModeFlag(file: string): string | null;
    writeModeFlag(file: string, mode: string): void;
}

export interface ModeStore {
    read(): RuntimeMode | null;
    write(mode: RuntimeMode): void;
    effective(): RuntimeMode;
}

export function createModeStore(stateDir: string, io: ModeFlagIo): ModeStore {
    const file = path.join(stateDir, 'mode');

    const read = (): RuntimeMode | null => {
        const mode = io.readModeFlag(file);
        return isRuntimeMode(mode) ? mode : null;
    };

    return {
        read,
        write(mode) {
            if (!isRuntimeMode(mode)) throw new Error('Invalid ponytail mode: ' + String(mode));
            // "off" is written as a value, not deleted: an absent flag would fall back to DEFAULT_MODE.
            io.writeModeFlag(file, mode);
        },
        effective: () => read() ?? DEFAULT_MODE,
    };
}
