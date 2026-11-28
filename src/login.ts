import { createInterface } from 'node:readline';
import { configPath, loadConfig, saveConfig, LOGIN_SOURCES, configModeWarning } from './core/config.js';
import { SidedoorError } from './core/types.js';
import type { Flags } from './core/context.js';

const WARNING_X = `
  !!  OPT-IN: X search through YOUR OWN logged-in X account  !!

  What this does
    sidedoor will send your X session cookies (auth_token, ct0) with search
    requests to x.com, exactly as your browser would. Requests act AS YOU.

  Risks you accept
    - Automated use of a logged-in account may break X's Terms of Service.
    - X can rate-limit, lock, or suspend the account. Use a secondary account.
    - The cookies grant full access to the account. sidedoor stores them in
      ${'{CONFIG}'} (mode 600, never printed or logged) and sends them only to x.com.
    - This route is experimental: X changes its web client often.

  Undo at any time:  sidedoor logout x   (also log out of X in the browser to
  invalidate the cookies).
`;

const CONFIRM = 'I ACCEPT';

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    if (hidden) {
      const w = (rl as any)._writeToOutput;
      (rl as any)._writeToOutput = (s: string) => {
        if (s.includes(question)) w.call(rl, s);
        else if (s === '\r\n' || s === '\n') w.call(rl, s);
        else w.call(rl, '*');
      };
    }
    rl.question(question, (a) => {
      rl.close();
      if (hidden) process.stderr.write('\n');
      resolve(a.trim());
    });
  });
}

export interface LoginResult {
  message: string;
  enabled: boolean;
}

export async function login(source: string | undefined, flags: Flags): Promise<LoginResult> {
  if (!source || source === 'status') return status();
  if (!(LOGIN_SOURCES as readonly string[]).includes(source)) {
    throw new SidedoorError('usage', `login is only available for: ${LOGIN_SOURCES.join(', ')}. Every other source works without an account.`);
  }
  process.stderr.write(WARNING_X.replace('{CONFIG}', configPath()));
  const accepted = flags['i-accept-the-risk'] === true;
  if (!accepted) {
    if (!process.stdin.isTTY) {
      throw new SidedoorError('usage', `refusing to enable a logged-in route without an interactive confirmation. Run it in a terminal and type "${CONFIRM}", or pass --i-accept-the-risk.`);
    }
    const a = await ask(`\nType "${CONFIRM}" to enable X login (anything else cancels): `);
    if (a !== CONFIRM) return { message: 'cancelled: nothing was stored', enabled: false };
  }
  let authToken = process.env.SIDEDOOR_X_AUTH_TOKEN ?? '';
  let ct0 = process.env.SIDEDOOR_X_CT0 ?? '';
  if (!authToken || !ct0) {
    if (!process.stdin.isTTY) {
      throw new SidedoorError('usage', 'set SIDEDOOR_X_AUTH_TOKEN and SIDEDOOR_X_CT0 in the environment, or run interactively to paste them');
    }
    process.stderr.write('\nCopy the cookies from x.com in your browser (DevTools > Application > Cookies > https://x.com).\n');
    authToken ||= await ask('auth_token: ', true);
    ct0 ||= await ask('ct0: ', true);
  }
  if (!/^[0-9a-f]{20,}$/i.test(authToken) || !/^[0-9a-f]{20,}$/i.test(ct0)) {
    throw new SidedoorError('usage', 'those do not look like X cookies (expected long hex strings); nothing was stored');
  }
  const c = loadConfig();
  c.logins.x = { enabled: true, accepted_at: new Date().toISOString(), auth_token: authToken, ct0 };
  saveConfig(c);
  return { message: `X login enabled (cookies stored in ${configPath()}, mode 600). Disable with: sidedoor logout x`, enabled: true };
}

export function logout(source: string | undefined): LoginResult {
  if (!source || !(LOGIN_SOURCES as readonly string[]).includes(source)) throw new SidedoorError('usage', `usage: sidedoor logout ${LOGIN_SOURCES.join('|')}`);
  const c = loadConfig();
  const had = !!c.logins.x;
  delete c.logins.x;
  saveConfig(c);
  return { message: had ? 'X login removed; also log out of X in your browser to invalidate the cookies' : 'X login was not enabled', enabled: false };
}

export function status(): LoginResult {
  const c = loadConfig();
  const x = c.logins.x;
  const warn = configModeWarning();
  const lines = [`x: ${x?.enabled ? `ENABLED since ${x.accepted_at} (cookies stored, not shown)` : 'disabled (default)'}`];
  if (warn) lines.push(`warning: ${warn}`);
  return { message: lines.join('\n'), enabled: !!x?.enabled };
}
