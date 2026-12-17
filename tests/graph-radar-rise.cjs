/* Radar "rise only" (ADR-047, wave R1). A check is a signal only when the risk goes up; a fall, new transfers and a
   vanished flag are address history. The reference score is the lowest score since the last rise signal (CA-7).
   Wave R2 «Экран радара»: «почему вырос» is riseReasons of two saved reports, the address card shows a fall as a history
   entry (CA-8), the rise table compares windows that end at the last full check, and the bars count rises by day. */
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
const { riskRise, riseReasons, riseReference, RISE_POINTS } = radar('src/programs/graph/radar/rise.ts');
const { reportChanges, historyEntry } = radar('src/programs/graph/radar/changes.ts');
const { radarComparison, radarEnd, radarTrend, riseDays } = radar('src/programs/graph/radar/history.ts');

test('score: 40 → 45 is history without a signal, 40 → 46 is a signal (threshold 6, owner 2026-12-17)', () => {
  assert.equal(RISE_POINTS, 6);
  assert.equal(riskRise(report(40), report(45), 40), null);
  assert.deepEqual(reportChanges(report(40), report(45), 40), { risk: { before: 'medium', after: 'medium', score: 45, previousScore: 40 } });
  const rose = reportChanges(report(40), report(46), 40);
  assert.deepEqual(rose.rise, [{ kind: 'score', reference: 40, score: 46 }]);
  assert.deepEqual(rose.risk, { before: 'medium', after: 'medium', score: 46, previousScore: 40 });
});

test('score: 40 → 38 → 44 is a signal against the reference 38; a slow rise is compared with the lowest score (CA-7)', () => {
  const reference = riseReference([report(40), report(38)], report(38), report(44));
  assert.equal(reference, 38);
  assert.deepEqual(riskRise(report(38), report(44), reference), [{ kind: 'score', reference: 38, score: 44 }]);
  // 1–2 points a day: yesterday's score is 44, the lowest since the last signal is 40.
  assert.deepEqual(riskRise(report(44), report(46), riseReference([report(40), report(42), report(44)], report(44), report(46))),
    [{ kind: 'score', reference: 40, score: 46 }]);
  // The reference never lies above the previous check, whatever the caller passes.
  assert.deepEqual(riskRise(report(38), report(44), 41), [{ kind: 'score', reference: 38, score: 44 }]);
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

test('riseReasons (R2): every way the risk is above the previous report, one point too; a fall, new transfers and an incomplete check give none', () => {
  assert.deepEqual(riseReasons(report(40), report(41)), [{ kind: 'score', reference: 40, score: 41 }]);
  assert.equal(riskRise(report(40), report(41), 40), null, 'one point is no signal');
  assert.deepEqual(riseReasons(report(45), report(92, { flags: [OFAC, PASS] })), [{ kind: 'list', code: 'OFAC_SDN_MATCH' },
    { kind: 'flag', code: 'PASS_THROUGH' }, { kind: 'level', before: 'medium', after: 'high' }, { kind: 'score', reference: 45, score: 92 }]);
  assert.deepEqual(riseReasons(report(92, { flags: [OFAC, PASS] }), report(45, { flags: [PASS] })), []);
  // A factor that is new while another goes is a reason even when the score falls, as for a signal (ADR-047).
  assert.deepEqual(riseReasons(report(92, { flags: [OFAC] }), report(45, { flags: [PASS] })), [{ kind: 'flag', code: 'PASS_THROUGH' }]);
  assert.deepEqual(riseReasons(report(40), report(40, { evidence: [{ txId: 'a'.repeat(64) }] })), []);
  assert.deepEqual(riseReasons(report(40), report(97, { flags: [OFAC], complete: false })), []);
  assert.deepEqual(riseReasons(report(40, { complete: false }), report(97, { flags: [OFAC] })), []);
  // Across a methodology change only a new list match counts.
  assert.deepEqual(riseReasons(report(40, { methodologyVersion: 'tron-v1' }), report(97, { flags: [OFAC, PASS] })), [{ kind: 'list', code: 'OFAC_SDN_MATCH' }]);
  // A personal list match is a reason the owner sees on the card; it never enters a signal (C-33).
  const match = { address: TRON, category: 'blacklist', label: 'One', reason: 'Reason', source: 'Fixture', scope: 'address', updated_at: 'old' };
  assert.deepEqual(riseReasons(report(40), report(40, { personalMatches: [match] })), [{ kind: 'personal_list', scope: 'address' }]);
  // riskRise is riseReasons with the rule of a signal: the reference score and RISE_POINTS (6).
  assert.equal(riskRise(report(41), report(43), 38), null, '5 points over the reference is no signal');
  assert.deepEqual(riskRise(report(41), report(44), 38), [{ kind: 'score', reference: 38, score: 44 }]);
  assert.deepEqual(riseReasons(report(41), report(43)), [{ kind: 'score', reference: 41, score: 43 }]);
});

test('historyEntry (R2): what changed between two saved reports, the reasons of a rise and the flags behind them without their evidence (CA-8)', () => {
  assert.deepEqual(historyEntry(report(92, { flags: [OFAC, PASS] }), report(45, { flags: [PASS] })),
    { risk: { before: 'high', after: 'medium', score: 45, previousScore: 92 }, rise: [], flags: [] });
  assert.deepEqual(historyEntry(report(45), report(45, { evidence: [{ txId: 'a'.repeat(64) }, { txId: 'b'.repeat(64) }] })),
    { transactions: 2, rise: [], flags: [] });
  const listed = { ...OFAC, evidence: [{ kind: 'ofac', address: TRON, uid: 1, publishDate: null }] };
  const rose = historyEntry(report(45, { flags: [PASS] }), report(92, { flags: [listed, PASS] }));
  assert.deepEqual(rose.rise, [{ kind: 'list', code: 'OFAC_SDN_MATCH' }, { kind: 'level', before: 'medium', after: 'high' },
    { kind: 'score', reference: 45, score: 92 }]);
  assert.deepEqual(rose.flags, [OFAC]);
  assert.deepEqual(historyEntry(report(40, { methodologyVersion: 'tron-v1' }), report(40)), { methodology: { before: 'tron-v1', after: 'tron-v2' }, rise: [], flags: [] });
});

test('the rise table (R2): windows end at the last full check, a quiet window is 0, another methodology is no comparison; the bars count rises by UTC day', () => {
  const day = n => new Date(Date.UTC(2026, 10, 1 + n, 3)).toISOString();
  const point = (id, n, score, patch = {}) => ({ id, generated_at: day(n), score, level: levelOf(score), method: 'tron-v2',
    coverage: 'monitoring_ofac_onchain', verdict: levelOf(score), complete: true, ...patch });
  const first = { id: 'w1', report_id: 'a3', last_checked_at: day(29),
    history: [point('a3', 28, 60), point('a2', 20, 50), point('a1', 10, 55), point('a0', -5, 40)] };
  // Reports are saved only on change: the latest report is a day old, the address was checked today and did not move.
  assert.equal(radarComparison(first, 1).delta, 0);
  assert.deepEqual([radarComparison(first, 7).baseline.id, radarComparison(first, 7).delta], ['a2', 10]);
  assert.deepEqual([radarComparison(first, 30).baseline.id, radarComparison(first, 30).delta], ['a0', 20]);
  // Without a last check the windows end at the latest report; a daily check that ran a little later still counts as that day.
  const late = { ...first, report_id: 'b1', last_checked_at: null,
    history: [point('b1', 28, 60), { ...point('b0', 27, 52), generated_at: new Date(Date.UTC(2026, 10, 28, 3, 40)).toISOString() }] };
  assert.equal(radarComparison(late, 1).delta, 8);
  const second = { id: 'w2', report_id: 'c2', last_checked_at: day(29),
    history: [point('c2', 28, 47), point('c1', 27, 45, { method: 'tron-v1' }), point('c0', 26, 10, { method: 'tron-v1' })] };
  assert.equal(radarComparison(second, 7).delta, undefined, 'another methodology is no comparison');
  assert.deepEqual(radarComparison({ ...second, history: [{ ...second.history[0], verdict: 'insufficient' }] }, 1), {});
  const bars = riseDays([first, second], Date.parse(day(29)));
  assert.equal(bars.length, 30);
  assert.deepEqual([bars[0].day, bars.at(-1).day], [day(0).slice(0, 10), day(29).slice(0, 10)]);
  assert.deepEqual(bars.filter(bar => bar.wallets.length).map(bar => [bar.day, bar.wallets]),
    [[day(10).slice(0, 10), ['w1']], [day(27).slice(0, 10), ['w2']], [day(28).slice(0, 10), ['w1']]]);
  // The card's chart of the same 30 days opens with the report the comparison counts from, older than the window.
  const trend = radarTrend(first.history, first.history[0], 30, radarEnd(first, first.history[0]));
  assert.deepEqual(trend.map(item => [item.id, item.score]), [['a0', 40], ['a1', 55], ['a2', 50], ['a3', 60]]);
  assert.equal(trend[0].id, radarComparison(first, 30).baseline.id);
  assert.deepEqual(radarTrend(second.history, second.history[0], 30, radarEnd(second, second.history[0])).map(item => item.score), [null, null, 47],
    'another methodology is a gap, never the opening');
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
        const rows = (tables[table] ?? []).filter(row => filters.every(match => match(row)));
        if (patch) rows.forEach(row => Object.assign(row, patch));
        const views = [...rows].sort((a, b) => {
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

/** The radar's server modules over an in-memory database; `next` gives the report a check builds. */
function radarApp(db, next = () => undefined) {
  return sources({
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
    '@/lib/risk/engine': { buildReport: async () => next() },
    '@/lib/lists/server': { withPersonalMatches: async (_owner, checked) => checked },
    '@/lib/ofac/runtime': { refreshOfac: async () => 'fixture' },
    '@/lib/cron-auth': { rejectUnlessCron: () => undefined },
    '@/programs/graph/radar/start': { startMonitor: async () => ({}), monitorLimitError: () => false },
    '@/lib/storage/check-snapshots': {},
  });
}
/** list_monitored_wallets (20261217070200_drop_alerts.sql): the owner's addresses that are not removed, with their current report. */
const listMonitored = tables => ({ p_owner }) => ({ data: tables.wallet_monitors.filter(monitor => monitor.owner_id === p_owner && monitor.next_check_at !== 'infinity')
  .map(monitor => {
    const current = tables.wallet_reports.find(row => row.id === monitor.current_report_id)?.report;
    return { id: monitor.id, chain: monitor.chain, address: monitor.address, active: monitor.active, label: monitor.label, last_checked_at: monitor.last_checked_at,
      next_check_at: monitor.next_check_at, last_error: monitor.last_error, report_id: monitor.current_report_id, level: current?.level ?? null,
      score: current?.score ?? null, cases: [] };
  }) });

test('done when: an invented history of 7 checks gives 2 signals in one task instead of 6 alerts; every change keeps its report (wave C2)', async () => {
  const MONITOR = '00000000-0000-4000-8000-000000000001';
  const day = n => new Date(Date.UTC(2026, 11, 1 + n, 3)).toISOString();
  let now = day(0);
  const seen = new Set();
  const tables = {
    wallet_monitors: [{ id: MONITOR, owner_id: OWNER, chain: 'tron', address: TRON, active: true, label: null, current_report_id: 'report-0',
      last_checked_at: day(0), next_check_at: day(1), check_lease_until: null, last_error: null, created_at: day(0) }],
    wallet_reports: [
      // A batch check saved before the address was added to the radar, and another owner's report: never a reference.
      { id: 'report-batch', owner_id: OWNER, chain: 'tron', address: TRON, report: report(20, { generatedAt: day(-10), coverage: undefined }),
        generated_at: day(-10), created_at: day(-10) },
      { id: 'report-other', owner_id: 'owner-b', chain: 'tron', address: TRON, report: report(0, { generatedAt: day(0) }), generated_at: day(0), created_at: day(0) },
      { id: 'report-0', owner_id: OWNER, chain: 'tron', address: TRON, report: report(40, { generatedAt: day(0) }), generated_at: day(0), created_at: day(0) },
    ],
    core_signals: [],
    core_tasks: [],
    wallet_source_snapshots: [],
    wallet_cases: [],
  };
  const changesOf = [];
  const db = memoryDatabase(tables, {
    // finish_wallet_monitor_scheduled with p_signal (20261217030000): new transfers are deduplicated; any change saves a report;
    // a rise hands its envelope to emit_signal, which names that report and puts the signal in the one open task of the wallet.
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
      if (args.p_signal) assert.ok(changes.rise, 'a signal comes only with a rise');
      if (changed) {
        const saved = { id: 'report-' + tables.wallet_reports.length, owner_id: monitor.owner_id, chain: monitor.chain, address: monitor.address, report: args.p_report,
          generated_at: args.p_report.generatedAt, created_at: now };
        if (args.p_signal) {
          assert.equal(args.p_signal.sourceRef, undefined, 'the SQL adds sourceRef');
          const body = JSON.stringify({ ...args.p_signal, sourceRef: { kind: 'report', id: saved.id, sha256: 'f'.repeat(64) } });
          let task = tables.core_tasks.find(row => row.owner_id === monitor.owner_id && row.origin_ref === args.p_signal.groupKey && row.state !== 'done' && row.signal_count < 150);
          if (!task) {
            task = { id: crypto.randomUUID(), owner_id: monitor.owner_id, kind: 'triage', source: 'monitor', origin_ref: args.p_signal.groupKey, state: 'open',
              priority: 'low', signal_count: 0, due_at: day(30), created_at: now, updated_at: now };
            tables.core_tasks.push(task);
          }
          if (args.p_signal.severity === 'high') task.priority = 'high';
          task.signal_count++;
          task.updated_at = now;
          tables.core_signals.push({ id: crypto.randomUUID(), owner_id: monitor.owner_id, source: 'monitor', group_key: args.p_signal.groupKey,
            received_at: now, body, task_id: task.id });
        }
        tables.wallet_reports.push(saved);
        changesOf.push(changes);
        monitor.current_report_id = saved.id;
      }
      Object.assign(monitor, { last_checked_at: args.p_report.generatedAt, last_error: null, check_lease_until: null, next_check_at: args.p_next });
      return { data: changed ? 1 : 0 };
    },
    list_monitored_wallets: listMonitored(tables),
    // core_inbox_badge: an open high task, an open notice or an overdue task.
    core_inbox_badge({ p_owner }) {
      return { data: tables.core_tasks.filter(task => task.owner_id === p_owner && task.state !== 'done'
        && ((task.state === 'open' && (task.priority === 'high' || task.kind === 'notice')) || task.due_at < now)).length, error: null };
    },
  });
  let next;
  const app = radarApp(db, () => next);
  const { checkMonitorNow } = app('src/programs/graph/radar/run-schedule.ts');
  const account = app('src/app/api/account/route.ts');
  const monitoring = app('src/app/api/monitoring/route.ts');

  const tx = 'c'.repeat(64);
  const blocklist = { address: TRON, category: 'blacklist', label: 'TRAP-LABEL', reason: 'TRAP-NOTE', source: 'TRAP-SOURCE', scope: 'address', updated_at: 'old' };
  const checks = [
    report(38),                                               // 1: a fall: history
    report(41),                                               // 2: 3 points over the reference 38: history
    report(41, { evidence: [{ txId: tx }] }),                  // 3: a new transfer: history
    { ...report(0), complete: false, sources: [{ id: 'onchain', status: 'error', note: { kind: 'error' } }] }, // 4: incomplete
    report(44, { evidence: [{ txId: tx }] }),                  // 5: 3 points over yesterday, 6 over the reference 38: signal
    report(92, { flags: [OFAC], evidence: [{ txId: tx }] }),   // 6: an OFAC match: signal
    report(92, { flags: [OFAC], evidence: [{ txId: tx }], personalMatches: [blocklist] }), // 7: a personal list match alone: no signal (C-33)
  ];
  const results = [];
  for (const [index, checked] of checks.entries()) {
    now = day(index + 1);
    next = { ...checked, generatedAt: now };
    const monitor = tables.wallet_monitors[0];
    const before = { reports: tables.wallet_reports.length, signals: tables.core_signals.length, current: monitor.current_report_id };
    results.push(await checkMonitorNow(OWNER, MONITOR, monitor.current_report_id, monitor.last_checked_at));
    // An incomplete check changes nothing: no report, no signal, the same baseline.
    if (!checked.complete) assert.deepEqual({ reports: tables.wallet_reports.length, signals: tables.core_signals.length, current: tables.wallet_monitors[0].current_report_id }, before);
  }
  assert.deepEqual(results, ['changed', 'changed', 'changed', { reason: 'onchain' }, 'signal', 'signal', 'changed']);

  // The old rule made an alert of every change: 6. Every change still keeps its report, the address history.
  assert.equal(changesOf.length, 6);
  assert.equal(tables.wallet_reports.filter(row => row.owner_id === OWNER).length, 2 + 6);
  assert.deepEqual(changesOf.slice(0, 3), [
    { risk: { before: 'medium', after: 'medium', score: 38, previousScore: 40 } },
    { risk: { before: 'medium', after: 'medium', score: 41, previousScore: 38 } },
    { transactions: [tx] },
  ]);
  assert.deepEqual(changesOf[6 - 1].rise, [{ kind: 'personal_list', scope: 'address' }]);
  // Two signals, both in the one task of the wallet; each names the report its check saved.
  const signals = tables.core_signals.map(row => JSON.parse(row.body));
  assert.deepEqual(signals.map(signal => [signal.kind, signal.severity, signal.facts.reasons]), [
    ['wallet.risk_changed', 'low', [{ kind: 'score', reference: 38, score: 44 }]],
    // After the signal at 44 the reference starts again from 44.
    ['wallet.listed', 'high', [{ kind: 'list', code: 'OFAC_SDN_MATCH' }, { kind: 'level', before: 'medium', after: 'high' }, { kind: 'score', reference: 44, score: 92 }]],
  ]);
  assert.deepEqual(signals.map(signal => signal.sourceRef.id), ['report-6', 'report-7']);
  assert.ok(signals.every(signal => signal.groupKey === 'wallet:tron:' + TRON && signal.subjects[0] === signal.groupKey && signal.source === 'monitor'));
  assert.equal(JSON.stringify(tables.core_signals).includes('wallet.new_transfer'), false);
  assert.equal(JSON.stringify(tables.core_signals).includes('TRAP'), false, 'no personal list data in a signal');
  assert.equal(tables.core_tasks.length, 1);
  assert.deepEqual([tables.core_tasks[0].signal_count, tables.core_signals.every(row => row.task_id === tables.core_tasks[0].id)], [2, true]);

  const get = (route, url, owner = OWNER) => route.GET(new Request('https://wallet.example' + url, { headers: owner ? { authorization: owner } : {} })).then(response => response.json());
  // The account tile and the radar list show the open task; the strong signal made it high, so it needs the owner now.
  assert.equal((await get(account, '/api/account')).inboxCount, 1);
  const [wallet] = (await get(monitoring, '/api/monitoring')).wallets;
  assert.deepEqual(wallet.task, { id: tables.core_tasks[0].id, state: 'open', signal_count: 2, updated_at: day(6) });
  // Its history: the radar reports of the address, newest first; neither the batch check nor another owner's report (R2).
  assert.deepEqual(wallet.history.map(point => [point.id, point.score]), [['report-8', 92], ['report-7', 92], ['report-6', 44], ['report-5', 41],
    ['report-4', 41], ['report-3', 38], ['report-0', 40]]);
  // Another owner sees nothing.
  assert.equal((await get(account, '/api/account', 'owner-b')).inboxCount, 0);
  assert.deepEqual((await get(monitoring, '/api/monitoring', 'owner-b')).wallets, []);
});

test('CA-8 (R2): the address card compares saved radar reports two at a time: a fall is a history entry, «почему вырос» names the new list match; only the owner reads it', async () => {
  const MONITOR = '00000000-0000-4000-8000-000000000002', REMOVED = '00000000-0000-4000-8000-000000000003';
  const day = n => new Date(Date.UTC(2026, 11, 1 + n, 3)).toISOString();
  const listed = { ...OFAC, params: { name: 'Fixture entry' }, evidence: [{ kind: 'ofac', address: TRON, uid: 7, publishDate: null }] };
  const party = { address: 'TParty', inUsdt: 10, outUsdt: 5, txCount: 2, firstSeen: 1, lastSeen: 2, flags: ['OFAC_SDN'] };
  const saved = (id, n, score, patch = {}, owner = OWNER) => ({ id, owner_id: owner, chain: 'tron', address: TRON, generated_at: day(n), created_at: day(n),
    report: report(score, { generatedAt: day(n), ...patch }) });
  const tables = {
    wallet_monitors: [
      { id: MONITOR, owner_id: OWNER, chain: 'tron', address: TRON, active: true, label: 'Exchange', current_report_id: 'r-4', last_checked_at: day(15),
        next_check_at: day(16), check_lease_until: null, last_error: null, created_at: day(-40) },
      // Owner B removed the same address from the radar.
      { id: REMOVED, owner_id: 'owner-b', chain: 'tron', address: TRON, active: false, label: null, current_report_id: 'r-other', last_checked_at: day(3),
        next_check_at: 'infinity', check_lease_until: null, last_error: null, created_at: day(0) },
    ],
    wallet_reports: [
      saved('r-0', -40, 0),
      saved('r-1', 10, 45, { flags: [PASS] }),
      saved('r-2', 11, 92, { flags: [listed, PASS] }),
      saved('r-3', 12, 45, { flags: [PASS] }),
      saved('r-4', 13, 45, { flags: [PASS], evidence: [{ txId: 'e'.repeat(64) }], counterparties: [party] }),
      // A full check of the same address outside the radar, and another owner's radar report: neither is this address's radar history.
      saved('r-check', 12, 97, { flags: [listed], coverage: undefined }),
      saved('r-other', 3, 90, { flags: [listed] }, 'owner-b'),
    ],
    core_tasks: [],
  };
  const db = memoryDatabase(tables, { list_monitored_wallets: listMonitored(tables) });
  const { GET } = radarApp(db)('src/app/api/monitoring/route.ts');
  const get = (query, owner = OWNER) => GET(new Request('https://wallet.example/api/monitoring' + query, { headers: owner ? { authorization: owner } : {} }));
  const card = await (await get('?wallet=' + MONITOR)).json();
  assert.deepEqual(card.wallet.history.map(point => point.id), ['r-4', 'r-3', 'r-2', 'r-1', 'r-0']);
  // The checks of the 30 days up to the last one, each against the report before it; r-0 is only the report before r-1.
  assert.deepEqual(card.entries.map(entry => [entry.id, entry.previous]), [['r-4', 'r-3'], ['r-3', 'r-2'], ['r-2', 'r-1'], ['r-1', 'r-0']]);
  // CA-8: a fall and new transfers are history entries without a rise.
  assert.deepEqual(card.entries[0], { id: 'r-4', previous: 'r-3', generated_at: day(13), transactions: 1, rise: [], flags: [] });
  assert.deepEqual(card.entries[1], { id: 'r-3', previous: 'r-2', generated_at: day(12),
    risk: { before: 'high', after: 'medium', score: 45, previousScore: 92 }, rise: [], flags: [] });
  // «Почему вырос»: the newest rise names the list match, the level before and after and its flag, without the flag's evidence.
  assert.deepEqual(card.entries[2].rise, [{ kind: 'list', code: 'OFAC_SDN_MATCH' }, { kind: 'level', before: 'medium', after: 'high' },
    { kind: 'score', reference: 45, score: 92 }]);
  assert.deepEqual(card.entries[2].flags, [{ code: 'OFAC_SDN_MATCH', source: 'ofac_sdn', severity: 'high', params: { name: 'Fixture entry' } }]);
  // The latest report: the factors of its score and its counterparties.
  assert.deepEqual(card.latest, { id: 'r-4', generated_at: day(13), flags: [PASS], counterparties: [party] });
  assert.doesNotMatch(JSON.stringify(card), /r-check|r-other/);
  // Another owner, a removed address, a malformed id: the same «not found»; no session: sign in.
  for (const [query, owner] of [['?wallet=' + MONITOR, 'owner-b'], ['?wallet=' + REMOVED, 'owner-b'], ['?wallet=not-a-wallet', OWNER]]) {
    const response = await get(query, owner);
    assert.equal(response.status, 404, `${query} ${owner}`);
    assert.deepEqual(await response.json(), { error: 'not_found' });
  }
  assert.equal((await get('?wallet=' + MONITOR, null)).status, 401);
  // The list gives every address the same history.
  assert.deepEqual((await (await get('')).json()).wallets.map(wallet => [wallet.id, wallet.history.length]), [[MONITOR, 5]]);
  assert.deepEqual((await (await get('', 'owner-b')).json()).wallets, []);
});
