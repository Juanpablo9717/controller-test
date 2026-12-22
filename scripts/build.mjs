// Static build: one HTML template x languages x pages -> dist/. No dependencies (Node 18+).
//   SITE_URL=https://controller-test.github.io/ STATS_URL=https://... node scripts/build.mjs
// Fails on missing translation keys, so it doubles as the i18n check.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src'), OUT = join(ROOT, 'dist');
const SITE = (process.env.SITE_URL || 'https://controller-test.github.io/').replace(/\/?$/, '/');
const BASE = new URL(SITE).pathname;
const STATS = (process.env.STATS_URL || '').replace(/\/$/, '');
const REPO_SLUG = process.env.GITHUB_REPOSITORY || 'Juanpablo9717/controller-test';
const REPO = `https://github.com/${REPO_SLUG}`;
const LANGS = ['en', 'es'];       // first one is the default (x-default)
// Page -> path. One English name for every language; other languages live under /<lang>/.
const SLUGS = { home: '', ps4: 'ps4-controller-test/', drift: 'stick-drift-test/', fake: 'fake-controller-check/' };
const PAGES = Object.keys(SLUGS);
// Earlier addresses, kept as redirects because they were shared and sent to search engines.
const MOVED = {
  'ps4-stick-drift-test/': ['en', 'drift'], 'fake-ps4-controller-check/': ['en', 'fake'],
  'es/probar-control-ps4/': ['es', 'ps4'], 'es/test-de-drift-ps4/': ['es', 'drift'], 'es/control-ps4-original-o-falso/': ['es', 'fake'],
};

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dicts = Object.fromEntries(LANGS.map(l => [l, JSON.parse(readFileSync(join(SRC, 'i18n', l + '.json'), 'utf8'))]));
for (const l of LANGS.slice(1)) {
  const missing = Object.keys(dicts.en).filter(k => !(k in dicts[l]));
  if (missing.length) throw new Error(`[i18n] ${l} is missing: ${missing.join(', ')}`);
}
// Page copy: escaped text plus [label](https://...) links; blank line = new paragraph.
const rich = s => esc(s).replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
const paras = s => s.split('\n\n').map(p => `<p>${rich(p)}</p>`).join('');
const path = (lang, page) => (lang === LANGS[0] ? '' : `${lang}/`) + SLUGS[page];
const url = (lang, page) => SITE + path(lang, page);

let stars = '';
try {
  const r = await fetch(`https://api.github.com/repos/${REPO_SLUG}`, { headers: process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {} });
  const n = (await r.json()).stargazers_count;
  if (n > 0) stars = `<span class="count">${n}</span>`;
} catch { /* offline build: plain link */ }

rmSync(OUT, { recursive: true, force: true });
cpSync(SRC, join(OUT, 'src'), { recursive: true, filter: p => !p.includes(`${SRC}/i18n`) && !p.endsWith('index.html') });
for (const f of ['icon.svg', 'icon-192.png', 'icon-512.png', 'og.png', 'google155833fd134e4c0c.html']) try { cpSync(join(SRC, 'static', f), join(OUT, f)); } catch {}
rmSync(join(OUT, 'src', 'static'), { recursive: true, force: true });

const tpl = readFileSync(join(SRC, 'index.html'), 'utf8');
for (const lang of LANGS) for (const page of PAGES) {
  const d = dicts[lang];
  const get = k => { const v = d[k.startsWith('p.') ? `page.${page}.${k.slice(2)}` : k]; if (v == null) throw new Error(`[i18n] ${lang}: missing ${k}`); return v; };
  const pairs = s => s.split('|').reduce((a, x, i) => (i % 2 ? a[a.length - 1].push(x) : a.push([x]), a), []);
  const other = LANGS.filter(l => l !== lang);
  const special = {
    LANG: lang, BASE, SITE, STATS, REPO, STARS: stars,
    HOME: url(lang, 'home'), CANONICAL: url(lang, page),
    ALTERNATES: [...LANGS.map(l => `<link rel="alternate" hreflang="${l}" href="${url(l, page)}">`), `<link rel="alternate" hreflang="x-default" href="${url(LANGS[0], page)}">`].join('\n'),
    LANGSWITCH: other.map(l => `<a class="lang" href="${url(l, page)}" hreflang="${l}" lang="${l}">${l === 'es' ? 'Español' : 'English'}</a>`).join(' '),
    I18N: JSON.stringify(Object.fromEntries(Object.entries({ ...dicts.en, ...d }).filter(([k]) => !/^(page|seo|footer|meta)\./.test(k)))).replace(/</g, '\\u003c'),
    JSONLD: JSON.stringify({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebApplication', '@id': url(lang, 'home') + '#app', name: 'Controller Test', url: url(lang, 'home'), description: d['page.home.desc'], image: SITE + 'og.png',
        applicationCategory: 'UtilitiesApplication', operatingSystem: 'Windows, macOS, Linux, ChromeOS', browserRequirements: 'Requires WebHID (Chrome or Edge 89+)',
        inLanguage: lang, isAccessibleForFree: true, offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' }, license: 'https://opensource.org/licenses/MIT', sameAs: REPO },
      ...(page === 'home' ? [] : [{ '@type': 'BreadcrumbList', itemListElement: ['home', page].map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: d[`page.${p}.link`], item: url(lang, p) })) }]),
    ] }).replace(/</g, '\\u003c'),
    SEO_BODY: page === 'home'
      ? `<section><h2>${esc(get('seo.checks.h'))}</h2><dl class="checks">${pairs(get('seo.checks.list')).map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl></section>
  <section class="two"><div><h2>${esc(get('seo.how.h'))}</h2><p>${esc(get('seo.how.p'))}</p></div><div><h2>${esc(get('seo.safe.h'))}</h2><p>${esc(get('seo.safe.p'))}</p></div></section>`
      : pairs(get('p.sections')).map(([h, p]) => `<section><h2>${esc(h)}</h2>${paras(p)}</section>`).join('\n  '),
    SEO_LINKS: PAGES.filter(p => p !== page).map(p => `<p><a href="${url(lang, p)}">${esc(d[`page.${p}.link`])}</a></p>`).join(''),
    MODEL_CREDIT: esc(get('footer.model')) // CC BY attribution: link the title to the source and the licence name to its deed
      .replace(/“.+?”/, m => `<a href="https://sketchfab.com/3d-models/playstation-4-controller-df28aba297204ee788e4bc16a5b6bdb4">${m}</a>`)
      .replace('CC BY 4.0', '<a href="https://creativecommons.org/licenses/by/4.0/" rel="license">CC BY 4.0</a>'),
    SEO_FAQ: pairs(get(page === 'home' ? 'seo.faq' : 'p.faq')).map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join(''),
  };
  const html = tpl
    .replace(/\{\{\{(\w+)\}\}\}/g, (_, k) => { if (!(k in special)) throw new Error(`unknown {{{${k}}}}`); return special[k]; })
    .replace(/\{\{([\w.-]+)\}\}/g, (_, k) => k in special ? esc(special[k]) : esc(get(k)));
  const dir = join(OUT, path(lang, page));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
}
cpSync(join(OUT, 'index.html'), join(OUT, '404.html'));

writeFileSync(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${PAGES.flatMap(p => LANGS.map(l => `<url><loc>${url(l, p)}</loc>${LANGS.map(a => `<xhtml:link rel="alternate" hreflang="${a}" href="${url(a, p)}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${url(LANGS[0], p)}"/></url>`)).join('\n')}
</urlset>\n`);
writeFileSync(join(OUT, 'manifest.webmanifest'), JSON.stringify({ name: 'Controller Test', short_name: 'Controller Test', start_url: BASE, scope: BASE, display: 'standalone',
  background_color: '#FAFAF9', theme_color: '#161615', icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }, { src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] }, null, 2));

// Service worker: precache every built file; version = content hash so each deploy refreshes the cache.
const files = [];
const walk = d => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
walk(OUT);
const hash = createHash('sha256');
for (const f of files.sort()) hash.update(f).update(readFileSync(f));
const precache = files.map(f => relative(OUT, f).replace(/\\/g, '/')).filter(f => !/^(404\.html|robots\.txt|sitemap\.xml|og\.png|google\w+\.html)$/.test(f) && !f.includes('LICENSE')).map(f => f.replace(/(^|\/)index\.html$/, '$1'));
const sw = readFileSync(join(ROOT, 'scripts', 'sw.template.js'), 'utf8')
  .replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__PRECACHE__', JSON.stringify(precache.map(f => BASE + f)));
writeFileSync(join(OUT, 'sw.js'), sw);

// Written last so the redirects stay out of the offline cache. GitHub Pages has no server redirects; an instant refresh is the equivalent.
for (const [from, [lang, page]] of Object.entries(MOVED)) {
  const to = url(lang, page);
  mkdirSync(join(OUT, from), { recursive: true });
  writeFileSync(join(OUT, from, 'index.html'), `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>${esc(dicts[lang][`page.${page}.title`])}</title><link rel="canonical" href="${to}"><meta http-equiv="refresh" content="0; url=${to}"><a href="${to}">${to}</a></html>\n`);
}
console.log(`built ${LANGS.length * PAGES.length} pages, ${precache.length} precached files -> dist/ (site ${SITE}${STATS ? ', stats on' : ''})`);
