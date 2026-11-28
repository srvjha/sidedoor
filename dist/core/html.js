const NAMED = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    bull: '•',
    hellip: '…',
    mdash: '—',
    ndash: '–',
    rsquo: '’',
    lsquo: '‘',
    rdquo: '”',
    ldquo: '“',
    middot: '·',
    copy: '©',
    reg: '®',
    trade: '™',
};
export function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') {
            const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
        }
        const v = NAMED[e.toLowerCase()];
        return v ?? m;
    });
}
/** HTML fragment -> readable plain text with paragraph breaks and link URLs kept. */
export function htmlToText(html) {
    if (!html)
        return '';
    let s = html;
    s = s.replace(/<(script|style|noscript|template)[^>]*>[\s\S]*?<\/\1>/gi, '');
    s = s.replace(/<br\s*\/?>/gi, '\n');
    s = s.replace(/<p(\s[^>]*)?>/gi, '\n\n');
    s = s.replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr|section|article)>/gi, '\n');
    s = s.replace(/<li[^>]*>/gi, '- ');
    s = s.replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, inner) => {
        const t = inner.replace(/<[^>]+>/g, '').trim();
        const h = decodeEntities(href);
        if (!t)
            return h;
        if (t === h || h.startsWith('#') || h.startsWith('/') || t.replace(/…$/, '').length > 6 && h.includes(t.replace(/…$/, '')))
            return t;
        return `${t} (${h})`;
    });
    s = s.replace(/<[^>]+>/g, '');
    s = decodeEntities(s);
    s = s.replace(/[ \t\f\v\r]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
    return s.trim();
}
export function stripTags(s) {
    return decodeEntities(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}
/** First capture group of the first match, or undefined. */
export function pick(re, s) {
    const m = re.exec(s);
    return m ? m[1] : undefined;
}
export function attr(tag, name) {
    const m = new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag);
    return m ? decodeEntities(m[1]) : undefined;
}
/** Split an HTML document on an opening-tag marker and return the chunks after each marker. */
export function chunksAfter(html, marker) {
    const out = [];
    const idx = [];
    const re = new RegExp(marker.source, marker.flags.includes('g') ? marker.flags : `${marker.flags}g`);
    let m;
    while ((m = re.exec(html)))
        idx.push(m.index);
    for (let i = 0; i < idx.length; i++)
        out.push(html.slice(idx[i], i + 1 < idx.length ? idx[i + 1] : undefined));
    return out;
}
export function parseIntLoose(s) {
    if (s === undefined || s === null)
        return undefined;
    const t = String(s).trim().toLowerCase().replace(/,/g, '');
    const m = /(-?\d+(?:\.\d+)?)\s*([kmb])?/.exec(t);
    if (!m)
        return undefined;
    const n = Number(m[1]);
    const mult = m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : m[2] === 'b' ? 1e9 : 1;
    return Math.round(n * mult);
}
/** Extract JSON-LD objects from a page. */
export function jsonLd(html) {
    const out = [];
    const re = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html))) {
        try {
            const v = JSON.parse(m[1].trim());
            if (Array.isArray(v))
                out.push(...v);
            else if (v && Array.isArray(v['@graph']))
                out.push(...v['@graph']);
            else
                out.push(v);
        }
        catch {
            // ignore malformed blocks
        }
    }
    return out;
}
/** Extract a JS object assigned in a page, e.g. `var ytInitialData = {...};`, by brace matching. */
export function extractAssignedJson(html, varName) {
    const i = html.indexOf(varName);
    if (i < 0)
        return undefined;
    const start = html.indexOf('{', i);
    if (start < 0)
        return undefined;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = start; j < html.length; j++) {
        const c = html[j];
        if (inStr) {
            if (esc)
                esc = false;
            else if (c === '\\')
                esc = true;
            else if (c === '"')
                inStr = false;
            continue;
        }
        if (c === '"')
            inStr = true;
        else if (c === '{')
            depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) {
                try {
                    return JSON.parse(html.slice(start, j + 1));
                }
                catch {
                    return undefined;
                }
            }
        }
    }
    return undefined;
}
/** Minimal XML helpers for Atom/RSS. */
export function xmlEntries(xml, tag) {
    const re = new RegExp(`<${tag}[\\s>][\\s\\S]*?<\\/${tag}>`, 'g');
    return xml.match(re) ?? [];
}
export function xmlText(block, tag) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`);
    const m = re.exec(block);
    if (!m)
        return undefined;
    let v = m[1].trim();
    const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(v);
    if (cdata)
        return cdata[1];
    return decodeEntities(v);
}
export function xmlAll(block, tag) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'g');
    const out = [];
    let m;
    while ((m = re.exec(block)))
        out.push(decodeEntities(m[1].trim()));
    return out;
}
export function truncate(s, n) {
    if (s === undefined)
        return undefined;
    if (s.length <= n)
        return s;
    return `${s.slice(0, Math.max(0, n - 1)).trimEnd()}…`;
}
