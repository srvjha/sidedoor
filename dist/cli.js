import { Ctx } from './core/context.js';
import { cacheClear } from './core/cache.js';
import { DEFAULT_MAX_CHARS, DEFAULT_TEXT_CAP, applyCursor, decodeCursor, parseFormat, render } from './core/format.js';
import { settings, VERSION } from './core/http.js';
import { SidedoorError, exitCodeFor, toErrorInfo } from './core/types.js';
import { SOURCES, findSource, DEFAULT_SEARCH, SEARCHABLE } from './sources/index.js';
import { multiSearch } from './search.js';
import { runCheck } from './check.js';
import { login, logout, status as loginStatus } from './login.js';
import { webRead } from './sources/web.js';
const BOOLEAN_FLAGS = new Set(['raw', 'no-cache', 'cache', 'help', 'verbose', 'i-accept-the-risk', 'live', 'remote', 'no-transcript', 'version', 'quiet']);
const SHORT = { n: 'limit', h: 'help', v: 'version', f: 'format' };
export function parseArgs(argv) {
    const positional = [];
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--') {
            positional.push(...argv.slice(i + 1));
            break;
        }
        if (a.startsWith('--') || (/^-[a-z]$/i.test(a) && SHORT[a.slice(1)])) {
            let name = a.startsWith('--') ? a.slice(2) : SHORT[a.slice(1)];
            let value;
            const eq = name.indexOf('=');
            if (eq >= 0) {
                value = name.slice(eq + 1);
                name = name.slice(0, eq);
            }
            else if (BOOLEAN_FLAGS.has(name))
                value = true;
            else {
                const nxt = argv[i + 1];
                if (nxt === undefined || (nxt.startsWith('--') && nxt.length > 2))
                    throw new SidedoorError('usage', `--${name} needs a value`);
                value = nxt;
                i++;
            }
            flags[name] = value;
        }
        else
            positional.push(a);
    }
    return { positional, flags };
}
function helpText() {
    const lines = [
        `sidedoor ${VERSION}: read and search community sites that harness web search cannot reach.`,
        '',
        'Usage:',
        '  sidedoor search "QUERY" [--sources hn,reddit,bluesky,...|default|all] [--since 7d] [--limit 30] [--sort interleave|recent|engagement]',
        '  sidedoor read URL                      route any supported URL to the right source',
        '  sidedoor <source> <command> [args] [flags]',
        '  sidedoor check [source]                live test of every capability (read vs search)',
        '  sidedoor login x | logout x | login status   OPT-IN logged-in routes (ask the user first)',
        '  sidedoor cache clear',
        '',
        'Output flags (all commands):',
        '  --format compact|json|md   compact (default) = minified JSON envelope, no raw, long texts capped per item',
        `  --max-chars N              total output budget (default ${DEFAULT_MAX_CHARS}; 0 = unlimited); overflow -> meta.next cursor`,
        '  --cursor C                 continue from meta.next (more items or the rest of a long text)',
        '  --fields a,b,c             keep only these item fields     --raw  include upstream data',
        `  --text-cap N               per-item text cap in compact/md lists (default ${DEFAULT_TEXT_CAP}; 0 = none)`,
        '  --comments N --depth D     comment-tree size for read commands',
        '  --since 7d|24h|YYYY-MM-DD  --until DATE    date window (server-side where possible, else client-side + note)',
        '  --no-cache  --cache-ttl S  --timeout S  --verbose',
        '',
        `Default search sources: ${DEFAULT_SEARCH.join(', ')}. Searchable: ${SEARCHABLE.join(', ')}.`,
        '',
        'Sources:',
    ];
    for (const s of SOURCES) {
        lines.push(`  ${s.name}${s.aliases?.length ? ` (${s.aliases.join(', ')})` : ''}: ${s.summary}`);
        for (const c of Object.values(s.commands))
            lines.push(`      sidedoor ${c.usage}`);
    }
    lines.push('', 'Exit codes: 0 items returned, 66 no items, 1 runtime error, 2 usage/config error.', 'Docs: https://github.com/srvjha/sidedoor');
    return lines.join('\n');
}
function sourceHelp(name) {
    const s = findSource(name);
    return [`${s.name}: ${s.summary}`, '', ...Object.values(s.commands).map((c) => `  sidedoor ${c.usage}\n      ${c.summary}`)].join('\n');
}
async function dispatch(positional, flags, ctx) {
    const [head, ...rest] = positional;
    if (head === 'search') {
        ctx.source = 'multi';
        ctx.command = 'search';
        const q = rest.join(' ').trim();
        if (!q)
            throw new SidedoorError('usage', 'missing QUERY. Usage: sidedoor search "QUERY" [--sources ...] [--since 7d]');
        return multiSearch(ctx, q);
    }
    if (head === 'read') {
        const url = rest[0];
        if (!url)
            throw new SidedoorError('usage', 'missing URL. Usage: sidedoor read URL');
        let u;
        try {
            u = new URL(url);
        }
        catch {
            throw new SidedoorError('usage', `not a URL: "${url}" (use sidedoor <source> read ID for ids)`);
        }
        for (const s of SOURCES) {
            const m = s.matchUrl?.(u);
            if (m) {
                ctx.source = s.name;
                ctx.command = m.command;
                return s.commands[m.command].run(ctx, m.args);
            }
        }
        ctx.source = 'web';
        ctx.command = 'read';
        return webRead(ctx, url);
    }
    if (head === 'check') {
        ctx.source = 'check';
        ctx.command = rest[0] ?? 'all';
        return runCheck(ctx, rest[0]);
    }
    if (head === 'login' || head === 'logout') {
        ctx.source = 'login';
        ctx.command = `${head} ${rest[0] ?? 'status'}`;
        const r = head === 'login' ? await login(rest[0], flags) : rest[0] === 'status' ? loginStatus() : logout(rest[0]);
        ctx.backend = 'local-config';
        return { items: [{ source: 'login', kind: 'result', id: `${head}.${rest[0] ?? 'status'}`, url: 'https://github.com/srvjha/sidedoor#opt-in-logged-in-routes', title: r.enabled ? 'enabled' : 'disabled', text: r.message }] };
    }
    if (head === 'cache') {
        if (rest[0] !== 'clear')
            throw new SidedoorError('usage', 'usage: sidedoor cache clear');
        ctx.source = 'cache';
        ctx.command = 'clear';
        const had = cacheClear();
        return { items: [{ source: 'cache', kind: 'result', id: 'cache.clear', url: 'https://github.com/srvjha/sidedoor', text: had ? 'cache cleared' : 'cache was empty' }] };
    }
    const src = findSource(head);
    if (!src)
        throw new SidedoorError('usage', `unknown command or source "${head}". Run: sidedoor --help`);
    const cmdName = rest[0];
    const cmd = cmdName ? src.commands[cmdName] : undefined;
    if (!cmd)
        throw new SidedoorError('usage', `${cmdName ? `unknown ${src.name} command "${cmdName}". ` : ''}Commands:\n${sourceHelp(src.name)}`);
    ctx.source = src.name;
    ctx.command = cmdName;
    return cmd.run(ctx, rest.slice(1));
}
export async function run(argv) {
    const started = Date.now();
    let parsed;
    const ctx = new Ctx('sidedoor', 'unknown', {});
    let format = 'compact';
    try {
        parsed = parseArgs(argv);
        format = parseFormat(parsed.flags.format);
    }
    catch (e) {
        return finish(ctx, { out: null, error: toErrorInfo(e), ctx }, 'compact', {}, started);
    }
    const { positional, flags } = parsed;
    ctx.flags = flags;
    if (flags.version)
        return { text: VERSION, code: 0 };
    if (flags.help || positional.length === 0 || positional[0] === 'help') {
        if (positional[0] && positional[0] !== 'help' && findSource(positional[0]))
            return { text: sourceHelp(positional[0]), code: 0 };
        return { text: helpText(), code: 0 };
    }
    if (positional[0] === 'sources')
        return { text: helpText(), code: 0 };
    settings.verbose = flags.verbose === true;
    if (flags['no-cache'] === true || process.env.SIDEDOOR_NO_CACHE === '1')
        settings.cacheEnabled = false;
    if (flags.cache === true)
        settings.cacheEnabled = true;
    if (typeof flags['cache-ttl'] === 'string')
        settings.cacheTtlOverride = Math.max(0, Number(flags['cache-ttl']) || 0);
    if (typeof flags.timeout === 'string')
        settings.timeoutMs = Math.max(1000, (Number(flags.timeout) || 12) * 1000);
    const cursor = decodeCursor(typeof flags.cursor === 'string' ? flags.cursor : undefined);
    ctx.upstreamCursor = cursor?.u;
    const res = { out: null, error: null, ctx };
    try {
        res.out = await dispatch(positional, flags, ctx);
        if (res.out.partialError)
            res.error = toErrorInfo(res.out.partialError);
    }
    catch (e) {
        res.error = toErrorInfo(e);
        if (e instanceof SidedoorError && e.partialItems?.length)
            res.out = { items: e.partialItems };
    }
    return finish(ctx, res, format, flags, started, cursor);
}
function finish(ctx, res, format, flags, started, cursor) {
    const notes = [...ctx.notes];
    let items = res.out?.items ?? [];
    items = applyCursor(items, cursor, notes);
    const env = {
        ok: !res.error,
        error: res.error,
        items,
        meta: {
            source: ctx.source,
            command: ctx.command,
            backend: ctx.backend,
            attempts: ctx.attempts,
            notes,
            truncated: false,
            next: null,
            ...(res.out?.total !== undefined ? { total_estimate: res.out.total } : {}),
            ...(res.error && items.length ? { partial: true } : {}),
            ...(ctx.sources ? { sources: ctx.sources } : {}),
            ms: Date.now() - started,
        },
    };
    if (ctx.sources && Object.values(ctx.sources).some((s) => !s.ok) && items.length)
        env.meta.partial = true;
    const fields = typeof flags.fields === 'string' ? flags.fields.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    const maxChars = typeof flags['max-chars'] === 'string' ? Math.max(0, Number(flags['max-chars']) || 0) : DEFAULT_MAX_CHARS;
    const textCap = typeof flags['text-cap'] === 'string' ? Math.max(0, Number(flags['text-cap']) || 0) : DEFAULT_TEXT_CAP;
    const text = render(env, { format, raw: flags.raw === true, fields, maxChars, textCap, cursor, upstreamNext: res.out?.next ?? null });
    return { text, code: exitCodeFor(env) };
}
export async function main(argv) {
    const { text, code } = await run(argv);
    await new Promise((resolve) => process.stdout.write(`${text}\n`, () => resolve()));
    return code;
}
