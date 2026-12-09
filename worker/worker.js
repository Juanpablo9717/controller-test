// Anonymous usage counter for controller-test. Stores only daily aggregate counts.
// POST /v  -> +1 visit       POST /t {model,conn,result,browser,os,drift,driftMax,clone} -> +1 test
// GET /stats -> public totals (CORS *, cached 5 min)
const ENUM = {
  model: ['ds4v1', 'ds4v2', 'other'], conn: ['usb', 'bt', 'both', 'none'], result: ['pass', 'warn', 'fail', 'na'],
  browser: ['chrome', 'edge', 'opera', 'other'], os: ['win', 'mac', 'linux', 'cros', 'other'],
};
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...extra } });
const day = () => new Date().toISOString().slice(0, 10);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/stats') return stats(env);
    if (req.method !== 'POST') return json({ error: 'method' }, 405);

    const origin = req.headers.get('origin') || '';
    if (!env.ALLOWED_ORIGINS.split(',').includes(origin)) return json({ error: 'origin' }, 403);
    const cors = { 'access-control-allow-origin': origin };
    const country = /^[A-Z]{2}$/.test(req.cf?.country || '') ? req.cf.country : 'XX';
    if (env.RL) { const { success } = await env.RL.limit({ key: `${country}:${req.headers.get('cf-connecting-ip') || ''}` }); if (!success) return json({ error: 'rate' }, 429, cors); }
    const text = await req.text();
    if (text.length > 400) return json({ error: 'size' }, 413, cors);

    if (url.pathname === '/v') {
      await env.DB.prepare('INSERT INTO visits (day, country, n) VALUES (?1, ?2, 1) ON CONFLICT DO UPDATE SET n = n + 1').bind(day(), country).run();
      return json({ ok: true }, 200, cors);
    }
    if (url.pathname === '/t') {
      let b; try { b = JSON.parse(text); } catch { return json({ error: 'json' }, 400, cors); }
      for (const [k, vals] of Object.entries(ENUM)) if (!vals.includes(b[k])) return json({ error: k }, 400, cors);
      const drift = b.drift ? 1 : 0, driftMax = Math.min(128, Math.max(0, Number(b.driftMax) || 0)), clone = b.clone ? 1 : 0;
      await env.DB.prepare(`INSERT INTO agg (day, model, conn, result, browser, os, country, n, drift, drift_sum, clone)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10)
        ON CONFLICT DO UPDATE SET n = n + 1, drift = drift + ?8, drift_sum = drift_sum + ?9, clone = clone + ?10`)
        .bind(day(), b.model, b.conn, b.result, b.browser, b.os, country, drift, driftMax, clone).run();
      return json({ ok: true }, 200, cors);
    }
    return json({ error: 'path' }, 404, cors);
  },
};

async function stats(env) {
  const [v, t, byResult, byModel, top] = await env.DB.batch([
    env.DB.prepare('SELECT COALESCE(SUM(n),0) n FROM visits'),
    env.DB.prepare('SELECT COALESCE(SUM(n),0) n, COALESCE(SUM(drift),0) drift, COALESCE(SUM(clone),0) clone FROM agg'),
    env.DB.prepare('SELECT result, SUM(n) n FROM agg GROUP BY result'),
    env.DB.prepare('SELECT model, SUM(n) n FROM agg GROUP BY model'),
    env.DB.prepare('SELECT country, SUM(n) n FROM agg GROUP BY country ORDER BY n DESC LIMIT 10'),
  ]);
  const rows = r => Object.fromEntries(r.results.map(x => [Object.values(x)[0], x.n]));
  return json({ visits: v.results[0].n, tests: t.results[0].n, drift: t.results[0].drift, clone: t.results[0].clone,
    byResult: rows(byResult), byModel: rows(byModel), topCountries: rows(top) }, 200,
  { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' });
}
