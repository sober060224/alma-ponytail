import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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

export function readDefaultMode(stateDir: string, env: NodeJS.ProcessEnv = process.env): DefaultModeResolution {
    const configPath = pluginConfigPath(stateDir);
    const envMode = env[DEFAULT_MODE_ENV];
    if (isRuntimeMode(envMode?.trim().toLowerCase())) {
        return { mode: envMode.trim().toLowerCase() as RuntimeMode, source: 'env', configPath };
    }
    try {
        const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
        const parsed = JSON.parse(raw);
        if (isRuntimeMode(parsed?.defaultMode)) {
            return { mode: parsed.defaultMode, source: 'config', configPath };
        }
    } catch {
        // Missing or invalid config.json falls back to full.
    }
    return { mode: DEFAULT_MODE, source: 'fallback', configPath };
}

export function writeDefaultModeFile(stateDir: string, mode: RuntimeMode): string {
    if (!isRuntimeMode(mode)) throw new Error('Invalid default mode: ' + String(mode));
    const configPath = pluginConfigPath(stateDir);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    let existing: Record<string, unknown> = {};
    try {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed;
    } catch {
        // Fresh or unreadable config starts from an empty object.
    }
    existing.defaultMode = mode;
    fs.writeFileSync(configPath, JSON.stringify(existing, null, 2) + '\n', 'utf8');
    return configPath;
}

function resolveBooleanFlag(stateDir: string, envName: string, configKey: string, env: NodeJS.ProcessEnv): boolean {
    const rawEnv = env[envName];
    if (rawEnv !== undefined) {
        return !['', '0', 'false', 'no'].includes(rawEnv.trim().toLowerCase());
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(pluginConfigPath(stateDir), 'utf8').replace(/^\uFEFF/, ''));
        return parsed?.[configKey] === true;
    } catch {
        return false;
    }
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
