import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type { RuntimeMode } from './command-parser';

export const DEFAULT_MODE: RuntimeMode = 'full';
export const CONFIG_FILE_NAME = 'config.json';
export const DEFAULT_MODE_ENV = 'PONYTAIL_DEFAULT_MODE';

export function isRuntimeMode(value: unknown): value is RuntimeMode {
    return value === 'off' || value === 'lite' || value === 'full' || value === 'ultra';
}

export interface DefaultModeResolution {
    mode: RuntimeMode;
    source: 'env' | 'config' | 'fallback';
    configPath: string;
}

export function pluginConfigPath(stateDir: string): string {
    return path.join(stateDir, CONFIG_FILE_NAME);
}

// Single lenient reader for config.json: missing, unreadable, invalid JSON or a non-object
// all return null so callers fall back to their defaults.
export function readConfigObject(stateDir: string): Record<string, any> | null {
    try {
        const parsed = JSON.parse(fs.readFileSync(pluginConfigPath(stateDir), 'utf8').replace(/^\uFEFF/, ''));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

export function readDefaultMode(stateDir: string, env: NodeJS.ProcessEnv = process.env): DefaultModeResolution {
    const configPath = pluginConfigPath(stateDir);
    const envMode = env[DEFAULT_MODE_ENV];
    if (isRuntimeMode(envMode?.trim().toLowerCase())) {
        return { mode: envMode.trim().toLowerCase() as RuntimeMode, source: 'env', configPath };
    }
    const parsed = readConfigObject(stateDir);
    if (isRuntimeMode(parsed?.defaultMode)) {
        return { mode: parsed.defaultMode, source: 'config', configPath };
    }
    return { mode: DEFAULT_MODE, source: 'fallback', configPath };
}

// Writes config.json atomically; refuses symlinks, hardlinks, invalid JSON and non-object JSON
// so a bad or linked target is never truncated or replaced.
export function writeDefaultModeFile(stateDir: string, mode: RuntimeMode): string {
    if (!isRuntimeMode(mode)) throw new Error('Invalid default mode: ' + String(mode));
    const configPath = pluginConfigPath(stateDir);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    let existing: Record<string, unknown> = {};
    let lst: fs.Stats | null = null;
    try {
        lst = fs.lstatSync(configPath);
    } catch (err: any) {
        if (err?.code !== 'ENOENT') throw err;
    }
    if (lst) {
        if (lst.isSymbolicLink()) {
            const err: any = new Error('Cannot save defaultMode: config.json is a symbolic link.');
            err.code = 'PONYTAIL_CONFIG_SYMLINK';
            throw err;
        }
        if (lst.nlink > 1) {
            const err: any = new Error('Cannot save defaultMode: config.json has multiple hard links.');
            err.code = 'PONYTAIL_CONFIG_HARDLINK';
            throw err;
        }
        const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
        const parsed = JSON.parse(raw); // SyntaxError propagates; original file is left untouched.
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            const err: any = new Error('config.json must contain a valid JSON object.');
            err.code = 'PONYTAIL_CONFIG_INVALID';
            throw err;
        }
        existing = parsed;
    }
    existing.defaultMode = mode;
    const tempPath = configPath + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    try {
        fs.writeFileSync(tempPath, JSON.stringify(existing, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
        fs.renameSync(tempPath, configPath);
    } catch (err) {
        try { fs.unlinkSync(tempPath); } catch { /* preserve save error */ }
        throw err;
    }
    return configPath;
}

function resolveBooleanFlag(stateDir: string, envName: string, configKey: string, env: NodeJS.ProcessEnv): boolean {
    const rawEnv = env[envName];
    if (rawEnv !== undefined) {
        return !['', '0', 'false', 'no'].includes(rawEnv.trim().toLowerCase());
    }
    return readConfigObject(stateDir)?.[configKey] === true;
}

export function getHideStatus(stateDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
    return resolveBooleanFlag(stateDir, 'PONYTAIL_HIDE_STATUS', 'hideStatus', env);
}

export function getQuietStartup(stateDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
    return resolveBooleanFlag(stateDir, 'PONYTAIL_QUIET_STARTUP', 'quietStartup', env);
}

export function resolveAlmaSkillsDir(override?: string): string {
    if (override && override.trim()) return override;
    if (process.env.ALMA_SKILLS_DIR && process.env.ALMA_SKILLS_DIR.trim()) return process.env.ALMA_SKILLS_DIR;
    return path.join(os.homedir(), '.config', 'alma', 'skills');
}
