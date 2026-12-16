/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, imports = {}, Clock = Date, env = {}) {
  const target = path.join(__dirname, '..', file);
  const { outputText } = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', 'Date', 'process', outputText)(specifier =>
    Object.hasOwn(imports, specifier) ? imports[specifier] : require(specifier), fixture, fixture.exports, Clock, { env });
  return fixture.exports;
}

const failure = load('src/lib/monitor/failure.ts');
const schedule = load('src/lib/monitor/schedule.ts');

test('only the exact cron secret is accepted; any other header gets 401', () => {
  const secret = 'fixture-secret-of-thirty-two-chars';
  const { rejectUnlessCron } = load('src/lib/cron-auth.ts', { 'server-only': {} }, Date, { CRON_SECRET: secret });
  const status = (authorization, check = rejectUnlessCron) =>
    check(new Request('https://wallet.example', { headers: authorization === undefined ? {} : { authorization } }))?.status;
  assert.equal(status('Bearer ' + secret), undefined);
  for (const header of [undefined, '', secret, 'Bearer ', 'bearer ' + secret, 'Bearer ' + 'x'.repeat(secret.length),
    // same number of characters, but one of them takes two bytes
    'Bearer ' + 'x'.repeat(secret.length - 1) + '\u00e9']) assert.equal(status(header), 401);
  for (const env of [{}, { CRON_SECRET: '' }]) {
    const open = load('src/lib/cron-auth.ts', { 'server-only': {} }, Date, env).rejectUnlessCron;
    for (const header of [undefined, 'Bearer ', 'Bearer undefined']) assert.equal(status(header, open), 401);
  }
  // A secret shorter than 32 characters could be guessed: it is refused even when the header matches it.
  const short = load('src/lib/cron-auth.ts', { 'server-only': {} }, Date, { CRON_SECRET: 'x'.repeat(31) }).rejectUnlessCron;
  assert.equal(status('Bearer ' + 'x'.repeat(31), short), 401);
});

test('monitor eligibility matches both UTC cron slots and rolls over across midnight', () => {
  const configured = require('../vercel.json').crons.filter(job => job.path.startsWith('/api/cron/monitor'));
  assert.deepEqual(configured, [
    { path: '/api/cron/monitor', schedule: '0 3 * * *' },
    { path: '/api/cron/monitor/retry', schedule: '0 15 * * *' },
  ]);
  const window = (at, retries) => Object.values(schedule.monitorWindow(Date.parse(at), retries)).map(time => new Date(time).toISOString());
  assert.deepEqual(window('2026-11-30T00:00:00Z', false), ['2026-11-30T03:00:00.000Z', '2026-11-30T04:00:00.000Z']);
  assert.deepEqual(window('2026-11-30T03:04:00Z', true), ['2026-11-30T15:00:00.000Z', '2026-11-30T16:00:00.000Z']);
  assert.equal(window('2026-11-30T15:00:00Z', true)[0], '2026-11-30T15:00:00.000Z');
  assert.equal(window('2026-11-30T15:00:00Z', false)[0], '2026-12-01T03:00:00.000Z');
  assert.equal(window('2026-11-30T15:59:59Z', true)[0], '2026-12-01T03:00:00.000Z');
});

test('failed TRON and BTC checks keep reports and retry only due failures or abandoned attempts', async () => {
  let now = Date.parse('2026-11-30T03:05:00Z');
  class Clock extends Date {
    constructor(value = now) { super(value); }
    static now() { return now; }
  }
  const due = (id, chain, patch = {}) => ({
    id, address: id, chain, owner_id: 'owner', active: true,
    next_check_at: '2026-11-30T03:00:00.000Z', last_error: null, check_lease_until: null,
    last_checked_at: '2026-11-29T03:00:00Z', current_report_id: 'snapshot-' + id, ...patch,
  });
  const tron = due('tron', 'tron');
  const btc = due('btc', 'bitcoin');
  const healthy = due('healthy', 'bitcoin', { next_check_at: '2026-11-30T10:00:00.000Z' });
  const paused = due('paused', 'tron', { active: false, last_error: 'Previous failure' });
  const interrupted = due('interrupted', 'tron', {
    next_check_at: '2026-11-30T03:14:00.000Z', check_lease_until: '2026-11-30T03:14:00.000Z',
  });
  const monitors = [tron, btc, healthy, paused, interrupted];
  const calls = [], finalized = [];
  let refreshed = 0, cleanups = 0, sweeps = 0, notices = 0;
  const db = {
    from(table) {
      if (table === 'wallet_check_snapshots') return { delete: () => ({ lte: async () => { cleanups++; return {}; } }) };
      if (table === 'wallet_reports') return {
        select() { return this; }, eq() { return this; }, async single() { return { data: { report: {} } }; },
      };
      assert.equal(table, 'wallet_monitors');
      let rows = monitors.slice(), patch, ordered = false;
      return {
        select() { return this; },
        eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
        neq(key, value) { rows = rows.filter(row => row[key] !== value); return this; },
        maybeSingle() {
          assert.ok(rows.length <= 1);
          if (rows[0] && patch) Object.assign(rows[0], patch);
          return { data: structuredClone(rows[0] ?? null) };
        },
        lte(key, value) { rows = rows.filter(row => row[key] <= value); return this; },
        not(key, operator, value) { assert.equal(operator, 'is'); rows = rows.filter(row => row[key] !== value); return this; },
        or(filter) {
          const prefix = 'check_lease_until.is.null,check_lease_until.lte.';
          if (filter.startsWith(prefix)) {
            rows = rows.filter(row => !row.check_lease_until || row.check_lease_until <= filter.slice(prefix.length));
            return this;
          }
          assert.equal(filter, 'last_error.not.is.null,check_lease_until.not.is.null');
          rows = rows.filter(row => row.last_error !== null || row.check_lease_until !== null);
          return this;
        },
        update(value) { patch = value; return this; },
        order() { ordered = true; return this; },
        limit(count) { rows = rows.slice(0, count); return this; },
        then(resolve) {
          if (patch) rows.forEach(row => Object.assign(row, patch));
          if (ordered) rows.sort((a, b) => a.next_check_at.localeCompare(b.next_check_at));
          return resolve({ data: structuredClone(rows) });
        },
      };
    },
    async rpc(name, args) {
      // The daily run also clears guest network counts older than two days (C-11 step 6).
      if (name === 'core_budget_sweep') { sweeps++; return { data: 0, error: null }; }
      // And opens the space notice of each owner whose part reached 80 % of its cap (C-39, wave C2).
      if (name === 'core_space_notices') { notices++; return { data: 0, error: null }; }
      assert.equal(name, 'finish_wallet_monitor_scheduled');
      const row = monitors.find(item => item.id === args.p_monitor);
      assert.equal(row.check_lease_until, args.p_lease);
      assert.equal(row.current_report_id, args.p_baseline);
      assert.equal(args.p_report.complete, true);
      finalized.push(args.p_monitor);
      row.last_error = null;
      row.last_checked_at = new Clock().toISOString();
      row.next_check_at = args.p_next;
      row.check_lease_until = null;
      return { data: 0 };
    },
  };
  const env = { CRON_SECRET: 'fixture-secret-of-thirty-two-chars' };
  const { runMonitorSchedule, checkMonitorNow } = load('src/lib/monitor/run-schedule.ts', {
    'server-only': {},
    '@/lib/cron-auth': load('src/lib/cron-auth.ts', { 'server-only': {} }, Clock, env),
    'next/server': { NextResponse: { json: Response.json } },
    '@/lib/ofac/runtime': { refreshOfac: async () => ++refreshed },
    '@/lib/lists/server': { withPersonalMatches: async (_owner, report) => report },
    '@/lib/storage/server': { storageConfigured: () => true, reportDigest: () => 'fixture', storageClient: () => db },
    '@/lib/risk/engine': { buildReport: async (address, options) => {
      calls.push(address);
      assert.deepEqual(options, { fresh: true, monitoring: true });
      if (address === 'btc') throw new Error('Fixture BTC provider failure');
      return { sources: [{id:'tether_blacklist',status:'error'}], complete: address !== 'tron' || Clock.now() >= Date.parse('2026-11-30T15:00:00Z') };
    } },
    '@/programs/graph/radar/server': { monitorChanges: async () => ({}) },
    // No rise in these changes: no signal (ADR-047).
    '@/programs/graph/radar/signal': { radarSignal: (_report, rise) => { assert.equal(rise, undefined); return null; } },
    './failure': failure,
    '@/lib/monitor/schedule': schedule,
  }, Clock, env);
  const request = token => new Request('https://wallet.example/api/cron/monitor', { headers: { authorization: token } });
  const run = retries => runMonitorSchedule(request('Bearer fixture-secret-of-thirty-two-chars'), retries).then(response => response.json());
  assert.equal((await runMonitorSchedule(request('Bearer wrong'), true)).status, 401);
  const daily = await run(false);
  assert.equal(daily.failed, 2);
  assert.deepEqual([daily.snapshotCleanup, daily.budgetCleanup, sweeps, daily.spaceNotices, notices], ['ok', 'ok', 1, 0, 1]);
  assert.deepEqual(calls, ['tron', 'btc']);
  for (const item of [tron, btc]) {
    assert.equal(item.current_report_id, 'snapshot-' + item.id);
    assert.equal(item.next_check_at, '2026-11-30T15:00:00.000Z');
    assert.equal(item.check_lease_until, null);
    assert.ok(item.last_error);
  }
  now = Date.parse('2026-11-30T14:59:59.999Z');
  assert.equal((await run(true)).checked, 1);
  assert.deepEqual(calls, ['tron', 'btc', 'interrupted']);
  now = Date.parse('2026-11-30T15:03:00Z');
  const retry = await run(true);
  assert.equal(retry.checked, 1);
  assert.equal(retry.failed, 1);
  assert.equal(retry.snapshotCleanup, 'skipped');
  assert.deepEqual([retry.budgetCleanup, sweeps, retry.spaceNotices, notices], ['skipped', 1, 'skipped', 1]);
  assert.deepEqual(finalized, ['interrupted', 'tron']);
  assert.equal(tron.last_error, null);
  assert.ok(btc.last_error);
  assert.equal(btc.current_report_id, 'snapshot-btc');
  assert.equal(btc.next_check_at, '2026-12-01T03:00:00.000Z');
  assert.equal(tron.next_check_at, btc.next_check_at);
  await run(true);
  assert.deepEqual(calls, ['tron', 'btc', 'interrupted', 'tron', 'btc']);
  assert.equal(refreshed, 3);
  assert.equal(cleanups, 1);

  const manual = (row, owner = 'owner', checked = row.last_checked_at) =>
    checkMonitorNow(owner, row.id, row.current_report_id, checked);
  const seen = calls.length;
  assert.equal(await manual(healthy, 'other-owner'), 'stale');
  assert.equal(await manual(paused), 'stale');
  assert.equal(await manual(healthy, 'owner', 'wrong-time'), 'stale');
  assert.equal(calls.length, seen);
  const oldTime = healthy.last_checked_at;
  assert.deepEqual(await Promise.all([manual(healthy),manual(healthy)]), ['unchanged','stale']);
  assert.equal(await manual(healthy,'owner',oldTime), 'stale');
  assert.equal(calls.length, seen + 1);
  assert.equal(healthy.check_lease_until, null);
  assert.deepEqual(await manual(btc), {reason:'sources'});
  assert.equal(btc.last_error,'sources');
  assert.equal(btc.current_report_id, 'snapshot-btc');
  assert.equal(btc.check_lease_until, null);
  assert.ok(btc.last_error);
  now = Date.parse('2026-11-30T03:05:00Z');
  assert.deepEqual(await manual(tron), {reason:'tether'});
  assert.equal(tron.last_error,'tether');
  assert.equal(tron.current_report_id, 'snapshot-tron');
  assert.equal(tron.next_check_at, '2026-11-30T15:00:00.000Z');
  assert.equal(tron.check_lease_until, null);
});

test('monitor failure descriptions expose only known reasons in either language', () => {
  const source = (id, kind='error') => ({id, note:{kind}, status:'error'});
  for (const [expected,...sources] of [
    ['ofac',source('ofac_sdn')], ['onchain',source('onchain')], ['tether',source('tether_blacklist')],
    ['conflicts',source('onchain','transfer_conflicts')], ['multiple',source('onchain'),source('ofac_sdn')],
    ['sources',{id:'onchain',status:'checked'}],
    // A source that was not checked for a lasting reason is not a failure.
    ['onchain',source('onchain'),{id:'opensanctions',status:'unavailable',note:{kind:'error',reason:'quota_exhausted'}}],
  ]) assert.equal(failure.sourceFailure({sources}),expected);
  for (const unsafe of ['constructor','__proto__','private-data',null,{}]) {
    assert.equal(failure.safeFailure(unsafe),'unknown');
    assert.equal(failure.failureText(unsafe,true),'Проверка не завершилась. Предыдущий отчёт сохранён.');
  }
  assert.match(failure.failureText('ofac',false,true),/OFAC.*not added/);
  assert.doesNotMatch(failure.failureText('save',false),/retained/);
});
