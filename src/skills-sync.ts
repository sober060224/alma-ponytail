import fs from 'node:fs';
import path from 'node:path';

export const MANAGED_MARKER = '.alma-ponytail-managed';
export const MANAGED_MARKER_CONTENT = 'managed by alma-ponytail\n';

export const SKILL_NAMES = [
    'ponytail',
    'ponytail-audit',
    'ponytail-debt',
    'ponytail-gain',
    'ponytail-help',
    'ponytail-review',
    'ponytail-task-to-pr',
] as const;

export interface SkillSyncResult {
    installed: string[];
    updated: string[];
    skipped: Array<{ name: string; reason: string }>;
}

function copyDirContents(src: string, dest: string) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name);
        const d = path.join(dest, entry.name);
        if (entry.isDirectory()) copyDirContents(s, d);
        else fs.copyFileSync(s, d);
    }
}

export function syncSkills(vendorSkillsDir: string, almaSkillsDir: string, logger?: { info(m: string): void; warn(m: string): void }): SkillSyncResult {
    const result: SkillSyncResult = { installed: [], updated: [], skipped: [] };
    fs.mkdirSync(almaSkillsDir, { recursive: true });

    for (const name of SKILL_NAMES) {
        const srcDir = path.join(vendorSkillsDir, name);
        const destDir = path.join(almaSkillsDir, name);
        const markerPath = path.join(destDir, MANAGED_MARKER);

        if (!fs.existsSync(srcDir)) {
            result.skipped.push({ name, reason: 'missing in vendor directory' });
            logger?.warn(`ponytail skill ${name} missing in vendor: ${srcDir}`);
            continue;
        }

        const destExists = fs.existsSync(destDir);
        if (destExists) {
            // Never follow a symlink/junction: writing would modify or mark the external target (e.g. magpie library).
            if (fs.lstatSync(destDir).isSymbolicLink()) {
                result.skipped.push({ name, reason: 'symbolic link or junction' });
                logger?.warn(`ponytail skill ${name} skipped: ${destDir} is a symlink/junction; left untouched`);
                continue;
            }
            const isManaged = fs.existsSync(markerPath) && fs.statSync(markerPath).isFile();
            if (!isManaged) {
                result.skipped.push({ name, reason: 'existing directory without managed marker' });
                logger?.warn(`ponytail skill ${name} skipped: ${destDir} exists without ${MANAGED_MARKER}; left untouched`);
                continue;
            }
            copyDirContents(srcDir, destDir);
            fs.writeFileSync(markerPath, MANAGED_MARKER_CONTENT, 'utf8');
            result.updated.push(name);
        } else {
            copyDirContents(srcDir, destDir);
            fs.writeFileSync(markerPath, MANAGED_MARKER_CONTENT, 'utf8');
            result.installed.push(name);
        }
    }

    logger?.info(`ponytail skills sync: installed=${result.installed.length} updated=${result.updated.length} skipped=${result.skipped.length}`);
    return result;
}
