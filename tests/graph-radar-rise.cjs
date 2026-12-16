/* Radar "rise only" (ADR-047, wave R1). A check is a signal only when the risk goes up; a fall, new transfers and a
   vanished flag are address history. The reference score is the lowest score since the last rise signal (CA-7). */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
/** Source modules with their real source imports; modules named in `stubs` are replaced. */
function sources(stubs = {}) {
  const loaded = new Map();
  function load(file) {
    const target = [file, file + '.ts', file + '.tsx'].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!target) throw new Error('No source for ' + file);
    if (!loaded.has(target)) {
      const fixture = { exports: {} };
      loaded.set(target, fixture.exports);
      const { outputText } = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      });
      new Function('require', 'module', 'exports', outputText)(name => Object.hasOwn(stubs, name) ? stubs[name]
        : name.startsWith('@/') ? load(path.join(root, 'src', name.slice(2)))
          : name.startsWith('.') ? load(path.resolve(path.dirname(target), name)) : require(name), fixture, fixture.exports);
    }
    return loaded.get(target);
  }
  return file => load(path.join(root, file));
}

const TRON = 'TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3';
const OWNER = 'owner-a';
const flag = (code, source, severity) => ({ code, source, severity, params: {} });
const OFAC = flag('OFAC_SDN_MATCH', 'ofac_sdn', 'high');
const PASS = flag('PASS_THROUGH', 'heuristics', 'medium');
const levelOf = score => score >= 70 ? 'high' : score >= 35 ? 'medium' : 'low';
/** A complete daily radar report of the fixture address. */
const report = (score, patch = {}) => ({
  id: TRON, chain: 'tron', address: TRON, score, level: levelOf(score), verdict: levelOf(score) === 'low' ? 'clean' : levelOf(score),
  complete: true, methodologyVersion: 'tron-v2', coverage: 'monitoring_ofac_onchain', flags: [], counterparties: [], sources: [],
  evidence: [], personalMatches: [], facts: {}, generatedAt: '2026-12-01T03:00:00.000Z', ...patch,
});

const radar = sources();
const { riskRise, riseReference, RISE_POINTS } = radar('src/programs/graph/radar/rise.ts');
const { reportChanges } = radar('src/programs/graph/radar/changes.ts');

test('score: 40 → 44 is history without a signal, 40 → 45 is a signal', () => {
  assert.equal(RISE_POINTS, 5);
  assert.equal(riskRise(report(40), report(44), 40), null);
  assert.deepEqual(reportChanges(report(40), report(44), 40), { risk: { before: 'medium', after: 'medium', score: 44, previousScore: 40 } });
  const rose = reportChanges(report(40), report(45), 40);
  assert.deepEqual(rose.rise, [{ kind: 'score', reference: 40, score: 45 }]);
  assert.deepEqual(rose.risk, { before: 'medium', after: 'medium', score: 45, previousScore: 40 });
});

test('score: 40 → 38 → 43 is a signal against the reference 38; a slow rise is compared with the lowest score (CA-7)', () => {
  const reference = riseReference([report(40), report(38)], report(38), report(43));
  assert.equal(reference, 38);
  assert.deepEqual(riskRise(report(38), report(43), reference), [{ kind: 'score', reference: 38, score: 43 }]);
  // 1–2 points a day: yesterday's score is 44, the lowest since the last signal is 40.
  assert.deepEqual(riskRise(report(44), report(45), riseReference([report(40), report(42), report(44)], report(44), report(45))),
    [{ kind: 'score', reference: 40, score: 45 }]);
  // The reference never lies above the previous check, whatever the caller passes.
  assert.deepEqual(riskRise(report(38), report(43), 41), [{ kind: 'score', reference: 38, score: 43 }]);
  // A score that did not move since the previous check is not a new rise.
  assert.equal(riskRise(report(45), report(45), 40), null);
  // Another methodology or coverage, an incomplete or insufficient report never sets the reference.
  const foreign = [report(10, { methodologyVersion: 'tron-v1' }), report(11, { coverage: undefined }), report(12, { complete: false }),
    report(13, { verdict: 'insufficient' }), report(14, { score: null })];
  assert.equal(riseReference(foreign, report(44), report(45)), 44);
  assert.equal(riseReference([report(40)], report(44, { methodologyVersion: 'tron-v1' }), report(45, { methodologyVersion: undefined })), null);
});

test('level down is history without a signal; level up is a signal', () => {
  // The OFAC counterparty left the analysis window: the level falls, the remaining flag is not new.
  const down = reportChanges(report(97, { flags: [flag('OFAC_COUNTERPARTY', 'ofac_sdn', 'high'), PASS] }), report(45, { flags: [PASS] }), 45);
  assert.equal(down.rise, undefined);
  assert.deepEqual(down.risk, { before: 'high', after: 'medium', score: 45, previousScore: 97 });
  assert.deepEqual(riskRise(report(33), report(36), 33), [{ kind: 'level', before: 'low', after: 'medium' }]);
});

test('only new transfers are history without a signal', () => {
  const before = report(40, { evidence: [{ txId: 'a'.repeat(64) }] });
  const after = report(40, { evidence: [{ txId: 'b'.repeat(64) }, { txId: 'a'.repeat(64) }] });
  assert.deepEqual(reportChanges(before, after, 40), { transactions: ['b'.repeat(64)] });
});

test('a new risk flag is a signal; a vanished flag, an info flag and an age flag that fades are not', () => {
  assert.deepEqual(riskRise(report(45), report(47, { flags: [PASS] }), 45), [{ kind: 'flag', code: 'PASS_THROUGH' }]);
  const vanished = reportChanges(report(45, { flags: [PASS] }), report(0), 0);
  assert.equal(vanished.rise, undefined);
  assert.equal(vanished.risk.after, 'low');
  assert.equal(riskRise(report(45), report(45, { flags: [flag('ADDRESS_POISONING_SEEN', 'heuristics', 'info')] }), 45), null);
  // NEW_ADDRESS becomes YOUNG_ADDRESS after 7 days: the same factor with less weight.
  const fresh = report(45, { flags: [flag('NEW_ADDRESS', 'heuristics', 'medium')] });
  assert.equal(riskRise(fresh, report(15, { flags: [flag('YOUNG_ADDRESS', 'heuristics', 'low')] }), 15), null);
  // A flag that grows more severe counts as a rise of that flag.
  const frozen = severity => flag('FROZEN_COUNTERPARTY', 'tether_blacklist', severity);
  assert.deepEqual(riskRise(report(45, { flags: [frozen('medium')] }), report(90, { flags: [frozen('high')] }), 45), [
    { kind: 'flag', code: 'FROZEN_COUNTERPARTY' },
    { kind: 'level', before: 'medium', after: 'high' },
    { kind: 'score', reference: 45, score: 90 },
  ]);
});

test('a new OFAC or USDT freeze flag and a new personal blocklist or custom list match are list signals', () => {
  assert.deepEqual(riskRise(report(40), report(40, { flags: [flag('USDT_FROZEN', 'tether_blacklist', 'high')] }), 40)[0],
    { kind: 'list', code: 'USDT_FROZEN' });
  // Matches are counted by address: a second sanctioned counterparty under the same flag is new, the same one again is not.
  const sanctioned = (...parties) => ({ ...flag('OFAC_COUNTERPARTY', 'ofac_sdn', 'high'),
    evidence: [{ kind: 'transactions', indexes: [0] }, ...parties.map(address => ({ kind: 'ofac', address, uid: 1, publishDate: null }))] });
  assert.equal(riskRise(report(90, { flags: [sanctioned('TPartyA')] }), report(90, { flags: [sanctioned('TPartyA')] }), 90), null);
  assert.deepEqual(riskRise(report(90, { flags: [sanctioned('TPartyA')] }), report(90, { flags: [sanctioned('TPartyA', 'TPartyB')] }), 90),
    [{ kind: 'list', code: 'OFAC_COUNTERPARTY' }]);
  // A flag saved without evidence covers every match of its code: no catch-up signal.
  assert.equal(riskRise(report(90, { flags: [flag('OFAC_COUNTERPARTY', 'ofac_sdn', 'high')] }), report(90, { flags: [sanctioned('TPartyA')] }), 90), null);
  const match =(patch = {}) => ({ address: TRON, category: 'blacklist', label: 'One', reason: 'Reason', source: 'Fixture', scope: 'address', updated_at: 'old', ...patch });
  assert.deepEqual(riskRise(report(40), report(40, { personalMatches: [match()] }), 40), [{ kind: 'personal_list', scope: 'address' }]);
  assert.deepEqual(riskRise(report(40), report(40, { personalMatches: [match({ category: 'custom', listId: 'list-1', address: 'TParty', scope: 'counterparty' })] }), 40),
    [{ kind: 'personal_list', scope: 'counterparty' }]);
  // A trusted list is not a risk; an edited label or date is the same match.
  assert.equal(riskRise(report(40), report(40, { personalMatches: [match({ category: 'trusted' })] }), 40), null);
  assert.equal(riskRise(report(40, { personalMatches: [match()] }), report(40, { personalMatches: [match({ label: 'Two', updated_at: 'new' })] }), 40), null);
  assert.ok(reportChanges(report(40, { personalMatches: [match()] }), report(40, { personalMatches: [match({ label: 'Two' })] }), 40).personalLists);
  // An address moved from the trusted list to the blocklist is a new match.
  assert.deepEqual(riskRise(report(40, { personalMatches: [match({ category: 'trusted' })] }), report(40, { personalMatches: [match()] }), 40),
    [{ kind: 'personal_list', scope: 'address' }]);
});

test('across a methodology change only a new list match is a signal; the change itself is a history entry', () => {
  const before = report(40, { methodologyVersion: 'tron-v1' });
  const listed = reportChanges(before, report(97, { flags: [OFAC, PASS] }), 40);
  assert.deepEqual(listed.rise, [{ kind: 'list', code: 'OFAC_SDN_MATCH' }]);
  assert.deepEqual(listed.methodology, { before: 'tron-v1', after: 'tron-v2' });
  const quiet = reportChanges(before, report(97, { flags: [PASS] }), 40);
  assert.equal(quiet.rise, undefined);
  assert.deepEqual(quiet.methodology, { before: 'tron-v1', after: 'tron-v2' });
  // A change of coverage is treated the same way.
  assert.deepEqual(riskRise(report(40, { coverage: undefined }), report(97, { flags: [OFAC, PASS] }), 40), [{ kind: 'list', code: 'OFAC_SDN_MATCH' }]);
});

test('an incomplete check is no signal and never lowers the reference', () => {
  const failed = report(97, { complete: false, flags: [OFAC] });
  assert.equal(riskRise(report(40), failed, 40), null);
  assert.equal(reportChanges(report(40), failed, 40).rise, undefined);
  assert.equal(riskRise(report(40, { complete: false }), report(97, { flags: [OFAC] }), 40), null);
  assert.equal(riseReference([report(5, { complete: false })], report(40), report(44)), 40);
});

/** In-memory tables behind the PostgREST query shapes that the radar check and the routes use. */
function memoryDatabase(tables, rpcs) {
  const read = (row, column) => {
    const [field, ...keys] = column.split(/->>?/);
    let value = field.split('.').reduce((value, key) => value?.[key], row);
    for (const key of keys) value = value?.[key];
    if (column.includes('->>') && value != null && typeof value !== 'string') value = JSON.stringify(value);
    return value ?? null;
  };
  const project = (row, fields) => fields === '*' ? structuredClone(row) : Object.fromEntries((fields.match(/(?:[^,(]|\([^)]*\))+/g) ?? []).map(item => {
    const embedded = /^(\w+):\w+!inner\(([^)]*)\)$/.exec(item);
    if (embedded) return [embedded[1], Object.fromEntries(embedded[2].split(',').map(column => [column, row[embedded[1]]?.[column] ?? null]))];
    const [alias, column] = item.includes(':') ? item.split(':') : [item.split(/->>?/).at(-1), item];
    return [alias, structuredClone(read(row, column))];
  }));
  return {
    tables,
    rpc: async (name, args) => rpcs[name](args),
    from(table) {
      const filters = [], orders = [];
      let fields = '*', options = {}, patch, slice, single;
      const run = () => {
        const rows = (tables[table] ?? []).filter(row => filters.every(match => match(table === 'wallet_monitor_events'
          ? { ...row, monitor: tables.wallet_monitors.find(monitor => monitor.id === row.monitor_id) } : row)));
        if (patch) rows.forEach(row => Object.assign(row, patch));
        const views = rows.map(row => table === 'wallet_monitor_events' ? { ...row, monitor: tables.wallet_monitors.find(monitor => monitor.id === row.monitor_id) } : row)
          .sort((a, b) => {
            for (const [column, ascending] of orders) {
              const x = read(a, column), y = read(b, column);
              if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
            }
            return 0;
          });
        if (options.head) return { data: null, count: views.length, error: null };
        const data = (slice ? views.slice(...slice) : views).map(row => project(row, fields));
        if (single === 'one') return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: 'Expected one row' } };
        if (single === 'maybe') return { data: data[0] ?? null, error: null };
        return { data, count: options.count ? views.length : null, error: null };
      };
      const builder = {
        select(value = '*', settings = {}) { fields = value; options = settings; return builder; },
        update(value) { patch = value; return builder; },
        eq(column, value) { filters.push(row => read(row, column) === value); return builder; },
        neq(column, value) { filters.push(row => read(row, column) !== value); return builder; },
        gte(column, value) { filters.push(row => read(row, column) >= value); return builder; },
        lte(column, value) { filters.push(row => read(row, column) <= value); return builder; },
        in(column, values) { filters.push(row => values.includes(read(row, column))); return builder; },
        not(column, operator, value) {
          assert.deepEqual([operator, value], ['is', null]);
          filters.push(row => read(row, column) !== null);
          return builder;
        },
        or(expression) {
          const lease = /^check_lease_until\.is\.null,check_lease_until\.lte\.(.+)$/.exec(expression);
          assert.ok(lease, expression);
          filters.push(row => row.check_lease_until === null || row.check_lease_until <= lease[1]);
          return builder;
        },
        order(column, { ascending = true } = {}) { orders.push([column, ascending]); return builder; },
        range(from, to) { slice = [from, to + 1]; return builder; },
        limit(count) { slice = [0, count]; return builder; },
        maybeSingle() { single = 'maybe'; return builder; },
        single() { single = 'one'; return builder; },
        then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
      };
      return builder;
    },
  };
}

test('done when: an invented history of 6 checks gives 2 signals instead of 5; the history keeps all 5 entries', async () => {
  const MONITOR = '00000000-0000-4000-8000-000000000001';
  const day = n => new Date(Date.UTC(2026, 11, 1 + n, 3)).toISOString();
  let now = day(0);
  const seen = new Set();
  const tables = {
    wallet_monitors: [{ id: MONITOR, owner_id: OWNER, chain: 'tron', address: TRON, active: true, label: null, current_report_id: 'report-0',
      last_checked_at: day(0), next_check_at: day(1), check_lease_until: null, last_error: null, created_at: day(0) }],
    wallet_reports: [
      // A batch check saved before the address was added to the radar, and another owner's report: never a reference.
      { id: 'report-batch', owner_id: OWNER, chain: 'tron', address: TRON, report: report(20, { generatedAt: day(-10) }), created_at: day(-10) },
      { id: 'report-other', owner_id: 'owner-b', chain: 'tron', address: TRON, report: report(0, { generatedAt: day(0) }), created_at: day(0) },
      { id: 'report-0', owner_id: OWNER, chain: 'tron', address: TRON, report: report(40, { generatedAt: day(0) }), created_at: day(0) },
    ],
    wallet_monitor_events: [],
    wallet_source_snapshots: [],
    wallet_cases: [],
  };
  const db = memoryDatabase(tables, {
    // finish_wallet_monitor(_scheduled): new transfers are deduplicated; any change saves a report and one event with status "new".
    finish_wallet_monitor_scheduled(args) {
      const monitor = tables.wallet_monitors.find(row => row.id === args.p_monitor);
      if (!monitor.active || monitor.check_lease_until !== args.p_lease || monitor.current_report_id !== args.p_baseline) return { data: -1 };
      assert.equal(args.p_report.complete, true);
      for (const { txId } of tables.wallet_reports.find(row => row.id === args.p_baseline).report.evidence) seen.add(txId);
      const { transactions = [], ...changes } = args.p_changes;
      const fresh = transactions.filter(txId => !seen.has(txId));
      fresh.forEach(txId => seen.add(txId));
      if (fresh.length) changes.transactions = fresh;
      const changed = Object.keys(changes).length > 0;
      if (changed) {
        const saved = { id: 'report-' + tables.wallet_reports.length, owner_id: monitor.owner_id, chain: monitor.chain, address: monitor.address, report: args.p_report, created_at: now };
        tables.wallet_reports.push(saved);
        tables.wallet_monitor_events.push({ id: crypto.randomUUID(), owner_id: monitor.owner_id, monitor_id: monitor.id, report_id: saved.id, changes,
          status: 'new', status_revision: 0, close_reason: null, case_id: null, created_at: now });
        monitor.current_report_id = saved.id;
      }
      Object.assign(monitor, { last_checked_at: args.p_report.generatedAt, last_error: null, check_lease_until: null, next_check_at: args.p_next });
      return { data: changed ? 1 : 0 };
    },
    // The SQL list counts every event with status "new" (20261130031857_wallet_monitored_wallets.sql).
    list_monitored_wallets({ p_owner }) {
      return { data: tables.wallet_monitors.filter(monitor => monitor.owner_id === p_owner).map(monitor => {
        const events = tables.wallet_monitor_events.filter(event => event.monitor_id === monitor.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
        return { id: monitor.id, chain: monitor.chain, address: monitor.address, active: monitor.active, label: monitor.label,
          last_checked_at: monitor.last_checked_at, next_check_at: monitor.next_check_at, last_error: monitor.last_error, report_id: monitor.current_report_id,
          level: null, score: null, cases: [], new_alerts: events.filter(event => event.status === 'new').length,
          latest_alert: events[0] ? { id: events[0].id, status: events[0].status, created_at: events[0].created_at } : null };
      }) };
    },
  });
  let next;
  const app = sources({
    'server-only': {},
    'next/server': { NextResponse: { json: Response.json } },
    '@/lib/storage/server': { storageConfigured: () => true, storageClient: () => db, reportDigest: () => 'fixture-digest' },
    '@/lib/api/owner-route': {
      // Both signatures: ownerRoute(request, action) and ownerRoute(request, path, action).
      ownerRoute: async (request, ...rest) => {
        const owner = request.headers.get('authorization');
        return owner ? rest.at(-1)(owner) : Response.json({ error: 'sign_in' }, { status: 401 });
      },
      privateJson: (body, status = 200) => Response.json(body, { status }),
      readJsonBody: request => request.json().catch(() => null),
    },
    '@/lib/rate-limit': { LIMITS: {}, clientIp: () => 'fixture', rateLimit: () => ({ ok: true }) },
    '@/lib/risk/engine': { buildReport: async () => next },
    '@/lib/lists/server': { withPersonalMatches: async (_owner, checked) => checked },
    '@/lib/ofac/runtime': { refreshOfac: async () => 'fixture' },
    '@/lib/cron-auth': { rejectUnlessCron: () => undefined },
    '@/lib/monitor/server': { startMonitor: async () => ({}), monitorLimitError: () => false },
    '@/lib/storage/check-snapshots': {},
    '@/lib/risk/graph': { buildCaseReportGraph: () => ({ nodes: [], edges: [] }) },
  });
  const { checkMonitorNow } = app('src/lib/monitor/run-schedule.ts');
  const alerts = app('src/app/api/monitor-alerts/route.ts');
  const account = app('src/app/api/account/route.ts');
  const monitoring = app('src/app/api/monitoring/route.ts');

  const tx = 'c'.repeat(64);
  const checks = [
    report(38),                                               // 1: a fall: history
    report(41),                                               // 2: 3 points over the reference 38: history
    report(41, { evidence: [{ txId: tx }] }),                  // 3: a new transfer: history
    { ...report(0), complete: false, sources: [{ id: 'onchain', status: 'error', note: { kind: 'error' } }] }, // 4: incomplete
    report(43, { evidence: [{ txId: tx }] }),                  // 5: 2 points over yesterday, 5 over the reference 38: signal
    report(92, { flags: [OFAC], evidence: [{ txId: tx }] }),   // 6: an OFAC match: signal
  ];
  for (const [index, checked] of checks.entries()) {
    now = day(index + 1);
    next = { ...checked, generatedAt: now };
    const monitor = tables.wallet_monitors[0];
    const before = { reports: tables.wallet_reports.length, events: tables.wallet_monitor_events.length, current: monitor.current_report_id };
    const result = await checkMonitorNow(OWNER, MONITOR, monitor.current_report_id, monitor.last_checked_at);
    if (checked.complete) {
      assert.equal(result, 'changed', 'check ' + (index + 1));
    } else {
      // An incomplete check changes nothing: no report, no event, the same baseline.
      assert.deepEqual(result, { reason: 'onchain' });
      assert.deepEqual({ reports: tables.wallet_reports.length, events: tables.wallet_monitor_events.length, current: monitor.current_report_id }, before);
    }
  }

  const events = tables.wallet_monitor_events;
  // The old rule: every change was an alert with status "new".
  assert.equal(events.length, 5);
  assert.equal(events.filter(event => event.status === 'new').length, 5);
  assert.deepEqual(events.map(event => event.changes.rise), [undefined, undefined, undefined,
    [{ kind: 'score', reference: 38, score: 43 }],
    // After the signal at 43 the reference starts again from 43.
    [{ kind: 'list', code: 'OFAC_SDN_MATCH' }, { kind: 'level', before: 'medium', after: 'high' }, { kind: 'score', reference: 43, score: 92 }]]);
  assert.deepEqual(events.slice(0, 3).map(event => event.changes), [
    { risk: { before: 'medium', after: 'medium', score: 38, previousScore: 40 } },
    { risk: { before: 'medium', after: 'medium', score: 41, previousScore: 38 } },
    { transactions: [tx] },
  ]);

  const get = (route, url, owner = OWNER) => route.GET(new Request('https://wallet.example' + url, { headers: owner ? { authorization: owner } : {} })).then(response => response.json());
  // The counter, the queue and the account tile show 2 signals.
  assert.deepEqual(await get(alerts, '/api/monitor-alerts?count=new'), { count: 2 });
  assert.deepEqual((await get(alerts, '/api/monitor-alerts?status=new')).alerts.map(alert => alert.id), [events[4].id, events[3].id]);
  assert.equal((await get(alerts, `/api/monitor-alerts?status=new&monitor=${MONITOR}`)).alerts.length, 2);
  assert.equal((await get(account, '/api/account')).newAlertCount, 2);
  const [wallet] = (await get(monitoring, '/api/monitoring')).wallets;
  assert.equal(wallet.new_alerts, 2);
  assert.deepEqual(wallet.latest_alert, { id: events[4].id, status: 'new', created_at: events[4].created_at });
  // The address history keeps every entry, and a direct link to an older entry still opens it.
  assert.deepEqual((await get(alerts, `/api/monitor-alerts?status=all&monitor=${MONITOR}`)).alerts.map(alert => alert.id), events.map(event => event.id).reverse());
  assert.deepEqual((await get(alerts, `/api/monitor-alerts?alert=${events[2].id}`)).alerts.map(alert => alert.id), [events[2].id]);
  // Another owner sees nothing.
  assert.deepEqual(await get(alerts, '/api/monitor-alerts?count=new', 'owner-b'), { count: 0 });
  assert.deepEqual((await get(monitoring, '/api/monitoring', 'owner-b')).wallets, []);
});
