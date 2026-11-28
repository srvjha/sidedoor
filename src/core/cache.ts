import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { cacheDir } from './paths.js';

export interface CachedResponse {
  t: number;
  status: number;
  url: string;
  contentType: string;
  text: string;
}

const MAX_ENTRY_BYTES = 8 * 1024 * 1024;

function keyPath(key: string): string {
  const h = createHash('sha256').update(key).digest('hex');
  return join(cacheDir(), 'http', h.slice(0, 2), `${h.slice(2)}.json`);
}

export function cacheGet(key: string, ttlS: number): CachedResponse | null {
  if (ttlS <= 0) return null;
  try {
    const raw = readFileSync(keyPath(key), 'utf8');
    const entry = JSON.parse(raw) as CachedResponse;
    if (Date.now() - entry.t > ttlS * 1000) return null;
    return entry;
  } catch {
    return null;
  }
}

export function cachePut(key: string, entry: CachedResponse): void {
  if (entry.text.length > MAX_ENTRY_BYTES) return;
  try {
    const p = keyPath(key);
    mkdirSync(join(p, '..'), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(entry));
    renameSync(tmp, p);
  } catch {
    // Cache is best-effort; a read-only home must not break the CLI.
  }
}

export function cacheClear(): boolean {
  const dir = join(cacheDir(), 'http');
  if (!existsSync(dir)) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}

/** Host cooldowns: once a host says rate_limited we stop calling it until the cooldown ends. */
type Cooldowns = Record<string, { until: number; reason: string }>;

function cooldownPath(): string {
  return join(cacheDir(), 'cooldowns.json');
}

let memCooldowns: Cooldowns | null = null;

function loadCooldowns(): Cooldowns {
  if (memCooldowns) return memCooldowns;
  try {
    memCooldowns = JSON.parse(readFileSync(cooldownPath(), 'utf8')) as Cooldowns;
  } catch {
    memCooldowns = {};
  }
  return memCooldowns;
}

export function getCooldown(host: string): { until: number; reason: string } | null {
  if (process.env.SIDEDOOR_IGNORE_COOLDOWN === '1') return null;
  const c = loadCooldowns()[host];
  if (!c) return null;
  if (c.until <= Date.now()) return null;
  return c;
}

export function setCooldown(host: string, seconds: number, reason: string): void {
  const all = loadCooldowns();
  const now = Date.now();
  for (const [h, v] of Object.entries(all)) if (v.until <= now) delete all[h];
  all[host] = { until: now + seconds * 1000, reason };
  try {
    mkdirSync(cacheDir(), { recursive: true });
    writeFileSync(cooldownPath(), JSON.stringify(all));
  } catch {
    // best effort
  }
}

export function resetStateForTests(): void {
  memCooldowns = {};
}
