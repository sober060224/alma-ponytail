import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';

const MAX_FILES = 4000;
const SRC = /\.(py|js|jsx|mjs|cjs|ts|tsx|go|rs|rb|java|kt|php|swift|cs)$/;
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|out|vendor|venv|\.venv|__pycache__|coverage|\.next|target|migrations|versions|fixtures|tests?|__tests__|spec)(\/|$)/;
const SKIP_FILE = /(^|\/)(test_[^/]*|[^/]*(_test|\.test|\.spec|\.gen|\.min|\.d)\.[a-z]+)$/;
const NAME = /^(?:type\s+)?(?:[\w$]+\s+as\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)$/;
const SAFE_PATH = /^[\w.@+$()[\]\/-]+$/;
const SHARED = /(util|helper|lib|common|shared|service|component|hook|core|model|schema|api)/i;

const PATTERNS: Record<string, RegExp[]> = {
    py: [/^(?:async\s+)?def\s+([A-Za-z]\w*)/gm, /^class\s+([A-Za-z]\w*)/gm],
    js: [/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm,
         /^export\s*\{([^}]*)\}/gm],
    go: [/^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm, /^type\s+([A-Z]\w*)/gm],
    rs: [/^pub\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+(\w+)/gm],
    rb: [/^\s*(?:def|class|module)\s+([A-Za-z][\w.]*)/gm],
    jvm: [/^\s*(?:public\s+)?(?:static\s+)?(?:final\s+)?(?:class|interface|enum|record)\s+(\w+)/gm],
};
const LANG: Record<string, string> = { py: 'py', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', go: 'go', rs: 'rs',
    rb: 'rb', java: 'jvm', kt: 'jvm', swift: 'jvm', cs: 'jvm', php: 'jvm' };

type ExecImpl = (cmd: string, args: string[], opts: any, cb: (err: any, stdout: string) => void) => any;
type Fetcher = (url: string) => Promise<any>;

function defaultFetcher(url: string): Promise<any> {
    return fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
}

async function listFiles(root: string, execImpl: ExecImpl): Promise<string[]> {
    try {
        const tracked = await new Promise<string>((resolve, reject) => {
            execImpl('git', ['ls-files'], { cwd: root, encoding: 'utf8', timeout: 3000, maxBuffer: 64 * 1024 * 1024 },
                (err: any, stdout: string) => (err ? reject(err) : resolve(stdout)));
        });
        const files = tracked.split('\n').filter(Boolean).slice(0, MAX_FILES * 5);
        if (files.length) return files;
    } catch { /* not a git repo or timeout: async walk below */ }
    const out: string[] = [];
    async function walk(dir: string, depth: number): Promise<void> {
        if (depth > 6 || out.length > MAX_FILES * 5) return;
        let entries: any[];
        try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
            if (ent.name.startsWith('.')) continue;
            const full = path.join(dir, ent.name);
            const rel = path.relative(root, full).replace(/\\/g, '/');
            if (ent.isDirectory()) {
                if (!SKIP_DIR.test(rel + '/')) await walk(full, depth + 1);
            } else {
                out.push(rel);
            }
        }
    }
    await walk(root, 0);
    return out;
}

function namesIn(file: string, text: string): string[] {
    const lang = LANG[path.extname(file).slice(1)];
    const names: string[] = [];
    for (const re of PATTERNS[lang] || []) {
        re.lastIndex = 0;
        for (const m of text.matchAll(re)) {
            for (const part of m[1].split(',')) {
                const n = part.trim().match(NAME)?.[1];
                if (n && !n.startsWith('_') && !names.includes(n)) names.push(n);
            }
        }
    }
    return names;
}

// ponytail: regex, not a parser; misses nested/dynamic definitions.
export async function scanWorkspace(root: string, opts?: { execFileImpl?: ExecImpl }): Promise<string> {
    const rawBudget = Number(process.env.PONYTAIL_MAP_CHARS);
    const budget = Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : 2000;
    const execImpl = opts?.execFileImpl || (execFile as unknown as ExecImpl);
    const files = (await listFiles(root, execImpl))
        .filter((f) => SAFE_PATH.test(f) && SRC.test(f) && !SKIP_DIR.test(f) && !SKIP_FILE.test(f))
        .slice(0, MAX_FILES)
        .sort((a, b) => (Number(SHARED.test(b)) - Number(SHARED.test(a))) || a.localeCompare(b));
    const dirs = new Map<string, string[][]>();
    for (const f of files) {
        try {
            const text = (await fs.readFile(path.join(root, f), 'utf8')).slice(0, 65536);
            const names = namesIn(f, text);
            if (!names.length) continue;
            const dir = path.dirname(f) === '.' ? '.' : path.dirname(f);
            dirs.set(dir, [...(dirs.get(dir) || []), names]);
        } catch { continue; }
    }
    const lines: string[] = [];
    let used = 0;
    let skipped = 0;
    for (const [dir, perFile] of dirs) {
        const names = [...new Set(perFile.flatMap((n) => n.slice(0, perFile.length > 8 ? 1 : 3)))];
        const line = `${dir}/: ${names.slice(0, 30).join(', ')}${names.length > 30 ? ', ...' : ''}`;
        if (used + line.length > budget) { skipped++; continue; }
        lines.push(line);
        used += line.length + 1;
    }
    if (!lines.length) return '';
    return 'Codebase map (what already exists; reuse it, read a file only when you need its details):\n' +
        lines.join('\n') + (skipped ? `\n(${skipped} more folders not listed)` : '');
}

export interface MapServiceOptions {
    baseUrl?: string;
    fetcher?: Fetcher;
    scanner?: (root: string) => Promise<string>;
    setIntervalFn?: typeof setInterval;
    clearIntervalFn?: typeof clearInterval;
}

export function createMapService(options: MapServiceOptions = {}) {
    const baseUrl = options.baseUrl || 'http://127.0.0.1:23001';
    const fetcher = options.fetcher || defaultFetcher;
    const scanner = options.scanner || ((root: string) => scanWorkspace(root));
    const setIntervalImpl = options.setIntervalFn || setInterval;
    const clearIntervalImpl = options.clearIntervalFn || clearInterval;

    const threadToWorkspace = new Map<string, string | null>();
    const threadToPath = new Map<string, string | null>();
    const cache = new Map<string, { text: string }>();
    const inFlight = new Map<string, Promise<void>>();
    // Paths to refresh on the timer: only the last few active ones, so the set cannot grow forever.
    const recentPaths = new Set<string>();
    let disposed = false;

    async function resolveWorkspacePath(threadId: string): Promise<string | null> {
        if (disposed || !threadId) return null;
        try {
            if (!threadToPath.has(threadId)) {
                let workspaceId = threadToWorkspace.get(threadId);
                if (workspaceId === undefined) {
                    const threads = await fetcher(`${baseUrl}/api/threads?fields=list`);
                    const list = Array.isArray(threads) ? threads : (threads?.items || threads?.threads || []);
                    const found = list.find((t: any) => t?.id === threadId);
                    workspaceId = found?.workspaceId || null;
                    threadToWorkspace.set(threadId, workspaceId);
                }
                if (!workspaceId) {
                    threadToPath.set(threadId, null);
                } else {
                    const workspaces = await fetcher(`${baseUrl}/api/workspaces`);
                    const wlist = Array.isArray(workspaces) ? workspaces : (workspaces?.items || workspaces?.workspaces || []);
                    const ws = wlist.find((w: any) => w?.id === workspaceId);
                    const wsPath = typeof ws?.path === 'string' && ws.path ? ws.path : null;
                    threadToPath.set(threadId, wsPath);
                    if (wsPath && !cache.has(wsPath)) {
                        trackRecent(wsPath);
                        requestScan(wsPath);
                    }
                }
            }
            const p = threadToPath.get(threadId) || null;
            if (p) trackRecent(p);
            return p;
        } catch {
            return null;
        }
    }

    function trackRecent(p: string) {
        recentPaths.delete(p);
        recentPaths.add(p);
        if (recentPaths.size > 8) recentPaths.delete(recentPaths.values().next().value as string);
    }

    function requestScan(workspacePath: string) {
        if (disposed || inFlight.has(workspacePath)) return;
        const p = (async () => {
            try {
                const text = await scanner(workspacePath);
                if (disposed) return;
                const prev = cache.get(workspacePath);
                if (!prev || prev.text !== text) cache.set(workspacePath, { text });
            } catch { /* drop map only */ } finally {
                inFlight.delete(workspacePath);
            }
        })();
        inFlight.set(workspacePath, p);
    }

    // Synchronous in-memory lookup only: never blocks a turn on I/O.
    function getCachedForThread(threadId: string): string | null {
        const p = threadToPath.get(threadId);
        return p ? (cache.get(p)?.text ?? null) : null;
    }

    async function ensureForThread(threadId: string): Promise<void> {
        await resolveWorkspacePath(threadId);
    }

    const timer: any = setIntervalImpl(() => {
        if (disposed) return;
        for (const p of recentPaths) requestScan(p);
    }, 60_000);
    timer?.unref?.();

    return {
        resolveWorkspacePath,
        getCachedForThread,
        requestScan,
        ensureForThread,
        async whenIdle() { await Promise.allSettled([...inFlight.values()]); },
        dispose() {
            disposed = true;
            clearIntervalImpl(timer);
            threadToWorkspace.clear();
            threadToPath.clear();
            cache.clear();
            inFlight.clear();
            recentPaths.clear();
        },
    };
}
