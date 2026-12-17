/* The market file market-bundle/1 (wave MS1; 03-market.md «Тесты первыми»): tests 3–7 and 9 on the reader, 8 at the level
   of the import check, 1 at the level of the signals the file gives. The invented file data/market/invented.ndjson is the base
   of every case: each case changes one thing in it and expects one refusal. Storing, the routes and the inbox come later. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
/** Loads a TypeScript module of src with its real imports (`@/` and relative paths). */
function sources() {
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
      new Function('require', 'module', 'exports', outputText)(name => name.startsWith('@/') ? load(path.join(root, 'src', name.slice(2)))
        : name.startsWith('.') ? load(path.resolve(path.dirname(target), name)) : require(name), fixture, fixture.exports);
    }
    return loaded.get(target);
  }
  return file => load(path.join(root, file));
}
const load = sources();
const { BUNDLE_LIMITS, SIGNAL_LIMITS, bundleHeader, bundleSituation } = load('src/programs/market/contract.ts');
const { readBundle, selectionRefusal } = load('src/programs/market/import.ts');
const { bundleSignals, situationSignal } = load('src/programs/market/signal.ts');

const inventedBytes = fs.readFileSync(path.join(root, 'data/market/invented.ndjson'));
const EXPECTED = JSON.parse(fs.readFileSync(path.join(root, 'data/market/invented.expected.json'), 'utf8'));
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const invented = inventedBytes.toString('utf8').slice(0, -1).split('\n').map(line => JSON.parse(line));
const MIN = 60_000;
const iso = time => new Date(time).toISOString().replace('.000Z', 'Z');
const compact = time => `${time.slice(0, 4)}${time.slice(5, 7)}${time.slice(8, 10)}T${time.slice(11, 13)}${time.slice(14, 16)}Z`;
const times = (count, value) => Array.from({ length: count }, () => value);

/** The bytes of a file made of these objects, written the way the export script writes them. */
const write = values => Buffer.from(values.map(value => JSON.stringify(value)).join('\n') + '\n', 'utf8');
/** Reads bytes with their true sum, or with the given value of X-Bundle-Sha256. */
const read = (bytes, digest = sha(bytes)) => readBundle(new Uint8Array(bytes), digest);
/** The invented file after `edit(header, rows)`. */
function variant(edit) {
  const [header, ...rows] = structuredClone(invented);
  edit(header, rows);
  return write([header, ...rows]);
}
/** The result is this refusal: code, line and path (undefined where the reader names none), and the status that goes with it. */
function refusal(result, code, line, pathName) {
  assert.equal(result.ok, false, `expected ${code}, the file was accepted`);
  assert.deepEqual({ code: result.code, line: result.line, path: result.path }, { code, line, path: pathName });
  assert.equal(result.status, code === 'too_large' ? 413 : 400);
}

/** A valid row of the invented file moved to another start, with the given place, reason and severity. */
function moved(row, start, rank, reason, severity) {
  const copy = structuredClone(row);
  const delta = start - Date.parse(row.start);
  for (const key of ['start', 'end', 'peak', 'detectedAt']) copy[key] = iso(Date.parse(row[key]) + delta);
  copy.series.from = iso(Date.parse(row.series.from) + delta);
  const [venue, symbol] = row.id.split(':');
  copy.id = `${venue}:${symbol}:${compact(copy.start)}`;
  copy.promote = { rank, reason, severity };
  return copy;
}
/** A file whose lines have these [severity, reason] in order, all of one pair 20 minutes apart, with counters that agree. */
function composition(kinds) {
  const [header, ...rows] = structuredClone(invented);
  const template = rows.find(row => row.coverage.state === 'complete');
  const lines = kinds.map(([severity, reason], index) => moved(template, Date.parse('2026-11-02T01:00:00Z') + index * 20 * MIN, index + 1, reason, severity));
  const total = severity => kinds.filter(([kind]) => kind === severity).length;
  header.counts = { situations: lines.length, notSelected: { low: 0, below_cut: 0, open_not_settled: 0 },
    pairs: [{ symbol: template.id.split(':')[1], high: total('high'), medium: total('medium'), low: total('low') }] };
  return write([header, ...lines]);
}

test('the invented file is accepted: 43 situations, synthetic, selected by version 1 (3 high and 35 medium ranked, 5 random)', () => {
  assert.deepEqual({ bytes: inventedBytes.length, sha256: sha(inventedBytes) }, { bytes: EXPECTED.file.bytes, sha256: EXPECTED.file.sha256 });
  const bundle = read(inventedBytes);
  assert.equal(bundle.ok, true, JSON.stringify(bundle));
  assert.equal(bundle.sha256, EXPECTED.file.sha256);
  const { header, items } = bundle;
  assert.deepEqual([header.dataKind, header.basis, header.venue, header.engine.name, header.engine.state], ['synthetic', 'synthetic', 'syn-demo', 'invented', 'none']);
  assert.deepEqual(items.map(({ situation: { promote } }) => `${promote.reason} ${promote.severity}`),
    [...times(3, 'ranked high'), ...times(35, 'ranked medium'), ...times(5, 'sample low')]);
  const lines = inventedBytes.toString('utf8').split('\n');
  assert.equal(lines.length - 1, EXPECTED.file.lines);
  assert.deepEqual(items.map(item => item.line), Array.from({ length: 43 }, (_, index) => index + 2));
  for (const item of items) {
    assert.equal(item.text, lines[item.line - 1]);
    assert.equal(item.sha256, sha(item.text));
  }
  assert.ok(items.every(({ situation }) => /^syn-demo:SYN[1-3]USDT:/.test(situation.id)));
  assert.deepEqual(header.counts.notSelected, { low: 0, below_cut: 10, open_not_settled: 1 });
  // One full file is about 0.18 MB and its longest line under 5 KB: the size 03-market.md expected (about 0.25 MB).
  console.log(`market: invented file ${inventedBytes.length} bytes, longest line ${Math.max(...lines.map(line => line.length))} bytes`);
  assert.ok(inventedBytes.length < 250_000);
});

test('3: one changed byte with the old sum is refused before anything is read; the sum is required, 64 hex digits', () => {
  const sum = sha(inventedBytes);
  for (const at of [0, 40, 600, inventedBytes.length - 2, inventedBytes.length - 1]) {
    const changed = Buffer.from(inventedBytes);
    changed[at] = changed[at] === 0x31 ? 0x32 : 0x31;
    refusal(read(changed, sum), 'digest_mismatch');
  }
  for (const digest of [undefined, null, '', sum.slice(1), sum + '0', 'g'.repeat(64), `sha256:${sum}`]) {
    refusal(readBundle(new Uint8Array(inventedBytes), digest), 'digest_format');
  }
  assert.equal(read(inventedBytes, ` ${sum.toUpperCase()}\n`).ok, true, 'a pasted sum in capitals or with spaces is the same sum');
});

test('4: `notes`, an unknown header field, an unknown contract and a rule missing from the header are refused', () => {
  refusal(read(variant(header => { header.notes = 'checked by hand'; })), 'unknown_field', 1, 'notes');
  refusal(read(variant(header => { header.symbols = ['SYN1USDT']; })), 'unknown_field', 1, 'symbols');
  refusal(read(variant(header => { header.engine.host = 'engine.example'; })), 'unknown_field', 1, 'engine.host');
  refusal(read(variant(header => { header.rules[0].typology = 'X'; })), 'unknown_field', 1, 'rules.0.typology');
  refusal(read(variant((_, rows) => { rows[4].notes = 'analyst: looks fine'; })), 'unknown_field', 6, 'notes');
  refusal(read(variant((_, rows) => { rows[0].decision = 'closed'; })), 'unknown_field', 2, 'decision');
  refusal(read(variant((_, rows) => { rows[0].promote.reasonText = 'x'; })), 'unknown_field', 2, 'promote.reasonText');
  refusal(read(variant((_, rows) => { Object.defineProperty(rows[0], '__proto__', { value: { polluted: true }, enumerable: true }); })), 'unknown_field', 2, '__proto__');
  for (const contract of ['market-bundle/2', 'market-bundle/1 ', 'MARKET-BUNDLE/1', 1, null]) {
    refusal(read(variant(header => { header.contract = contract; })), 'unknown_contract', 1, 'contract');
  }
  refusal(read(variant(header => { delete header.contract; })), 'unknown_contract', 1, 'contract');
  refusal(read(variant(header => { header.rules = header.rules.filter(rule => rule.code !== 'TRD-03'); })), 'unknown_rule', 2, 'rules.0.code');
  refusal(read(variant((_, rows) => { rows[2].rules[1].code = 'PRC-09'; })), 'unknown_rule', 4, 'rules.1.code');
  refusal(read(variant((_, rows) => { rows[0].marks[0].code = 'PRC-01'; })), 'unknown_rule', 2, 'marks.0.code');
  refusal(read(variant(header => { header.rules.push({ ...header.rules[0] }); })), 'bad_value', 1, 'rules');
});

test('5: over 1 MiB is 413 before parsing; 47 lines, a line over 12 KiB, other bytes, empty lines and loose JSON are 400', () => {
  const big = Buffer.alloc(BUNDLE_LIMITS.bytes + 1, 0x7b);
  for (const digest of [sha(big), null, 'not a sum']) refusal(readBundle(new Uint8Array(big), digest), 'too_large');
  assert.notEqual(read(Buffer.alloc(BUNDLE_LIMITS.bytes, 0x7b)).code, 'too_large');

  const [header, ...rows] = structuredClone(invented);
  const extra = [1, 2, 3].map(n => moved(rows[3], Date.parse('2026-11-04T21:00:00Z') + n * 15 * MIN, 43 + n, 'sample', 'low'));
  const fortySeven = write([header, ...rows, ...extra]);
  assert.equal(fortySeven.toString('utf8').split('\n').length - 1, 47);
  refusal(read(fortySeven), 'too_many_lines');

  const padded = size => Buffer.from(JSON.stringify({ pad: 'x'.repeat(size - 10) }) + '\n');
  assert.equal(padded(BUNDLE_LIMITS.lineBytes + 1).length - 1, 12 * 1024 + 1);
  refusal(read(padded(BUNDLE_LIMITS.lineBytes + 1)), 'line_too_large', 1);
  refusal(read(padded(BUNDLE_LIMITS.lineBytes)), 'unknown_contract', 1, 'contract');

  const text = inventedBytes.toString('utf8');
  const cases = [
    ['CRLF', Buffer.from(text.replace(/\n/g, '\r\n')), 'bad_bytes'],
    ['byte order mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), inventedBytes]), 'bad_bytes'],
    ['tab', Buffer.from(text.replace('"basis":', '"basis":\t')), 'bad_bytes'],
    ['a letter outside ASCII', Buffer.from(text.replace('syn-demo', 'syn-dеmo')), 'bad_bytes'],
    ['NUL', Buffer.from(text.replace('syn-demo', 'syn-demo\u0000')), 'bad_bytes'],
    ['no LF at the end', inventedBytes.subarray(0, -1), 'line_breaks'],
    ['empty file', Buffer.alloc(0), 'line_breaks'],
    ['an empty line', Buffer.from(text.replace('\n', '\n\n')), 'line_breaks', 2],
    ['spaces between fields', Buffer.from(text.replace('"basis":"synthetic"', '"basis": "synthetic"')), 'not_json', 1],
    ['a key twice', Buffer.from(text.replace('"basis":"synthetic"', '"basis":"public","basis":"synthetic"')), 'not_json', 1],
    ['an escaped letter', Buffer.from(text.replace('"venue":"syn-demo"', '"venue":"syn-d\\u0065mo"')), 'not_json', 1],
    ['an array', Buffer.from('[1]\n' + text), 'not_json', 1],
    ['a number', Buffer.from(text + '7\n'), 'not_json', 45],
  ];
  for (const [name, bytes, code, line] of cases) {
    const result = read(bytes);
    assert.deepEqual({ code: result.code, line: result.line }, { code, line }, name);
  }
});

test('6: 46 selected, 11 high, 41 low and medium are refused; 45 in an allowed composition pass', () => {
  const promotes = kinds => kinds.map(([severity, reason], index) => ({ promote: { rank: index + 1, reason, severity } }));
  // The limits alone (the reader sees no more than 45 situations: a 47th line is refused before parsing).
  refusal(selectionRefusal(promotes([...times(10, ['high', 'ranked']), ...times(30, ['medium', 'ranked']), ...times(6, ['low', 'sample'])])), 'selection', 47, 'promote');
  refusal(selectionRefusal(promotes(times(11, ['high', 'ranked']))), 'selection', 12, 'promote');
  refusal(selectionRefusal(promotes([...times(35, ['medium', 'ranked']), ...times(6, ['low', 'sample'])])), 'selection', 42, 'promote');
  refusal(selectionRefusal(promotes([...times(36, ['low', 'ranked']), ...times(5, ['low', 'sample'])])), 'selection', 37, 'promote');
  assert.deepEqual({ ...SIGNAL_LIMITS }, { total: 45, high: 10, lowMedium: 40 });

  // The three compositions of 03-market.md «Отбор, версия 1»: whole files pass.
  for (const kinds of [
    [...times(10, ['high', 'ranked']), ...times(30, ['medium', 'ranked']), ...times(5, ['low', 'sample'])],
    [...times(5, ['high', 'ranked']), ...times(35, ['medium', 'ranked']), ...times(5, ['low', 'sample'])],
    [...times(35, ['medium', 'ranked']), ...times(5, ['low', 'sample'])],
  ]) {
    const result = read(composition(kinds));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.items.length, kinds.length);
  }
  refusal(read(composition(times(11, ['high', 'ranked']))), 'selection', 12, 'promote');
  refusal(read(composition([...times(35, ['medium', 'ranked']), ...times(6, ['low', 'sample'])])), 'selection', 42, 'promote');
  refusal(read(composition([...times(36, ['medium', 'ranked']), ...times(4, ['low', 'sample'])])), 'selection', 37, 'promote');
  refusal(read(composition([...times(40, ['medium', 'ranked']), ...times(6, ['low', 'sample'])])), 'too_many_lines');
  // The order the selection promises: places 1…n, ranked before random, a random line is low.
  refusal(read(composition([['high', 'ranked'], ['low', 'sample'], ['medium', 'ranked']])), 'selection', 4, 'promote.reason');
  refusal(read(composition([['high', 'ranked'], ['medium', 'sample']])), 'selection', 3, 'promote.severity');
  refusal(read(variant((_, rows) => { rows[5].promote.rank = 7; })), 'selection', 7, 'promote.rank');
});

test('7: incomplete data is never high; the state and its marks agree', () => {
  refusal(read(variant((_, rows) => { rows[0].coverage = { state: 'partial', notes: ['late_fill'] }; })), 'partial_high', 2, 'promote.severity');
  assert.equal(read(variant((_, rows) => { rows[3].coverage = { state: 'partial', notes: ['trades_missing', 'backfilled'] }; })).ok, true);
  refusal(read(variant((_, rows) => { rows[0].coverage = { state: 'complete', notes: ['late_fill'] }; })), 'situation', 2, 'coverage');
  refusal(read(variant((_, rows) => { rows[3].coverage = { state: 'partial', notes: [] }; })), 'situation', 5, 'coverage');
  refusal(read(variant((_, rows) => { rows[3].coverage = { state: 'partial', notes: ['late_fill', 'late_fill'] }; })), 'situation', 5, 'coverage');
  refusal(read(variant((_, rows) => { rows[3].coverage = { state: 'partial', notes: ['engine_offline'] }; })), 'bad_value', 5, 'coverage.notes.0');
  refusal(read(variant((_, rows) => { rows[3].coverage.state = 'unknown'; })), 'bad_value', 5, 'coverage.state');
});

test('8: public data is refused at import: with the basis synthetic, a syn- venue, accounts or persons; synthetic needs both', () => {
  const publicWith = edit => variant((header, rows) => { header.dataKind = 'public'; edit(header, rows); });
  refusal(read(publicWith(() => {})), 'data_kind', 1, 'dataKind');
  refusal(read(publicWith(header => { header.venue = 'spot-demo'; })), 'data_kind', 1, 'dataKind');
  refusal(read(publicWith(header => { header.basis = 'binance_api'; header.venue = 'spot-demo'; })), 'bad_value', 1, 'basis');
  refusal(read(publicWith((_, rows) => { rows[0].account = 'A-001'; })), 'data_kind', 1, 'dataKind');
  refusal(read(variant(header => { header.venue = 'demo'; })), 'data_kind', 1, 'dataKind');
  refusal(read(variant(header => { header.basis = 'public'; })), 'bad_value', 1, 'basis');
  refusal(read(variant(header => { header.dataKind = 'real'; })), 'bad_value', 1, 'dataKind');
  // Format 1 has no participants at all: accounts and persons are unknown fields even in synthetic data (format 2, MS4).
  refusal(read(variant((_, rows) => { rows[0].account = 'A-001'; })), 'unknown_field', 2, 'account');
  refusal(read(variant((_, rows) => { rows[1].person = 'P-001'; })), 'unknown_field', 3, 'person');
  refusal(read(variant((_, rows) => { rows[1].subjects = [{ type: 'account', id: 'A-001' }]; })), 'unknown_field', 3, 'subjects');
  const signals = bundleSignals({ id: '00000000-0000-4000-8000-000000000001', sha256: sha(inventedBytes) }, read(inventedBytes));
  assert.deepEqual([...new Set(signals.flatMap(signal => signal.subjects.map(subject => subject.split(':')[0])))], ['instrument', 'situation']);
  assert.deepEqual([...new Set(signals.map(signal => signal.dataKind))], ['synthetic']);
});

test('9: hostile text in venue, pair, id, codes, versions and numbers is refused by its pattern', () => {
  const HOSTILE = ['=HYPERLINK("https://example.invalid","x")', '+SUM(1,1)', '-2+3', '@SUM(1)', '\t=1', '<img src=x onerror=alert(1)>',
    '"><svg onload=alert(1)>', '</script><script>alert(1)</script>', 'syn-demo‮', '‮SYN1USDT', 'SYN​1USDT', 'SYN1USDТ',
    '../../etc/passwd', 'syn-demo/../x', '1/../r1', 'javascript:alert(1)', '${7*7}', '{{7*7}}', "x'; drop table market_batches; --",
    'syn-demo\nx', 'syn-demo ', 'a'.repeat(5000), '', ' ', '__proto__'];
  const NUMBERS = ['NaN', 'Infinity', '1e3', '-1', '+1', '0x10', '1,5', '01', '1.', '.5', '1.0000000000001', '1'.repeat(19)];
  const fields = {
    venue: [HOSTILE, (value, header) => { header.venue = value; }],
    'pair in the id': [HOSTILE, (value, _, rows) => { rows[0].id = rows[0].id.replace(/:[A-Z0-9]+:/, () => `:${value}:`); }],
    'pair in the counters': [HOSTILE, (value, header) => { header.counts.pairs[0].symbol = value; }],
    id: [HOSTILE, (value, _, rows) => { rows[0].id = value; }],
    'rule code in the header': [HOSTILE, (value, header) => { header.rules[0].code = value; }],
    'rule code of a line': [HOSTILE, (value, _, rows) => { rows[0].rules[0].code = value; }],
    'rule code of a mark': [HOSTILE, (value, _, rows) => { rows[0].marks[0].code = value; }],
    'rule version': [HOSTILE, (value, header) => { header.rules[0].version = value; }],
    'engine name': [HOSTILE, (value, header) => { header.engine.name = value; }],
    'engine version': [HOSTILE, (value, header) => { header.engine.version = value; }],
    'coverage mark': [HOSTILE, (value, _, rows) => { rows[3].coverage = { state: 'partial', notes: [value] }; }],
    time: [[...HOSTILE, ...NUMBERS, '2026-11-04T12:37Z', '2026-11-04 12:37:00Z'], (value, _, rows) => { rows[0].peak = value; }],
    excess: [[...HOSTILE, ...NUMBERS], (value, _, rows) => { rows[0].rules[0].excess = value; }],
    'series value': [[...HOSTILE, ...NUMBERS], (value, _, rows) => { rows[0].series.c[0] = value; }],
  };
  let refused = 0;
  for (const [field, [values, edit]] of Object.entries(fields)) {
    for (const value of values) {
      const result = read(variant((header, rows) => edit(value, header, rows)));
      assert.equal(result.ok, false, `${field} accepted ${JSON.stringify(value)}`);
      assert.equal(result.status, 400);
      refused += 1;
    }
  }
  // The patterns alone refuse them, not only the byte check that runs first.
  const [header, row] = structuredClone(invented);
  for (const value of HOSTILE) {
    assert.equal(bundleHeader.safeParse({ ...header, venue: value }).success, false, JSON.stringify(value));
    assert.equal(bundleHeader.safeParse({ ...header, rules: [{ ...header.rules[0], version: value }] }).success, false, JSON.stringify(value));
    assert.equal(bundleSituation.safeParse({ ...row, id: value }).success, false, JSON.stringify(value));
    assert.equal(bundleSituation.safeParse({ ...row, rules: [{ ...row.rules[0], code: value }, ...row.rules.slice(1)] }).success, false, JSON.stringify(value));
  }
  console.log(`market: ${refused} hostile values refused in ${Object.keys(fields).length} fields`);
});

test('the period, the times and the series of a situation agree with each other and with the header; so do the counters', () => {
  const before = row => (Date.parse(row.start) - Date.parse(row.series.from)) / MIN;
  const cases = [
    [header => { header.observedUntil = '2026-11-09T00:01:00Z'; }, 'period', 1, 'observedUntil'],
    [header => { header.observedUntil = header.observedFrom; }, 'period', 1, 'observedUntil'],
    [header => { header.exportedAt = '2026-11-04T23:59:59Z'; }, 'period', 1, 'exportedAt'],
    [header => { header.gaps[0] = { from: '2026-11-01T23:00:00Z', to: '2026-11-02T00:10:00Z' }; }, 'period', 1, 'gaps.0'],
    [header => { header.gaps[0] = { from: '2026-11-03T09:25:00Z', to: '2026-11-03T09:10:00Z' }; }, 'period', 1, 'gaps.0'],
    [header => { header.observedFrom = '2026-02-30T00:00:00Z'; }, 'bad_value', 1, 'observedFrom'],
    // PostgreSQL has no year 0000, which JavaScript reads: a time before 1970 is refused here, so the database never answers
    // 22008 and the owner 503 (security review of MS1, L-1).
    [header => { header.observedFrom = '0000-01-01T00:00:00Z'; header.observedUntil = '0000-01-02T00:00:00Z'; header.gaps = []; }, 'bad_value', 1, 'observedFrom'],
    [header => { header.exportedAt = '1969-12-31T23:59:59Z'; }, 'bad_value', 1, 'exportedAt'],
    [(_, rows) => { rows[0].detectedAt = '1969-12-31T23:59:00Z'; }, 'bad_value', 2, 'detectedAt'],
    [header => { header.exportedAt = '2026-12-16T20:00:00.000Z'; }, 'bad_value', 1, 'exportedAt'],
    [(_, rows) => { rows[0].start = rows[0].start.replace(':00Z', ':30Z'); }, 'bad_value', 2, 'start'],
    [(_, rows) => { rows[0].id = rows[0].id.replace('syn-demo', 'syn-other'); }, 'situation', 2, 'id'],
    [(_, rows) => { rows[0].id = rows[0].id.slice(0, -3) + '59Z'; }, 'situation', 2, 'id'],
    [(_, rows) => { rows[0].minutes += 1; }, 'situation', 2, 'minutes'],
    [(_, rows) => { rows[0].peak = rows[0].end; }, 'situation', 2, 'peak'],
    [(_, rows) => { rows[0].detectedAt = iso(Date.parse(rows[0].start) - MIN); }, 'situation', 2, 'detectedAt'],
    [(_, rows) => { rows[0].rules.push({ ...rows[0].rules[0] }); }, 'situation', 2, 'rules'],
    [(_, rows) => { rows[0].rules[0].minutes = rows[0].minutes + 1; }, 'situation', 2, 'rules.0.minutes'],
    [(_, rows) => { rows[0].series.v.pop(); }, 'situation', 2, 'series'],
    [(_, rows) => { rows[0].series.from = iso(Date.parse(rows[0].start) + MIN); }, 'situation', 2, 'series.from'],
    [(_, rows) => { rows[0].marks.pop(); }, 'situation', 2, 'marks'],
    [(_, rows) => { rows[0].marks[0].i = before(rows[0]) - 1; }, 'situation', 2, 'marks.0'],
    [(_, rows) => { rows[0].marks.push({ ...rows[0].marks[0] }); }, 'situation', 2, `marks.${invented[1].marks.length}`],
    [(_, rows) => { rows[1] = { ...structuredClone(rows[0]), promote: rows[1].promote }; }, 'situation', 3, 'id'],
    [header => { header.observedUntil = '2026-11-04T12:50:00Z'; }, 'period', 2, 'end'],
    [header => { header.counts.situations += 1; }, 'counts', 1, 'counts.situations'],
    [header => { header.counts.pairs[1].symbol = header.counts.pairs[0].symbol; }, 'counts', 1, 'counts.pairs'],
    [header => { header.counts.pairs[1].medium += 1; header.counts.notSelected.below_cut += 1; }, 'counts', 1, 'counts.situations'],
    [header => { header.counts.pairs[0].high -= 1; header.counts.pairs[0].medium += 1; }, 'counts', 3, 'counts.pairs'],
    [header => { header.counts.pairs[2].symbol = 'SYN9USDT'; }, 'counts', 2, 'id'],
  ];
  for (const [edit, code, line, pathName] of cases) refusal(read(variant(edit)), code, line, pathName);
});

test('1 (signals): the invented file gives one signal per line and one task per pair and day; keys hold no threshold', () => {
  const bundle = read(inventedBytes);
  const batch = { id: '7d4c2a1e-0b5f-4c8e-9a3d-2f6b1c0e9d84', sha256: bundle.sha256 };
  const before = JSON.stringify(bundle);
  const signals = bundleSignals(batch, bundle);
  assert.equal(JSON.stringify(bundle), before, 'building signals changes nothing');
  assert.deepEqual(bundleSignals(batch, bundle), signals, 'the same bundle gives the same signals');
  const bySeverity = severity => signals.filter(signal => signal.severity === severity).length;
  assert.deepEqual({ total: signals.length, high: bySeverity('high'), medium: bySeverity('medium'), low: bySeverity('low') }, EXPECTED.signals);

  for (const [index, signal] of signals.entries()) {
    const { situation, line, text } = bundle.items[index];
    const [venue, symbol, minute] = situation.id.split(':');
    assert.deepEqual(Object.keys(signal), ['v', 'source', 'sourceRef', 'kind', 'rule', 'coRules', 'severity', 'dataKind', 'subjects',
      'occurredAt', 'detectedAt', 'coverage', 'dedupeKey', 'groupKey', 'facts']);
    assert.deepEqual([signal.v, signal.source, signal.kind, signal.dataKind], [1, 'market', 'market.situation', 'synthetic']);
    assert.deepEqual(signal.sourceRef, { kind: 'market_batch', id: batch.id, sha256: batch.sha256, item: String(line), itemSha256: sha(text) });
    assert.deepEqual(signal.rule, { code: situation.rules[0].code, version: '1/r1' });
    assert.deepEqual(signal.coRules, situation.rules.slice(1).map(rule => ({ code: rule.code, version: '1/r1' })));
    assert.ok(signal.coRules.length <= 20);
    assert.equal(signal.severity, situation.promote.severity);
    assert.deepEqual(signal.subjects, [`instrument:${venue}:${symbol}`, `situation:${venue}:${symbol}:${minute}`]);
    assert.deepEqual([signal.occurredAt, signal.detectedAt], [situation.start, situation.detectedAt]);
    assert.deepEqual(signal.coverage, situation.coverage);
    assert.equal(signal.dedupeKey, `market:${situation.id}`);
    assert.ok(signal.dedupeKey.length >= 8 && signal.dedupeKey.length <= 200);
    assert.equal(signal.groupKey, `market:${venue}:${symbol}:${situation.start.slice(0, 10)}`);
    assert.deepEqual(Object.keys(signal.facts), ['start', 'end', 'peak', 'minutes', 'rules', 'families', 'engineRisk', 'concurrentPairs', 'basis', 'selection', 'engine']);
    assert.deepEqual(signal.facts.rules, situation.rules);
    assert.deepEqual(signal.facts.families, ['PRC', 'VOL', 'TRD', 'CLS'].filter(family => situation.rules.some(rule => rule.code.startsWith(family + '-'))));
    assert.deepEqual([signal.facts.engineRisk, signal.facts.concurrentPairs, signal.facts.basis], [situation.risk, situation.concurrentPairs, 'synthetic']);
    assert.deepEqual(signal.facts.selection, { version: 1, rank: situation.promote.rank, reason: situation.promote.reason });
    assert.deepEqual(signal.facts.engine, { version: '1', state: 'none' });
    assert.doesNotMatch(JSON.stringify(signal), /"series"|"marks"/, 'the minute series stays in the batch');
    assert.ok(Buffer.byteLength(JSON.stringify(signal.facts)) <= 8 * 1024 && Buffer.byteLength(JSON.stringify(signal)) <= 16 * 1024);
  }
  assert.equal(new Set(signals.map(signal => signal.dedupeKey)).size, 43);

  // The triage tasks the inbox will hold: one per group key (pair and UTC day of the start). In rank order the first signal
  // of a group is its most severe, so the task keeps that severity.
  const tasks = new Map();
  for (const { groupKey, severity } of signals) {
    if (!tasks.has(groupKey)) tasks.set(groupKey, { groupKey, signals: 0, severity });
    tasks.get(groupKey).signals += 1;
  }
  assert.deepEqual([...tasks.values()].sort((a, b) => a.groupKey.localeCompare(b.groupKey)), EXPECTED.tasks);
  assert.equal(EXPECTED.batches, 1);
});

test('the signal of the largest situation the format allows stays inside the envelope: facts 8 KB, envelope 16 KB', () => {
  const [header, row] = structuredClone(invented);
  const codes = Array.from({ length: BUNDLE_LIMITS.situationRules }, (_, index) => `${['PRC', 'VOL', 'TRD', 'CLS'][index % 4]}-${10 + index}`);
  header.rules = codes.map(code => ({ code, version: 'a'.repeat(31) + '9' }));
  header.venue = 'syn-' + 'v'.repeat(28);
  const situation = { ...row, id: `${header.venue}:${'S'.repeat(20)}:${compact(row.start)}`,
    rules: codes.map(code => ({ code, minutes: 120, excess: '999999999999999999.999999999999' })) };
  assert.equal(bundleHeader.safeParse(header).success, true);
  assert.equal(bundleSituation.safeParse(situation).success, true);
  const signal = situationSignal({ id: '7d4c2a1e-0b5f-4c8e-9a3d-2f6b1c0e9d84', sha256: 'f'.repeat(64) }, header,
    { line: 46, text: '', sha256: 'e'.repeat(64), situation });
  const facts = Buffer.byteLength(JSON.stringify(signal.facts)), whole = Buffer.byteLength(JSON.stringify(signal));
  console.log(`market: largest signal ${whole} bytes, facts ${facts} bytes`);
  assert.ok(facts <= 8 * 1024 && whole <= 16 * 1024);
});
