/* Security controls: browser session, protection headers, other-site requests, guest budgets, owner routes, grants. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
function load(file, resolve = require) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(resolve, fixture, fixture.exports);
  return fixture.exports;
}
/** Resolver: the listed modules are fixtures, `server-only` is empty, everything else is the real package. */
const using = imports => name => Object.hasOwn(imports, name) ? imports[name] : name === 'server-only' ? {} : require(name);
const real = file => load(file, using({}));
/** A source module with its real source dependencies. */
function source(file, modules = new Map()) {
  const found = [file, file + '.ts', file + '.tsx'].find(candidate => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile());
  if (!modules.has(found)) modules.set(found, load(found, name => name === 'server-only' ? {}
    : name.startsWith('@/') ? source('src/' + name.slice(2), modules)
      : name.startsWith('.') ? source(path.join(path.dirname(found), name), modules) : require(name)));
  return modules.get(found);
}

const crossSite = real('src/lib/api/cross-site.ts');
const otherSite = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty' };
const ownPage = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' };
const TRON = 'TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3';

test('a link that carries somebody else\'s session tokens does not replace the signed-in session', async () => {
  const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const jwt = (sub, email) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, email, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated' })}.c2ln`;
  const victim = { id: '00000000-0000-4000-8000-00000000000b', email: 'owner@fixture.invalid' };
  const attacker = jwt('00000000-0000-4000-8000-00000000000a', 'attacker@fixture.invalid');
  const store = new Map([['sb-fixture-auth-token', JSON.stringify({ access_token: jwt(victim.id, victim.email), refresh_token: 'owner-refresh',
    token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: victim })]]);
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); }, removeItem: key => { store.delete(key); } };
  const saved = { window: globalThis.window, localStorage: globalThis.localStorage, document: globalThis.document, fetch: globalThis.fetch, BroadcastChannel: globalThis.BroadcastChannel };
  try {
    globalThis.BroadcastChannel = undefined; // the auth client opens one per tab; in Node it keeps the process alive
    globalThis.localStorage = storage;
    globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
    globalThis.window = { location: new URL(`https://wallet.example/en/cases#access_token=${attacker}&refresh_token=attacker-refresh&expires_in=3600&token_type=bearer&type=signup`),
      localStorage: storage, history: { state: null, replaceState() {} }, addEventListener() {}, removeEventListener() {}, document: globalThis.document };
    globalThis.fetch = async (_url, init = {}) => {
      const token = new Headers(init.headers).get('authorization')?.replace('Bearer ', '') ?? '';
      const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? 'e30', 'base64url').toString() || '{}');
      return Response.json({ id: claims.sub, email: claims.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
    };
    const { browserStorage } = real('src/lib/storage/browser.ts');
    const auth = browserStorage('https://fixture.supabase.co', 'publishable').auth;
    const { data } = await auth.getSession();
    await auth.stopAutoRefresh?.();
    assert.equal(data.session?.user?.email, victim.email);
    assert.equal(JSON.parse(store.get('sb-fixture-auth-token')).user.email, victim.email);
  } finally {
    Object.assign(globalThis, saved);
  }
});

test('every page and route gets the protection headers; the content policy allows only this site and its database', async () => {
  const { unstable_getResponseFromNextConfig: respond } = require('next/experimental/testing/server');
  const before = { ...process.env };
  process.env.SUPABASE_URL = 'https://fixture-project.supabase.co';
  try {
    const nextConfig = load('next.config.ts').default;
    assert.equal(nextConfig.images?.unoptimized, true);
    for (const url of ['/', '/en', `/en/report/${TRON}`, '/api/check', '/verify-case.html', '/en/account']) {
      const { headers } = await respond({ url: 'https://wallet.example' + url, nextConfig });
      const policy = Object.fromEntries((headers.get('content-security-policy') ?? '').split(';').map(part => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
      assert.deepEqual(policy['default-src'], ["'self'"], url);
      assert.deepEqual(policy['frame-ancestors'], ["'none'"]);
      assert.deepEqual(policy['object-src'], ["'none'"]);
      assert.deepEqual(policy['base-uri'], ["'none'"]);
      assert.deepEqual(policy['form-action'], ["'self'"]);
      assert.deepEqual(policy['connect-src'], ["'self'", 'https://fixture-project.supabase.co']);
      assert.deepEqual(policy['script-src'], ["'self'", "'unsafe-inline'"]);
      assert.equal(headers.get('x-content-type-options'), 'nosniff');
      assert.equal(headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin');
      assert.match(headers.get('permissions-policy'), /camera=\(\)/);
    }
  } finally {
    process.env = before;
  }
});

test('an old link to a radar signal leads to that signal only when its number is a UUID; anything else opens the signals tab (review of C2, L4)', async () => {
  const { unstable_getResponseFromNextConfig: respond } = require('next/experimental/testing/server');
  // The helper picks the rule as the server does but leaves the `has` capture out of the target; the server merges it in
  // from matchHas, which is checked below.
  const { matchHas, prepareDestination } = require('next/dist/shared/lib/router/utils/prepare-destination');
  const before = { ...process.env };
  process.env.SUPABASE_URL = 'https://fixture-project.supabase.co';
  try {
    const nextConfig = load('next.config.ts').default;
    const go = async url => {
      const response = await respond({ url: 'https://wallet.example' + url, nextConfig });
      const target = new URL(response.headers.get('location'), 'https://wallet.example');
      return { status: response.status, host: target.host, path: target.pathname, view: target.searchParams.get('view') };
    };
    const rule = (await nextConfig.redirects()).find(item => item.has?.[0]?.key === 'alert');
    const id = '45196e6d-5633-4f84-842d-a64d5dd28608';
    assert.deepEqual(await go(`/ru/monitoring/alerts?alert=${id}`), { status: 307, host: 'wallet.example', path: '/ru/inbox', view: null });
    const params = matchHas({ headers: {}, cookies: {} }, { alert: id }, rule.has, []);
    assert.deepEqual(params, { alert: id });
    const { parsedDestination } = prepareDestination({ appendParamsToQuery: false, destination: rule.destination,
      params: { lang: 'ru', ...params }, query: { alert: id } });
    assert.equal(parsedDestination.pathname, '/ru/inbox');
    assert.equal(parsedDestination.query.signal, id);
    for (const alert of ['-'.repeat(36), `${id}x`, `x${id}`, '//evil.example/' + 'a'.repeat(21), id.replaceAll('-', '0') + '0000']) {
      assert.equal(matchHas({ headers: {}, cookies: {} }, { alert }, rule.has, []), false, alert);
      assert.deepEqual(await go(`/en/monitoring/alerts?alert=${encodeURIComponent(alert)}`),
        { status: 307, host: 'wallet.example', path: '/en/radar', view: 'signals' }, alert);
    }
  } finally {
    process.env = before;
  }
});

test('a production deploy without the database address stops at config load; CI, tests and typegen still load the config', () => {
  const before = { ...process.env };
  try {
    delete process.env.SUPABASE_URL;
    delete process.env.VERCEL_ENV;
    assert.doesNotThrow(() => load('next.config.ts'));
    process.env.NODE_ENV = 'production';
    assert.doesNotThrow(() => load('next.config.ts'));
    process.env.VERCEL_ENV = 'production';
    assert.throws(() => load('next.config.ts'), /SUPABASE_URL/);
    process.env.SUPABASE_URL = 'https://fixture-project.supabase.co';
    assert.doesNotThrow(() => load('next.config.ts'));
  } finally {
    process.env = before;
  }
});

test('zod never probes eval, which the content policy forbids: browser code takes z from the one module that turns the probe off', () => {
  const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? files(path.join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
  const resolve = (from, name) => {
    const base = name.startsWith('@/') ? path.join(root, 'src', name.slice(2)) : name.startsWith('.') ? path.join(path.dirname(from), name) : undefined;
    return base && [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
  };
  // Every module the browser can load: "use client" files and what they import, except type-only imports.
  const browser = new Set(), queue = files(path.join(root, 'src')).filter(file => /^\s*["']use client["']/.test(fs.readFileSync(file, 'utf8')));
  while (queue.length) {
    const file = queue.pop();
    if (browser.has(file)) continue;
    browser.add(file);
    for (const [, from, dynamic] of fs.readFileSync(file, 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const next = resolve(file, from ?? dynamic);
      if (next) queue.push(next);
    }
  }
  assert.ok(browser.has(path.join(root, 'src/lib/cases/graph-import.ts')));
  const direct = [...browser].filter(file => /from ["']zod["']/.test(fs.readFileSync(file, 'utf8'))).map(file => path.relative(root, file));
  assert.deepEqual(direct, browser.has(path.join(root, 'src/lib/zod.ts')) ? ['src/lib/zod.ts'] : []);
  const { z } = real('src/lib/zod.ts');
  assert.equal(z.config().jitless, true);
});

test('a request that another site started in its visitor\'s browser is told apart from our own pages and from scripts', () => {
  const site = value => new Headers(value === undefined ? {} : { 'sec-fetch-site': value });
  assert.equal(crossSite.fromOtherSite(site('cross-site')), true);
  assert.equal(crossSite.fromOtherSite(site('same-site')), true);
  for (const value of ['same-origin', 'none', undefined]) assert.equal(crossSite.fromOtherSite(site(value)), false);
  const link = new Headers({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' });
  assert.equal(crossSite.mayBuildFromLink(link), true);
  assert.equal(crossSite.mayBuildFromLink(new Headers(ownPage)), true);
  assert.equal(crossSite.mayBuildFromLink(new Headers()), true);
  for (const headers of [otherSite, { ...otherSite, 'sec-fetch-dest': 'image' },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-purpose': 'prefetch;prerender' },
    { ...ownPage, 'sec-purpose': 'prefetch' }]) assert.equal(crossSite.mayBuildFromLink(new Headers(headers)), false, JSON.stringify(headers));
});

test('without Sec-Fetch-Site (older Safari) the Origin, then the Referer, tells another site apart; neither header still passes', () => {
  const at = extra => new Headers({ host: 'wallet.example', ...extra });
  assert.equal(crossSite.fromOtherSite(at({ origin: 'https://attacker.example' })), true);
  assert.equal(crossSite.fromOtherSite(at({ origin: 'null' })), true);
  assert.equal(crossSite.fromOtherSite(at({ referer: 'https://attacker.example/page' })), true);
  assert.equal(crossSite.fromOtherSite(at({ origin: 'https://wallet.example', referer: 'https://attacker.example/' })), false);
  assert.equal(crossSite.fromOtherSite(at({ origin: 'https://wallet.example' })), false);
  assert.equal(crossSite.fromOtherSite(at({ referer: 'https://wallet.example/en/report/x' })), false);
  assert.equal(crossSite.fromOtherSite(at({})), false);
  assert.equal(crossSite.fromOtherSite(at({ 'sec-fetch-site': 'same-origin', origin: 'https://attacker.example' })), false);
  assert.equal(crossSite.mayBuildFromLink(at({ referer: 'https://attacker.example/' })), false);
  assert.equal(crossSite.refuseOtherSite(new Request('https://wallet.example/api/check', { method: 'POST',
    headers: { host: 'wallet.example', origin: 'https://attacker.example' } }))?.status, 403);
});

/** The daily limits without a database, as in local development: every reservation is granted (src/shared/budget/budget.ts). */
const noLimit = load('src/shared/budget/budget.ts', using({ '@/lib/storage/server': { storageConfigured: () => false } }));
const ownerRouteModule = load('src/lib/api/owner-route.ts', using({ '@/app/routes.manifest': real('src/app/routes.manifest.ts'), '@/lib/storage/server': {} }));

test('guest routes that spend provider credits refuse requests from other sites before any work', async () => {
  let work = 0;
  const spend = async () => { work++; throw new Error('provider must not be called'); };
  const fixtures = {
    '@/lib/api/cross-site': crossSite,
    '@/lib/api/owner-route': ownerRouteModule,
    '@/lib/storage/server': { storageConfigured: () => false },
    '@/shared/budget/budget': noLimit,
    '@/lib/chains/address': { validateAddress: async address => { work++; return { ok: true, address, chain: 'tron' }; } },
    '@/lib/chains/tron': { TRON_ADDRESS_RE: /^T\w{33}$/, validateTronAddress: async () => { work++; return { ok: true }; } },
    '@/lib/i18n': { DEFAULT_LANG: 'en', getDict: () => ({ api: {} }), href: x => x, isLang: () => true },
    '@/lib/i18n/report': {},
    '@/lib/risk/engine': { buildReport: spend },
    '@/lib/risk/graph': {},
    '@/lib/risk/peer-links': { peerHistory: spend },
    '@/lib/risk/peer-links-core': { PEER_LINK_LIMITS: { batch: 12, members: 2000 } },
    '@/lib/storage/check-snapshots': { storeCheckSnapshot: spend, readCheckSnapshot: spend },
    '@/lib/transactions/model': { normalizeTransactionHash: value => value },
    '@/lib/transactions/server': { analyzeTransaction: spend },
    '@/lib/transactions/snapshots': {},
  };
  const route = file => load(file, using(fixtures));
  const post = (url, body) => new Request('https://wallet.example' + url, { method: 'POST', headers: { ...otherSite, 'content-type': 'text/plain' }, body: JSON.stringify(body) });
  const replies = [
    await route('src/app/api/check/route.ts').POST(post('/api/check', { address: TRON })),
    await route('src/app/api/graph/peer-links/route.ts').POST(post('/api/graph/peer-links', { addresses: [TRON] })),
    await route('src/app/api/graph/[id]/neighbors/route.ts').POST(post('/api/graph/x/neighbors', { address: TRON }), { params: Promise.resolve({ id: 'x' }) }),
    await route('src/app/api/transaction-analysis/route.ts').GET(new Request(`https://wallet.example/api/transaction-analysis?chain=tron&tx=${'a'.repeat(64)}`, { headers: otherSite })),
  ];
  assert.deepEqual(replies.map(reply => reply.status), [403, 403, 403, 403]);
  assert.equal(work, 0);
});

// A broken slot limit would leave the third scan waiting on a gate that never opens: the timeout turns that into a failure.
test('peer links scan at most two batches at a time per instance and take one guest unit per batch before the source', { timeout: 10_000 }, async () => {
  let calls = 0, hold = true, refusal = null;
  const gates = [], reserved = [];
  const route = load('src/app/api/graph/peer-links/route.ts', using({
    '@/lib/api/cross-site': crossSite,
    '@/lib/api/owner-route': ownerRouteModule,
    '@/shared/budget/budget': { ...noLimit, reserveGuest: async (headers, cost = 1) => { reserved.push([headers.get('x-real-ip'), cost]); return refusal; } },
    '@/lib/chains/tron': { TRON_ADDRESS_RE: /^T\w{33}$/, validateTronAddress: async () => ({ ok: true }) },
    '@/lib/risk/peer-links': { peerHistory: address => {
      calls++;
      const history = { address, events: [], truncated: false };
      return hold ? new Promise(resolve => gates.push(() => resolve(history))) : history;
    } },
    '@/lib/risk/peer-links-core': { PEER_LINK_LIMITS: { batch: 12, members: 2000 } },
  }));
  const batch = (n, ip) => new Request('https://wallet.example/api/graph/peer-links', { method: 'POST', headers: { ...ownPage, 'x-real-ip': ip },
    body: JSON.stringify({ addresses: Array.from({ length: n }, (_, i) => 'T' + String(i).padStart(33, '0')) }) });
  const first = route.POST(batch(1, '192.0.2.1')), second = route.POST(batch(1, '192.0.2.2'));
  for (let i = 0; i < 100 && calls < 2; i++) await new Promise(resolve => setImmediate(resolve));
  const third = await route.POST(batch(1, '192.0.2.3'));
  assert.equal(third.status, 429);
  assert.equal(third.headers.get('Retry-After'), '10');
  assert.equal(calls, 2);
  hold = false;
  for (const open of gates.splice(0)) open();
  assert.deepEqual([(await first).status, (await second).status], [200, 200]);
  // A busy answer takes nothing; a batch of 12 histories is one unit.
  assert.equal((await route.POST(batch(12, '192.0.2.9'))).status, 200);
  assert.deepEqual(reserved, [['192.0.2.1', 1], ['192.0.2.2', 1], ['192.0.2.9', 1]]);
  assert.equal(calls, 14);
  // A used-up pool answers 429 until the next UTC day, and the source is not asked.
  refusal = 'pool';
  const limited = await route.POST(batch(12, '192.0.2.9'));
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'rate_limit' });
  assert.ok(Number(limited.headers.get('Retry-After')) > 10);
  assert.equal(calls, 14);
});

function ownerFixtures(db, extra = {}) {
  return {
    '@/shared/budget/budget': noLimit,
    '@/core/space/space': { readSpace: async () => null },
    '@/app/routes.manifest': real('src/app/routes.manifest.ts'),
    '@/lib/storage/server': { storageConfigured: () => true, storageClient: () => db, requestOwner: async request =>
      request.headers.get('authorization') === 'Bearer owner' ? { id: 'owner-id' } : { refusal: 'sign_in' }, saveReport: async () => 'saved-id' },
    ...extra,
  };
}

test('the account overview lists saved reports without their full content; the requested one stays complete', async () => {
  const selects = [];
  const query = table => {
    const chain = { select(columns) { selects.push([table, columns]); return chain; }, eq: () => chain, neq: () => chain, not: () => chain, order: () => chain,
      limit: () => chain, maybeSingle: () => chain, then: resolve => resolve({ data: table === 'wallet_reports' ? [{ id: 'r', verdict: 'clean', level: 'low', score: 5 }] : [], error: null }) };
    return chain;
  };
  // The counter of «Входящие» comes from core_inbox_badge with the signed-in owner (C2).
  const calls = [];
  const rpc = async (name, args) => { calls.push([name, args]); return { data: 3, error: null }; };
  const owner = load('src/lib/api/owner-route.ts', using(ownerFixtures({ from: query, rpc })));
  const space = { measuredAt: '2026-12-17T03:00:00.000Z', parts: [{ part: 'database', bytes: 1, cap: 2, added30d: null }] };
  const route = load('src/app/api/account/route.ts', using({ ...ownerFixtures({ from: query, rpc }), '@/lib/api/owner-route': owner,
    '@/lib/risk/engine': {}, '@/programs/graph/radar/start': {}, '@/lib/lists/server': {}, '@/lib/storage/check-snapshots': {},
    '@/core/space/space': { readSpace: async () => space } }));
  const reply = await route.GET(new Request('https://wallet.example/api/account?report=3c76cc06-7921-47cf-a502-4c423f5d9782', { headers: { authorization: 'Bearer owner' } }));
  assert.equal(reply.status, 200);
  const [list, requested] = selects.filter(([table]) => table === 'wallet_reports').map(([, columns]) => columns.split(','));
  assert.ok(!list.includes('report'), list.join());
  assert.ok(requested.includes('report'));
  const body = await reply.json();
  assert.deepEqual(body.reports, [{ id: 'r', report: { verdict: 'clean', level: 'low', score: 5 } }]);
  // Database space travels only in this signed-in reply (C-39).
  assert.deepEqual(body.space, space);
  assert.deepEqual([body.inboxCount, calls], [3, [['core_inbox_badge', { p_owner: 'owner-id' }]]]);
});

test('account actions accept only a check ID: a submitted report with a signature or a malformed body is refused', async () => {
  let resolved = 0;
  const route = load('src/app/api/account/route.ts', using({ ...ownerFixtures({}), '@/lib/api/owner-route': load('src/lib/api/owner-route.ts', using(ownerFixtures({}))),
    '@/lib/risk/engine': {}, '@/programs/graph/radar/start': {}, '@/lib/lists/server': {},
    '@/lib/storage/check-snapshots': { resolveSubmittedReport: async () => { resolved++; return null; } } }));
  const post = body => route.POST(new Request('https://wallet.example/api/account', { method: 'POST', headers: { authorization: 'Bearer owner' }, body: JSON.stringify(body) }));
  for (const body of [{ action: 'save', report: { id: 'x' }, signature: 'a'.repeat(64) }, { action: 'stop', monitorId: { $ne: null } }, { action: 'save', checkId: 7 }, { action: 'other' }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(resolved, 0);
  assert.equal((await post({ action: 'save', checkId: '3c76cc06-7921-47cf-a502-4c423f5d9782' })).status, 404);
});

test('a case save over the storage budget of its owner answers 409', async () => {
  const owner = load('src/lib/api/owner-route.ts', using(ownerFixtures({})));
  const reply = await owner.ownerRoute(new Request('https://wallet.example/api/cases/x', { method: 'PUT', headers: { authorization: 'Bearer owner' } }), '/api/cases/[id]', async () => {
    throw Object.assign(new Error('case_storage_limit'), { code: 'WC413' });
  });
  assert.equal(reply.status, 409);
  assert.deepEqual(await reply.json(), { error: 'case_storage_limit' });
});

test('a version save over the storage budget tells the owner why, in Russian and English', () => {
  const { statusText } = load('src/lib/cases/workspace-text.ts', using({ '@/lib/cases/graph-import': { GraphImportAddressError: class {} }, '@/lib/i18n': {}, '@/lib/site/config': { BRAND: { name: { ru: 'Brand', en: 'Brand' } } } }));
  const fallback = [statusText(new Error('unknown'), true), statusText(new Error('unknown'), false)];
  const ru = statusText(new Error('case_storage_limit'), true), en = statusText(new Error('case_storage_limit'), false);
  assert.ok(!fallback.includes(ru) && !fallback.includes(en));
  assert.match(ru, /100 МБ/);
  assert.match(en, /100 MB/);
});

test('signed-in pages read tables only through the server: no browser role keeps a direct read right', () => {
  const dir = path.join(root, 'supabase/migrations');
  const sql = fs.readdirSync(dir).filter(file => file.endsWith('.sql')).sort().map(file => fs.readFileSync(path.join(dir, file), 'utf8')).join('\n');
  const granted = new Set([...sql.matchAll(/grant\s+select\s+on\s+([^;]+?)\s+to\s+[^;]*\bauthenticated\b/gi)]
    .flatMap(match => match[1].split(',').map(name => name.trim().replace(/^public\./, ''))));
  assert.ok(granted.size >= 10);
  const revoked = new Set([...sql.matchAll(/revoke\s+select\s+on\s+([^;]+?)\s+from\s+[^;]*\bauthenticated\b/gi)]
    .flatMap(match => match[1].split(',').map(name => name.trim().replace(/^public\./, ''))));
  // The last word about each table: a revoke that comes after its grant.
  for (const table of granted) {
    const grant = sql.search(new RegExp(`grant\\s+select\\s+on\\s+[^;]*\\b(public\\.)?${table}\\b[^;]*to\\s+[^;]*authenticated`, 'i'));
    const revoke = sql.lastIndexOf(`revoke select on public.${table} from anon, authenticated`);
    assert.ok(revoked.has(table) && revoke > grant, table);
  }
});

test('sign-out finds every unsaved case draft of that owner and none of another owner', () => {
  const draft = source('src/lib/cases/browser-draft.ts');
  const keys = [draft.caseDraftStorageKey('owner-a', 'new'), draft.caseDraftStorageKey('owner-a', 'case:1'), draft.caseDraftStorageKey('owner-ab', 'new'),
    draft.caseDraftStorageKey('owner-b', 'new'), 'other'];
  const storage = { length: keys.length, key: i => keys[i] };
  assert.deepEqual(draft.ownerCaseDraftKeys('owner-a', storage), keys.slice(0, 2));
});

test('CI only reads the repository and runs actions pinned to a commit; the deploy script pins the Vercel CLI', () => {
  const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /^permissions:\n {2}contents: read$/m);
  const uses = [...ci.matchAll(/uses:\s*(\S+)/g)].map(match => match[1]);
  assert.ok(uses.length >= 2);
  for (const action of uses) assert.match(action, /@[0-9a-f]{40}$/, action);
  assert.match(fs.readFileSync(path.join(root, 'scripts/deploy-storage-env.mjs'), 'utf8'), /"vercel@\d+\.\d+\.\d+"/);
});
