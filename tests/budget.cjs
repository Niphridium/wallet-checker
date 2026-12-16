/* The daily limits of wave S2 in the site's code: the visitor's network and its hash (00-security.md C-11 steps 3 and 4),
   the reservation and its refusal, which pool each route takes from, the shared TronGrid queue, the case limits (C-12) and
   the space line (C-39). tests/core-budget.cjs runs the SQL behind them. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
/** A source module with its real source dependencies, except the listed fixtures; one module graph per call. */
function sources(stubs = {}) {
  const modules = new Map();
  const source = file => {
    const found = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!found) throw new Error('No source for ' + file);
    if (!modules.has(found)) {
      const fixture = { exports: {} };
      modules.set(found, fixture.exports);
      const { outputText } = ts.transpileModule(fs.readFileSync(found, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      });
      new Function('require', 'module', 'exports', outputText)(name => Object.hasOwn(stubs, name) ? stubs[name]
        : name === 'server-only' ? {}
          : name.startsWith('@/') ? source(path.join(root, 'src', name.slice(2)))
            : name.startsWith('.') ? source(path.resolve(path.dirname(found), name)) : require(name), fixture, fixture.exports);
    }
    return modules.get(found);
  };
  return file => source(path.join(root, file));
}
/** The limits over a database fixture: `storage` stands for src/lib/storage/server.ts. */
const budget = (storage = { storageConfigured: () => false }) => sources({ '@/lib/storage/server': storage })('src/shared/budget/budget.ts');
/** A database whose reserve_budget answers `reply()`; every call is kept in `calls`. */
function database(reply) {
  const calls = [];
  return { calls, storage: { storageConfigured: () => true, storageClient: () => ({ rpc: async (name, args) => { calls.push([name, args]); return reply(); } }) } };
}
async function withEnv(values, run) {
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  try { return await run(); } finally {
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

test('the guest count takes an IPv4 address whole and an IPv6 address by its /64 network (C-11 step 3)', () => {
  const { guestNetwork } = budget();
  const network = headers => guestNetwork(new Headers(headers));
  assert.equal(network({ 'x-real-ip': '198.51.100.7' }), '198.51.100.7');
  assert.equal(network({ 'x-forwarded-for': '198.51.100.7, 203.0.113.9' }), '198.51.100.7');
  assert.equal(network({ 'x-real-ip': '198.51.100.8', 'x-forwarded-for': '203.0.113.9' }), '198.51.100.8');
  for (const address of ['2001:db8:1:2:3:4:5:6', '2001:0db8:0001:0002:ffff::1', '2001:db8:1:2::', '[2001:db8:1:2::9]', '2001:db8:1:2::9%eth0',
    '2001:DB8:1:2:A:B:C:D', '2001:db8:1:2:0:0:192.0.2.1']) assert.equal(network({ 'x-real-ip': address }), '2001:db8:1:2::/64', address);
  assert.equal(network({ 'x-real-ip': '2001:db8:1:3::1' }), '2001:db8:1:3::/64');
  assert.equal(network({ 'x-real-ip': '::1' }), '0:0:0:0::/64');
  assert.equal(network({ 'x-real-ip': '::ffff:198.51.100.7' }), '198.51.100.7');
  for (const value of ['', 'not-an-address', '999.1.1.1', '2001:db8::1::2']) assert.equal(network({ 'x-real-ip': value }), 'unknown', value);
  assert.equal(network({}), 'unknown');
});

test('the table keeps a keyed hash of the network that changes every UTC day, never the address (C-11 step 4)', async () => {
  const { guestSubject } = budget();
  const day = Date.parse('2026-12-17T10:00:00Z');
  const subject = (address, at = day, key = 'fixture-secret') => withEnv({ SUPABASE_SECRET_KEY: key }, () => guestSubject(new Headers({ 'x-real-ip': address }), at));
  const first = await subject('2001:db8:1:2::1');
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(await subject('2001:db8:1:2:ffff::9'), first, 'two addresses of one /64 are one count');
  assert.equal(await subject('2001:db8:1:2::1', Date.parse('2026-12-17T23:59:59Z')), first);
  assert.notEqual(await subject('2001:db8:1:3::1'), first);
  assert.notEqual(await subject('2001:db8:1:2::1', day + 86_400_000), first, 'another day, another salt');
  assert.notEqual(await subject('2001:db8:1:2::1', day, 'another-key'), first, 'the salt comes from the database key');
  assert.notEqual(createHash('sha256').update('2001:db8:1:2::/64').digest('hex'), first);
});

test('one reservation asks reserve_budget once; a refusal or an unreadable limit stops the call', async () => {
  let reply = { data: 'ok', error: null };
  const { calls, storage } = database(() => reply);
  const limits = budget(storage);
  const headers = new Headers({ 'x-real-ip': '198.51.100.7' });
  assert.equal(await limits.reserveGuest(headers), null);
  assert.equal(await limits.reserveOwner(2), null);
  assert.deepEqual(calls.map(([name, args]) => [name, args.p_pool, args.p_cost, args.p_subject.length]),
    [['reserve_budget', 'guest', 1, 64], ['reserve_budget', 'owner', 2, 0]]);
  for (const [answer, refusal] of [[{ data: 'pool' }, 'pool'], [{ data: 'subject' }, 'subject'],
    [{ data: null, error: { message: 'down' } }, 'unavailable'], [{ data: 'granted' }, 'unavailable']]) {
    reply = answer;
    assert.equal(await limits.reserveGuest(headers), refusal);
  }
  // Without a database only local development runs unlimited; the site refuses.
  const local = budget();
  assert.equal(await local.reserveGuest(headers), null);
  await withEnv({ NODE_ENV: 'production' }, async () => {
    assert.equal(await local.reserveGuest(headers), 'unavailable');
    assert.equal(await local.reserveOwner(), 'unavailable');
  });
});

test('a used-up limit answers 429 until the next UTC day; an unreadable one 503', async () => {
  const { limitReply, secondsUntilNextDay } = budget();
  assert.equal(secondsUntilNextDay(Date.parse('2026-12-17T23:59:59.500Z')), 1);
  assert.equal(secondsUntilNextDay(Date.parse('2026-12-17T12:00:00Z')), 43_200);
  assert.equal(secondsUntilNextDay(Date.parse('2026-12-17T00:00:00Z')), 86_400);
  const used = limitReply('pool');
  assert.equal(used.status, 429);
  assert.deepEqual(await used.json(), { error: 'rate_limit' });
  assert.equal(used.headers.get('Cache-Control'), 'private, no-store');
  const retry = Number(used.headers.get('Retry-After'));
  assert.ok(retry >= 1 && retry <= 86_400, String(retry));
  const down = limitReply('unavailable');
  assert.equal(down.status, 503);
  assert.equal(down.headers.get('Retry-After'), null);
  assert.deepEqual(await down.json(), { error: 'unavailable' });
  assert.deepEqual(await limitReply('subject', reason => `text: ${reason}`).json(), { error: 'text: subject' });
});

test('the workspace checks from the owner pool; a visitor or a weaker session from the guest pool; a bad address takes nothing', async () => {
  const pools = [];
  let refusal = null;
  const reserve = pool => async () => { pools.push(pool); return refusal; };
  const real = budget();
  const route = sources({
    '@/lib/storage/server': { storageConfigured: () => true, requestOwner: async request => request.headers.get('authorization') === 'Bearer owner.token.ok'
      ? { id: 'owner' } : { refusal: 'second_factor' } },
    '@/shared/budget/budget': { ...real, reserveGuest: reserve('guest'), reserveOwner: reserve('owner') },
    '@/lib/chains/address': { validateAddress: async value => value === 'bad' ? { ok: false, error: 'format' } : { ok: true, address: value, chain: 'tron' } },
    '@/lib/i18n/report': { addressErrorText: () => 'Bad address' },
    '@/lib/risk/engine': { buildReport: async address => ({ id: address, address }) },
    '@/lib/storage/check-snapshots': { storeCheckSnapshot: async report => ({ report: { ...report, id: 'stored' } }) },
  })('src/app/api/check/route.ts');
  const check = (address, headers = {}, lang = 'en') => route.POST(new Request('https://wallet.example/api/check', { method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', ...headers }, body: JSON.stringify({ address, lang }) }));
  assert.equal((await check('TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3', { authorization: 'Bearer owner.token.ok' })).status, 200);
  assert.equal((await check('TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3', { authorization: 'Bearer stale.token.no' })).status, 200);
  assert.equal((await check('TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3')).status, 200);
  assert.equal((await check('bad')).status, 422);
  assert.deepEqual(pools, ['owner', 'guest', 'guest']);
  refusal = 'subject';
  const refused = await check('TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3', {}, 'ru');
  assert.equal(refused.status, 429);
  assert.match((await refused.json()).error, /С вашей сети сегодня было много проверок\. Новые проверки начнутся после 00:00 UTC/);
});

test('owner routes take from the owner pool before the sources: one unit per deep-check job, none when refused', async () => {
  const costs = [], rpcs = [];
  let refusal = null;
  const real = budget();
  const stubs = {
    '@/lib/api/owner-route': {
      ...sources({ '@/lib/storage/server': {}, '@/app/routes.manifest': {} })('src/lib/api/owner-route.ts'),
      ownerRoute: (request, _route, handler) => handler('owner'),
      ownerActionRoute: async (request, _path, _max, parse, handler) => {
        const input = parse(await request.text());
        return input instanceof Response ? input : handler('owner', input);
      },
    },
    '@/shared/budget/budget': { ...real, reserveOwner: async (cost = 1) => { costs.push(cost); return refusal; } },
    '@/lib/storage/server': { storageClient: () => ({ rpc: async name => { rpcs.push(name); return { data: { ids: [] } }; },
      from: () => ({ select() { return this; }, eq() { return this; }, async in() { return { data: [] }; } }) }), reportDigest: () => 'digest' },
    '@/lib/cases/deep-check-worker': { deepCheckJobFields: '*', processDeepChecks: () => {} },
    'next/server': { after: () => {} },
    '@/lib/risk/engine': { buildReport: async () => { throw new Error('no source call'); } },
    '@/lib/lists/server': { withPersonalMatches: async () => { throw new Error('no source call'); } },
  };
  const load = sources(stubs);
  const jobs = load('src/app/api/cases/[id]/deep-check/jobs/route.ts');
  const batches = load('src/app/api/batch-checks/route.ts');
  const caseId = '80700000-0000-4000-8000-000000000010';
  const runs = [{ runId: '80700000-0000-4000-8000-000000000011', address: 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm' },
    { runId: '80700000-0000-4000-8000-000000000012', address: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' }];
  const start = () => jobs.POST(new Request('https://wallet.example/api/x', { method: 'POST', body: JSON.stringify({ runs }) }), { params: Promise.resolve({ id: caseId }) });
  const step = () => batches.POST(new Request('https://wallet.example/api/batch-checks', { method: 'POST',
    body: JSON.stringify({ action: 'step', id: '80700000-0000-4000-8000-000000000020' }) }));
  assert.equal((await start()).status, 202);
  assert.deepEqual([costs, rpcs], [[2], ['enqueue_wallet_deep_checks']]);
  refusal = 'pool';
  for (const reply of [await start(), await step()]) {
    assert.equal(reply.status, 429);
    assert.deepEqual(await reply.json(), { error: 'rate_limit' });
    assert.ok(Number(reply.headers.get('Retry-After')) >= 1);
  }
  refusal = 'unavailable';
  assert.equal((await step()).status, 503);
  // A refusal enqueued no job and claimed no batch row.
  assert.deepEqual([costs, rpcs], [[2, 2, 1, 1], ['enqueue_wallet_deep_checks']]);
});

test('a version over the 20 MiB of the day answers 409 case_daily_limit, and the owner is told why (C-12)', async () => {
  const owner = sources({ '@/lib/storage/server': { storageConfigured: () => true, requestOwner: async () => ({ id: 'owner' }) } })('src/lib/api/owner-route.ts');
  const reply = await owner.ownerRoute(new Request('https://wallet.example/api/cases/x', { method: 'PUT' }), '/api/cases/[id]', async () => {
    throw Object.assign(new Error('case_daily_limit'), { code: 'WC414' });
  });
  assert.equal(reply.status, 409);
  assert.deepEqual(await reply.json(), { error: 'case_daily_limit' });
  const { statusText } = sources({ '@/lib/cases/graph-import': { GraphImportAddressError: class {} } })('src/lib/cases/workspace-text.ts');
  const ru = statusText(new Error('case_daily_limit'), true), en = statusText(new Error('case_daily_limit'), false);
  assert.match(ru, /20 МБ/);
  assert.match(ru, /00:00 UTC/);
  assert.match(en, /20 MB/);
  assert.notEqual(ru, statusText(new Error('unknown'), true));
  // The storage limit now also names the 400 MB mark of the whole database.
  assert.match(statusText(new Error('case_storage_limit'), true), /400 МБ/);
});

test('the TronGrid queue is one row in the database for every instance; without it only local development runs', async () => {
  let reply = { data: 340, error: null };
  const { calls, storage } = database(() => reply);
  const pace = sources({ '@/lib/storage/server': storage })('src/shared/budget/pace.ts');
  assert.equal(await pace.sourceSlot('tron', 340.4, 9_999.9), 340);
  reply = { data: null, error: null };
  assert.equal(await pace.sourceSlot('tron', 667, -5), null);
  reply = { data: 4_000, error: null };
  assert.equal(await pace.sourceHold('tron', 3_999.2), 4_000);
  assert.deepEqual(calls, [['core_source_slot', { p_source: 'tron', p_gap_ms: 340, p_max_wait_ms: 9_999 }],
    ['core_source_slot', { p_source: 'tron', p_gap_ms: 667, p_max_wait_ms: 0 }], ['core_source_hold', { p_source: 'tron', p_ms: 4_000 }]]);
  for (const answer of [{ data: 1, error: { message: 'down' } }, { data: 'soon', error: null }]) {
    reply = answer;
    await assert.rejects(pace.sourceSlot('tron', 340, 1_000), /Source pacing unavailable/);
    await assert.rejects(pace.sourceHold('tron', 0), /Source pacing unavailable/);
  }
  const local = sources({ '@/lib/storage/server': { storageConfigured: () => false } })('src/shared/budget/pace.ts');
  assert.equal(await local.sourceSlot('tron', 340, 1_000), 0);
  await withEnv({ NODE_ENV: 'production' }, () => assert.rejects(local.sourceSlot('tron', 340, 1_000), /Source pacing unavailable/));
});

test('database space by part warns from 80 % with the day the cap is reached at the pace of 30 days (C-39)', async () => {
  const MiB = 1_048_576, DAY = 86_400_000, now = Date.parse('2026-12-17T03:00:00Z');
  const load = sources();
  const { spaceParts, spaceWarnings } = load('src/core/space/model.ts');
  const parts = spaceParts([
    { part: 'other', bytes: MiB, cap: 60 * MiB, added_30d: null }, { part: 'database', bytes: 330 * MiB, cap: 400 * MiB, added_30d: null },
    { part: 'cases', bytes: 80 * MiB, cap: 100 * MiB, added_30d: 30 * MiB }, { part: 'guest_copies', bytes: 10 * MiB, cap: 60 * MiB, added_30d: null },
    { part: 'audit', bytes: MiB, cap: 20 * MiB, added_30d: null }, { part: 'unknown', bytes: 1, cap: 1 }, { part: 'other', bytes: 'x', cap: 1 },
    { part: 'flows', bytes: 2 * MiB, cap: 50 * MiB, added_30d: MiB },
  ]);
  assert.deepEqual(parts.map(part => part.part), ['database', 'cases', 'audit', 'flows', 'guest_copies', 'other']);
  assert.equal(spaceParts([{ part: 'cases', bytes: 1, cap: 2, added_30d: 0 }]), null, 'no whole-database row');
  assert.equal(spaceParts({ error: 'x' }), null);
  const warnings = spaceWarnings(parts, now);
  assert.deepEqual(warnings.map(warning => [warning.part, warning.full, warning.reachedAt]),
    [['database', false, null], ['cases', false, now + 20 * DAY]]);
  assert.deepEqual(spaceWarnings([{ part: 'cases', bytes: 100 * MiB, cap: 100 * MiB, added30d: 0 }], now).map(warning => [warning.full, warning.reachedAt]), [[true, now]]);
  assert.deepEqual(spaceWarnings([{ part: 'cases', bytes: 79.9 * MiB, cap: 100 * MiB, added30d: 90 * MiB }], now), []);
  // The line on the account page: the total against 400 MB, each part, and the warning with its numbers.
  const { renderToStaticMarkup } = require('react-dom/server');
  const { jsx } = require('react/jsx-runtime');
  const { SpaceLine } = load('src/core/space/SpaceLine.tsx');
  const html = renderToStaticMarkup(jsx(SpaceLine, { space: { measuredAt: new Date(now).toISOString(), parts }, lang: 'ru' }));
  assert.match(html, /Место в базе · занято 330 МБ из 400 МБ/);
  assert.match(html, /Кейсы: версии, пакеты, индекс адресов<\/span><span[^>]*>80 МБ из 100 МБ/);
  assert.match(html, /role="status"/);
  assert.match(html, /Вся база: занято 330 МБ из 400 МБ \(83 %\)\./);
  assert.match(html, /При темпе последних 30 дней предел наступит 6\sянваря\s2027\sг\.<\/li>/, 'one full stop after «г.»');
  const calm = renderToStaticMarkup(jsx(SpaceLine, { space: { measuredAt: new Date(now).toISOString(),
    parts: parts.map(part => ({ ...part, bytes: part.cap / 2 })) }, lang: 'en' }));
  assert.match(calm, /Database space · used 200 MB of 400 MB/);
  assert.doesNotMatch(calm, /role="status"/);
  // The journal past its 20 MB: an honest line, since its rows are still written from the reserve up to 450 MB (wave C1).
  const journal = renderToStaticMarkup(jsx(SpaceLine, { space: { measuredAt: new Date(now).toISOString(),
    parts: parts.map(part => part.part === 'audit' ? { ...part, bytes: 21 * MiB } : part) }, lang: 'ru' }));
  assert.match(journal, /Журнал: занято 21\sМБ из 20\sМБ \(105\s%\)\. Часть журнала заполнена: новые строки пишутся из запаса базы до 450\sМБ\./);
  assert.match(journal, /Журнал<\/span><span[^>]*>21\sМБ из 20\sМБ/);
  // The part of schemes (D1a): its own line, and at the cap new runs stop while saved ones stay.
  assert.match(html, /Схемы: версии и запуски<\/span><span[^>]*>2\sМБ из 50\sМБ/);
  const schemes = renderToStaticMarkup(jsx(SpaceLine, { space: { measuredAt: new Date(now).toISOString(),
    parts: parts.map(part => part.part === 'flows' ? { ...part, bytes: 50 * MiB } : part) }, lang: 'ru' }));
  assert.match(schemes, /Схемы: версии и запуски: занято 50\sМБ из 50\sМБ \(100\s%\)\. Предел достигнут: новые запуски схем не стартуют/);
});
