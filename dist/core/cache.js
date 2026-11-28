import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { cacheDir } from './paths.js';
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
function keyPath(key) {
    const h = createHash('sha256').update(key).digest('hex');
    return join(cacheDir(), 'http', h.slice(0, 2), `${h.slice(2)}.json`);
}
export function cacheGet(key, ttlS) {
    if (ttlS <= 0)
        return null;
    try {
        const raw = readFileSync(keyPath(key), 'utf8');
        const entry = JSON.parse(raw);
        if (Date.now() - entry.t > ttlS * 1000)
            return null;
        return entry;
    }
    catch {
        return null;
    }
}
export function cachePut(key, entry) {
    if (entry.text.length > MAX_ENTRY_BYTES)
        return;
    try {
        const p = keyPath(key);
        mkdirSync(join(p, '..'), { recursive: true });
        const tmp = `${p}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(entry));
        renameSync(tmp, p);
    }
    catch {
        // Cache is best-effort; a read-only home must not break the CLI.
    }
}
export function cacheClear() {
    const dir = join(cacheDir(), 'http');
    if (!existsSync(dir))
        return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
}
function cooldownPath() {
    return join(cacheDir(), 'cooldowns.json');
}
let memCooldowns = null;
function loadCooldowns() {
    if (memCooldowns)
        return memCooldowns;
    try {
        memCooldowns = JSON.parse(readFileSync(cooldownPath(), 'utf8'));
    }
    catch {
        memCooldowns = {};
    }
    return memCooldowns;
}
export function getCooldown(host) {
    if (process.env.SIDEDOOR_IGNORE_COOLDOWN === '1')
        return null;
    const c = loadCooldowns()[host];
    if (!c)
        return null;
    if (c.until <= Date.now())
        return null;
    return c;
}
export function setCooldown(host, seconds, reason) {
    const all = loadCooldowns();
    const now = Date.now();
    for (const [h, v] of Object.entries(all))
        if (v.until <= now)
            delete all[h];
    all[host] = { until: now + seconds * 1000, reason };
    try {
        mkdirSync(cacheDir(), { recursive: true });
        writeFileSync(cooldownPath(), JSON.stringify(all));
    }
    catch {
        // best effort
    }
}
export function resetStateForTests() {
    memCooldowns = {};
}
