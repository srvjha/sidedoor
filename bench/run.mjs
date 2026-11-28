#!/usr/bin/env node
// CLI benchmark: sidedoor vs rsrc on bench/tasks.json.
//   node bench/run.mjs [--n 3] [--arms sidedoor,rsrc] [--only id1,id2] [--rsrc /path/to/rsrc] [--sleep-ms 1500]
// For each task and run, it records exit code, ok, item count, in-window count, bytes, tokens (bytes/4), latency and a verdict:
//   pass | partial | error | false_success.
// Expected facts are checked against values fetched from upstream at run time (expect.truth), never hard-coded answers.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const N = Number(opt('n', '3'));
const ARMS = opt('arms', 'sidedoor,rsrc').split(',');
const ONLY = opt('only', '')?.split(',').filter(Boolean);
const RSRC = opt('rsrc', process.env.RSRC_BIN || 'rsrc');
const SLEEP = Number(opt('sleep-ms', '1500'));
const TIMEOUT = Number(opt('timeout-ms', '150000'));

const { tasks } = JSON.parse(readFileSync(join(here, 'tasks.json'), 'utf8'));
const selected = tasks.filter((t) => !ONLY.length || ONLY.includes(t.id));
const now = Date.now();
const day = (n) => new Date(now - n * 86400_000).toISOString().slice(0, 10);
const fill = (a) => a.map((s) => s.replace(/\{D(\d+)\}/g, (_, n) => day(Number(n))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function runCmd(bin, argv, env) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    execFile(bin, argv, { env: { ...process.env, ...env }, timeout: TIMEOUT, maxBuffer: 64 * 1024 * 1024, cwd: root }, (err, stdout, stderr) => {
      const ms = Math.round(performance.now() - t0);
      const code = err ? (typeof err.code === 'number' ? err.code : err.killed ? 'timeout' : 'spawn_error') : 0;
      resolve({ code, stdout: stdout ?? '', stderr: (stderr ?? '').slice(0, 2000), ms });
    });
  });
}

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&#x27;|[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/https?:\/\/t\.co\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
}

async function fetchTruth(t) {
  const tr = t.expect?.truth;
  if (!tr) return null;
  try {
    const r = await fetch(tr.url, { headers: { 'user-agent': 'sidedoor-bench/0.1 (+https://github.com/srvjha/sidedoor)' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { error: `HTTP ${r.status}` };
    let v = getPath(await r.json(), tr.path);
    if (typeof v !== 'string' || !v) return { error: `no value at ${tr.path}` };
    v = norm(v);
    if (tr.prefix) v = v.slice(0, tr.prefix);
    return { value: v };
  } catch (e) {
    return { error: String(e?.message ?? e).slice(0, 120) };
  }
}

/** Normalize either tool's item to {id,url,title,text,author,date,kind,source}. */
function normItem(i) {
  return {
    id: String(i.id ?? ''),
    url: String(i.url ?? ''),
    title: i.title ?? '',
    text: typeof i.text === 'string' ? i.text : '',
    author: typeof i.author === 'string' ? i.author : (i.author?.handle ?? i.author?.name ?? ''),
    date: i.created_at ?? i.published_at ?? i.date ?? null,
    kind: i.kind ?? null,
    source: i.source ?? null,
  };
}

function windowOf(e) {
  if (e.window_days) return { since: now - e.window_days * 86400_000, until: now + 3600_000 };
  if (e.window) return { since: Date.parse(`${e.window.since}T00:00:00Z`), until: Date.parse(`${e.window.until}T00:00:00Z`) };
  return null;
}

function evaluate(task, res, truth) {
  const e = task.expect ?? {};
  let env = null;
  try {
    env = JSON.parse(res.stdout);
  } catch {
    // not JSON
  }
  const rawItems = Array.isArray(env?.items) ? env.items : [];
  const items = rawItems.map(normItem);
  const ok = env?.ok === true;
  const errCode = env?.error?.code ?? env?.error?.type ?? null;
  const out = { exit: res.code, ok, error_code: errCode, items: items.length, in_window: null, dated: null, bytes: Buffer.byteLength(res.stdout), ms: res.ms, facts: {} };
  out.tokens = Math.round(out.bytes / 4);

  if (e.expect_error) {
    const isErr = !ok && items.length === 0;
    const right = isErr && e.expect_error.some((c) => String(errCode ?? '').includes(c));
    out.facts.expected_error = right ? 'pass' : isErr ? `wrong code ${errCode}` : 'fail';
    out.verdict = right ? 'pass' : isErr ? 'partial' : items.length ? 'false_success' : 'error';
    return out;
  }
  if (!env) {
    out.verdict = 'error';
    out.reason = `non-JSON output (exit ${res.code}) ${res.stderr.slice(0, 160)}`;
    return out;
  }
  if (!items.length) {
    out.verdict = 'error';
    out.reason = errCode ? `${errCode}: ${String(env.error?.message ?? '').slice(0, 160)}` : 'no items';
    return out;
  }

  const hay = items.map((i) => norm(`${i.title} ${i.text} ${i.author} ${i.url}`));
  const strict = []; // wrong or empty item while claiming success = false_success (not-found page, sign-up page, wrong post)
  const soft = []; // failures here = partial
  if (e.min_items) (items.length >= e.min_items ? null : soft.push('min_items'), (out.facts.min_items = items.length >= e.min_items ? 'pass' : `${items.length}<${e.min_items}`));
  if (e.contains_id) {
    const hit = items.some((i) => i.id === e.contains_id || i.id.endsWith(e.contains_id) || i.url.includes(e.contains_id));
    out.facts.contains_id = hit ? 'pass' : 'fail';
    if (!hit) strict.push('contains_id');
  }
  if (e.text_includes_any) {
    const hit = e.text_includes_any.some((w) => hay.some((h) => h.includes(norm(w))));
    out.facts.text_includes_any = hit ? 'pass' : 'fail';
    if (!hit) strict.push('text_includes_any');
  }
  if (e.text_includes_all) {
    const hit = e.text_includes_all.every((w) => hay.some((h) => h.includes(norm(w))));
    out.facts.text_includes_all = hit ? 'pass' : 'fail';
    if (!hit) soft.push('text_includes_all');
  }
  if (e.author_or_url) {
    const hit = items.some((i) => norm(i.author).includes(e.author_or_url) || norm(i.url).includes(`/${e.author_or_url}/`));
    out.facts.author_or_url = hit ? 'pass' : 'fail';
    if (!hit) strict.push('author_or_url');
  }
  if (e.kind) {
    const share = items.filter((i) => i.kind === e.kind).length / items.length;
    out.facts.kind = share >= 0.8 ? 'pass' : `only ${Math.round(share * 100)}% ${e.kind}`;
    if (share < 0.8) strict.push('kind');
  }
  if (e.min_sources) {
    const n = new Set(items.map((i) => i.source)).size;
    out.facts.min_sources = n >= e.min_sources ? 'pass' : `${n}<${e.min_sources}`;
    if (n < e.min_sources) soft.push('min_sources');
  }
  const w = windowOf(e);
  if (w) {
    const dated = items.filter((i) => i.date && Number.isFinite(Date.parse(i.date)));
    const inw = dated.filter((i) => {
      const t = Date.parse(i.date);
      return t >= w.since - 86400_000 && t < w.until + 86400_000; // 1-day grace for day-precision dates
    });
    out.dated = dated.length;
    out.in_window = inw.length;
    if (!dated.length) {
      out.facts.window = 'no dates';
      soft.push('window');
    } else {
      const ratio = inw.length / dated.length;
      out.facts.window = ratio >= 0.8 ? 'pass' : `${inw.length}/${dated.length} in window`;
      if (ratio < 0.8) soft.push('window'); // right rows mixed with out-of-window rows = partial (rsrc's own definition)
    }
  }
  if (e.truth) {
    if (truth?.value) {
      const hit = hay.some((h) => h.includes(truth.value));
      out.facts.truth = hit ? 'pass' : 'fail';
      if (!hit) soft.push('truth'); // right item, a fact missing = partial
    } else out.facts.truth = `skipped (${truth?.error ?? 'no truth'})`;
  }
  // A false success needs a success claim: ok=true (or exit 0). An error envelope that carries some items is partial at worst.
  const claimed = ok || res.code === 0;
  out.verdict = strict.length ? (claimed ? 'false_success' : 'partial') : soft.length || !claimed ? 'partial' : 'pass';
  if (strict.length || soft.length || !claimed) out.reason = [...strict, ...soft, ...(claimed ? [] : [`error envelope${errCode ? ` (${errCode})` : ''} with ${items.length} items`])].join(', ');
  return out;
}

const median = (a) => {
  const s = a.filter((x) => typeof x === 'number').sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
const RANK = { pass: 3, partial: 2, false_success: 1, error: 0, no_command: -1 };
function aggregateVerdict(vs) {
  const c = {};
  for (const v of vs) c[v] = (c[v] ?? 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1] || RANK[a[0]] - RANK[b[0]])[0][0]; // majority; ties go to the worse verdict
}

const results = [];
console.error(`bench: ${selected.length} tasks x ${N} runs x arms [${ARMS.join(', ')}]`);
for (const task of selected) {
  const truth = await fetchTruth(task);
  const row = { id: task.id, source: task.source, question: task.question, truth, arms: {} };
  for (const arm of ARMS) {
    const cmd = arm === 'rsrc' ? task.rsrc : task.sidedoor;
    if (!cmd) {
      row.arms[arm] = { unsupported: true, runs: [], verdict: 'no_command', reason: `${arm} has no command for this task` };
      continue;
    }
    row.arms[arm] = { command: fill(cmd), runs: [] };
  }
  for (let i = 0; i < N; i++) {
    for (const arm of ARMS) {
      const a = row.arms[arm];
      if (a.unsupported) continue;
      const res = arm === 'rsrc' ? await runCmd(RSRC, a.command, {}) : await runCmd(process.execPath, [join(root, 'bin/sidedoor.js'), ...a.command], { SIDEDOOR_NO_CACHE: '1' });
      const ev = evaluate(task, res, truth);
      a.runs.push(ev);
      console.error(`  ${task.id} [${arm} #${i + 1}] ${ev.verdict} exit=${ev.exit} items=${ev.items} ${ev.tokens}tok ${ev.ms}ms${ev.reason ? ` (${ev.reason})` : ''}`);
      await sleep(SLEEP);
    }
  }
  for (const arm of ARMS) {
    const a = row.arms[arm];
    if (a.unsupported) continue;
    a.verdict = aggregateVerdict(a.runs.map((r) => r.verdict));
    a.median = { ms: median(a.runs.map((r) => r.ms)), tokens: median(a.runs.map((r) => r.tokens)), items: median(a.runs.map((r) => r.items)), in_window: median(a.runs.map((r) => r.in_window)) };
  }
  results.push(row);
}

// ---------- summary ----------
const summary = {};
for (const arm of ARMS) {
  const v = { pass: 0, partial: 0, false_success: 0, error: 0, no_command: 0 };
  for (const r of results) v[r.arms[arm].verdict]++;
  summary[arm] = { ...v, tasks: results.length, supported: results.length - v.no_command };
}
const both = results.filter((r) => ARMS.every((a) => r.arms[a].verdict === 'pass'));
for (const arm of ARMS) {
  summary[arm].median_tokens_on_shared_passes = median(both.map((r) => r.arms[arm].median.tokens));
  summary[arm].median_ms_on_shared_passes = median(both.map((r) => r.arms[arm].median.ms));
  summary[arm].false_success_runs = results.reduce((n, r) => n + (r.arms[arm].runs ?? []).filter((x) => x.verdict === 'false_success').length, 0);
}

const stamp = new Date(now).toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = join(here, 'results');
mkdirSync(outDir, { recursive: true });
const doc = { generated_at: new Date(now).toISOString(), n: N, arms: ARMS, node: process.version, summary, shared_pass_tasks: both.map((r) => r.id), results };
writeFileSync(join(outDir, `cli-${stamp}.json`), JSON.stringify(doc, null, 1));
writeFileSync(join(outDir, 'latest.json'), JSON.stringify(doc, null, 1));

const cell = (a) => {
  if (!a) return '-';
  if (a.unsupported) return 'unsupported';
  const m = a.median;
  return `**${a.verdict}** · ${m.items} items${m.in_window != null ? ` (${m.in_window} in window)` : ''} · ${m.tokens} tok · ${(m.ms / 1000).toFixed(1)}s`;
};
let md = `# sidedoor vs rsrc: CLI bench\n\nRun ${doc.generated_at}, N=${N} run(s) per arm, node ${process.version}. Verdict is the majority over runs (ties go to the worse). Cells show medians.\n\n`;
md += `| arm | pass | partial | false_success | error | no command | median tokens (shared passes) | median latency (shared passes) |\n|---|---|---|---|---|---|---|---|\n`;
for (const arm of ARMS) {
  const s = summary[arm];
  md += `| ${arm} | ${s.pass}/${s.tasks} | ${s.partial} | ${s.false_success} | ${s.error} | ${s.no_command} | ${s.median_tokens_on_shared_passes ?? '-'} | ${s.median_ms_on_shared_passes != null ? `${(s.median_ms_on_shared_passes / 1000).toFixed(1)}s` : '-'} |\n`;
}
md += `\nShared passes (both arms pass): ${both.length} task(s): ${both.map((r) => r.id).join(', ') || 'none'}.\n\n`;
md += `| task | ${ARMS.join(' | ')} |\n|---|${ARMS.map(() => '---').join('|')}|\n`;
for (const r of results) md += `| ${r.id} | ${ARMS.map((a) => cell(r.arms[a])).join(' | ')} |\n`;
md += `\n## Failure reasons\n\n`;
for (const r of results)
  for (const arm of ARMS) {
    const a = r.arms[arm];
    const reasons = a.unsupported ? [a.reason] : [...new Set(a.runs.filter((x) => x.verdict !== 'pass').map((x) => x.reason ?? `${x.verdict}${x.error_code ? ` (${x.error_code})` : ''}`))];
    if (reasons.length) md += `- **${r.id}** / ${arm}: ${reasons.join('; ')}\n`;
  }
writeFileSync(join(outDir, `cli-${stamp}.md`), md);
writeFileSync(join(outDir, 'latest.md'), md);
console.log(md);
