import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configDir } from './paths.js';
import { SidedoorError } from './types.js';

export interface XLogin {
  enabled: boolean;
  accepted_at: string;
  auth_token: string;
  ct0: string;
}

export interface Config {
  version: 1;
  logins: {
    x?: XLogin;
  };
}

export const LOGIN_SOURCES = ['x'] as const;
export type LoginSource = (typeof LOGIN_SOURCES)[number];

export function configPath(): string {
  return join(configDir(), 'config.json');
}

export function loadConfig(): Config {
  const p = configPath();
  if (!existsSync(p)) return { version: 1, logins: {} };
  try {
    const c = JSON.parse(readFileSync(p, 'utf8')) as Config;
    if (!c.logins) c.logins = {};
    return c;
  } catch {
    throw new SidedoorError('config', `cannot parse ${p}; fix it or delete it and run "sidedoor login" again`);
  }
}

export function saveConfig(c: Config): void {
  const dir = configDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Windows: POSIX modes are not supported; the file lives in the user profile.
  }
  const p = configPath();
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, p);
  try {
    chmodSync(p, 0o600);
  } catch {
    // see above
  }
}

/** Returns the X login only when the user explicitly enabled it with `sidedoor login x`. */
export function xLogin(): XLogin | null {
  if (process.env.SIDEDOOR_DISABLE_LOGINS === '1') return null;
  let c: Config;
  try {
    c = loadConfig();
  } catch {
    return null;
  }
  const x = c.logins.x;
  if (!x || !x.enabled || !x.auth_token || !x.ct0) return null;
  return x;
}

export function configModeWarning(): string | null {
  if (process.platform === 'win32') return null;
  const p = configPath();
  if (!existsSync(p)) return null;
  const mode = statSync(p).mode & 0o777;
  return mode & 0o077 ? `${p} is readable by other users (mode ${mode.toString(8)}); run: chmod 600 "${p}"` : null;
}
