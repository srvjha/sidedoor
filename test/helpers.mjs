// Offline test helpers: a fetch replacement that serves recorded fixtures. No test touches the network.
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
process.env.SIDEDOOR_CACHE_DIR = mkdtempSync(join(tmpdir(), 'sidedoor-test-cache-'));
process.env.SIDEDOOR_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'sidedoor-test-config-'));
process.env.SIDEDOOR_NO_YTDLP = '1';
delete process.env.BRAVE_API_KEY;
delete process.env.GITHUB_TOKEN;
delete process.env.GH_TOKEN;

const http = await import('../dist/core/http.js');
const cache = await import('../dist/core/cache.js');
http.settings.cacheEnabled = false;
http.settings.retryBaseMs = 1;

export function fixture(rel) {
  return readFileSync(join(here, 'fixtures', rel), 'utf8');
}

export function json(rel) {
  return JSON.parse(fixture(rel));
}

/**
 * routes: Array<[RegExp | string, response]> where response is
 *   { file, status = 200, type, headers } | { body, status, type } | (url, init) => response
 * Unmatched URLs fail the test loudly so no request can slip through to the network.
 */
export function mockFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body });
    for (const [pat, resp] of routes) {
      const hit = typeof pat === 'string' ? url.includes(pat) : pat.test(url);
      if (!hit) continue;
      let r = typeof resp === 'function' ? resp(url, init) : resp;
      if (r instanceof Error) throw r;
      const body = r.file ? fixture(r.file) : (r.body ?? '');
      const type = r.type ?? (r.file?.endsWith('.json') ? 'application/json' : r.file?.endsWith('.xml') ? 'application/xml' : r.file?.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain');
      const status = r.status ?? 200;
      // The Response constructor only allows 200-599; LinkedIn really sends 999, so patch it in.
      const res = new Response(status === 204 || status === 304 ? null : body, { status: status >= 200 && status <= 599 ? status : 200, headers: { 'content-type': type, ...(r.headers ?? {}) } });
      if (status < 200 || status > 599) Object.defineProperty(res, 'status', { value: status });
      if (status < 200 || status > 599) Object.defineProperty(res, 'ok', { value: false });
      return res;
    }
    throw new Error(`unmocked URL in test: ${url}`);
  };
  http.setFetch(fn);
  cache.resetStateForTests();
  return calls;
}

export function resetFetch() {
  http.setFetch(async (url) => {
    throw new Error(`network disabled in tests: ${url}`);
  });
}

resetFetch();

export async function runCli(args) {
  const { run } = await import('../dist/cli.js');
  const r = await run(args);
  let env = null;
  try {
    env = JSON.parse(r.text);
  } catch {
    // md / help output
  }
  return { ...r, env };
}

export const NOW = Date.parse('2026-11-28T08:00:00Z');
