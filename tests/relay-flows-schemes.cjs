/* Relay decision engine, wave D1a: steps, release checks, the list lookup and demo scheme A1 (02-decisions.md
   «Документ схемы», «Проверки», «Именованные запросы», «Схема А1», «Тесты первыми» 4, 8, 17, 23; ADR-010, 011, 016, 025;
   00-security.md C-18, C-33, C-41, C-42). */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const ENGINE = 'src/programs/relay/flows';
/** Source modules with their real source imports. */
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

const flows = sources();
const { interpret } = flows(`${ENGINE}/interpret.ts`);
const { checkRelease, runDocTests } = flows(`${ENGINE}/validate.ts`);
const { LOOKUPS, lookupArgs, lookupResult } = flows(`${ENGINE}/lookups.ts`);

const lit = value => ({ lit: value });
const ref = name => ({ ref: name });
const ADDRESS = 'TDemoSyntheticAddressForTestsXXXXX';
const INPUT = { report: { id: '00000000-0000-4000-8000-0000000000a1', chain: 'tron', address: ADDRESS }, subject: `wallet:tron:${ADDRESS}` };
const LIST_ID = '00000000-0000-4000-8000-00000000c001';
const ENTRY_ID = '00000000-0000-4000-8000-00000000e001';
const start = { id: 'a1', type: 'start', name: 'Старт' };
const readReport = { id: 'a2', type: 'lookup', name: 'Отчёт',
  config: { calls: [{ as: 'report', lookup: 'report.summary', args: { id: ref('input.report.id') }, onError: 'unknown' }] } };
const end = (id, outcome, fields) => ({ id, type: 'result', name: outcome, config: fields ? { outcome, fields } : { outcome } });
const edge = (from, port, to) => ({ from, port, to });
const manual = { type: 'manual', subject: 'report' };
/** A lookup port that answers from fixed records, by the name the call writes to. */
const answers = records => async request => {
  if (!(request.as in records)) throw new Error('no answer');
  return records[request.as];
};
const stepOf = (plan, id) => plan.trace.find(entry => entry.s === id);

test('engine 4: branch: unknown above a true branch takes the `unknown` exit; first true otherwise, then default', async () => {
  const doc = { v: 1, name: 'Развилка', trigger: manual,
    steps: [start, readReport,
      { id: 'a3', type: 'branch', name: 'Куда', config: { branches: [
        { name: 'high', when: { op: '>=', a: ref('report.score'), b: lit('70') } },
        { name: 'flagged', when: { op: '>=', a: ref('report.highFlags'), b: lit(1) } }] } },
      end('e1', 'high'), end('e2', 'flagged'), end('e3', 'other'), end('e4', 'unclear')],
    edges: [edge('a1', 'next', 'a2'), edge('a2', 'next', 'a3'), edge('a3', 'high', 'e1'), edge('a3', 'flagged', 'e2'),
      edge('a3', 'default', 'e3'), edge('a3', 'unknown', 'e4')] };
  const cases = [
    // The first branch cannot be decided (no score), the second is true: the run must not pretend «high» is «no».
    [{ highFlags: '2', coverage: 'complete' }, 'unclear', 'partial', 'unknown'],
    [{ score: '80', highFlags: '0', coverage: 'complete' }, 'high', 'complete', 'high'],
    [{ score: '10', highFlags: '2', coverage: 'complete' }, 'flagged', 'complete', 'flagged'],
    [{ score: '10', highFlags: '0', coverage: 'complete' }, 'other', 'complete', 'default'],
    // Nothing true, one branch unknown: still `unknown`, not `default`.
    [{ score: '10', coverage: 'complete' }, 'unclear', 'partial', 'unknown'],
  ];
  for (const [report, outcome, quality, port] of cases) {
    const plan = await interpret(doc, INPUT, { lookup: answers({ report }) });
    assert.equal(plan.state, 'succeeded', JSON.stringify(report));
    assert.equal(plan.outcome, outcome, JSON.stringify(report));
    assert.equal(plan.quality, quality, JSON.stringify(report));
    assert.equal(stepOf(plan, 'a3').port, port, JSON.stringify(report));
  }
  const unknown = await interpret(doc, INPUT, { lookup: answers({ report: { highFlags: '2', coverage: 'complete' } }) });
  assert.deepEqual(stepOf(unknown, 'a3').unknown, ['high']);
  assert.deepEqual(unknown.path, ['a1', 'a2', 'a3', 'e4']);
});

test('engine 4: rules: first, all and unique, with unknown rows and two matches under unique', async () => {
  const doc = hit => ({ v: 1, name: 'Правила', trigger: manual,
    steps: [start, readReport,
      { id: 'a3', type: 'rules', name: 'Политика', config: { hit, rows: [
        { id: 'r1', when: { op: '>=', a: ref('report.score'), b: lit('80') }, set: { level: lit('high') }, source: 'own' },
        { id: 'r2', when: { op: '>=', a: ref('report.score'), b: lit('50') }, set: { level: lit('medium') }, source: 'own' },
        { id: 'r3', when: { op: '>=', a: ref('report.highFlags'), b: lit(1) }, set: { level: lit('flags') }, source: 'own' }],
      otherwise: { set: { level: lit('low') }, source: 'own' } } },
      end('a4', 'done', ['level'])],
    edges: [edge('a1', 'next', 'a2'), edge('a2', 'next', 'a3'), edge('a3', 'next', 'a4')] });
  const run = (hit, report) => interpret(doc(hit), INPUT, { lookup: answers({ report: { coverage: 'complete', ...report } }) });
  const cases = [
    ['first', { score: '90', highFlags: '0' }, ['r1'], [], 'high'],
    ['first', { score: '60', highFlags: '2' }, ['r2'], [], 'medium'],
    ['first', { score: '10', highFlags: '0' }, ['otherwise'], [], 'low'],
    ['first', { highFlags: '2' }, [], ['r1'], null],
    ['first', { score: '10' }, [], ['r3'], null],
    ['all', { score: '90', highFlags: '2' }, ['r1', 'r2', 'r3'], [], ['high', 'medium', 'flags']],
    ['all', { score: '60', highFlags: '0' }, ['r2'], [], ['medium']],
    ['all', { score: '10', highFlags: '0' }, ['otherwise'], [], ['low']],
    ['all', { score: '90' }, [], ['r3'], null],
    ['unique', { score: '60', highFlags: '0' }, ['r2'], [], 'medium'],
    ['unique', { score: '10', highFlags: '0' }, ['otherwise'], [], 'low'],
    ['unique', { score: '60' }, [], ['r3'], null],
  ];
  for (const [hit, report, rows, unknown, level] of cases) {
    const name = `${hit} ${JSON.stringify(report)}`;
    const plan = await run(hit, report);
    assert.equal(plan.state, 'succeeded', name);
    assert.deepEqual(stepOf(plan, 'a3').hit ?? [], rows, name);
    assert.deepEqual(stepOf(plan, 'a3').unknown ?? [], unknown, name);
    assert.deepEqual(plan.fields, { level }, name);
    assert.equal(plan.quality, unknown.length ? 'partial' : 'complete', name);
  }
  // Two rows true under `unique` is a fault of the table, not a choice: the run fails and decides nothing.
  const twice = await run('unique', { score: '90', highFlags: '0' });
  assert.equal(twice.state, 'failed');
  assert.equal(twice.outcome, null);
  assert.equal(twice.fault.code, 'not_unique');
  assert.equal(twice.fault.step, 'a3');
});

/** A scheme that passes every release check: the base for one broken file per check. A fresh copy each time. */
const releasable = () => structuredClone({
  v: 1, name: 'Проверка выпуска', trigger: manual,
  params: { highScore: { type: 'number', value: '70', description: 'Порог балла', source: 'own' } },
  steps: [start, readReport,
    { id: 'a3', type: 'rules', name: 'Политика', config: { hit: 'first', rows: [
      { id: 'r1', when: { op: '>=', a: ref('report.score'), b: { param: 'highScore' } }, set: { level: lit('review') }, source: 'own' }],
    otherwise: { set: { level: lit('watch') }, source: 'own' } } },
    { id: 'a4', type: 'branch', name: 'Куда', config: { branches: [{ name: 'review', when: { op: '=', a: ref('level'), b: lit('review') } }] } },
    end('a5', 'needs_person', ['level']), end('a6', 'watch', ['level'])],
  edges: [edge('a1', 'next', 'a2'), edge('a2', 'next', 'a3'), edge('a3', 'next', 'a4'),
    edge('a4', 'review', 'a5'), edge('a4', 'unknown', 'a5'), edge('a4', 'default', 'a6')],
  tests: [
    { name: 'высокий балл', input: INPUT, lookups: { report: { score: '82', coverage: 'complete' } }, expect: { outcome: 'needs_person', fields: { level: 'review' } } },
    { name: 'низкий балл', input: INPUT, lookups: { report: { score: '12', coverage: 'complete' } }, expect: { outcome: 'watch', quality: 'complete' } },
  ],
});
const step = (doc, id) => doc.steps.find(item => item.id === id);
const without = (doc, from, port) => { doc.edges = doc.edges.filter(item => !(item.from === from && item.port === port)); return doc; };
const filler = count => Array.from({ length: count }, (_, i) => end(`z${i}`, 'filler'));

test('engine 8: one file per release check is refused with its own reason; a file cannot claim state, owner or version (C-18)', async () => {
  const good = await checkRelease(JSON.stringify(releasable()));
  assert.deepEqual(good.problems, []);
  assert.equal(good.ok, true);
  assert.deepEqual(good.tests.map(item => item.ok), [true, true]);

  const files = {
    // Вход и концы
    'two start steps': [doc => { doc.steps.push({ id: 'a0', type: 'start', name: 'Второй старт' }); doc.edges.push(edge('a0', 'next', 'a2')); }, 'entry', 'start_count'],
    'a step nothing leads to': [doc => { doc.steps.push(end('a7', 'lost')); }, 'entry', 'unreachable'],
    'a path that never reaches a result': [doc => { doc.steps = doc.steps.slice(0, 3); doc.edges = [edge('a1', 'next', 'a2'), edge('a2', 'next', 'a3'), edge('a3', 'next', 'a2')]; }, 'entry', 'no_end'],
    // Выходы
    'an exit without an edge': [doc => without(doc, 'a4', 'review'), 'exits', 'port_without_edge'],
    'two edges from one exit': [doc => { doc.edges.push(edge('a2', 'next', 'a4')); }, 'exits', 'two_edges_from_port'],
    'a branch without default': [doc => without(doc, 'a4', 'default'), 'exits', 'port_without_edge'],
    'a branch without unknown': [doc => without(doc, 'a4', 'unknown'), 'exits', 'port_without_edge'],
    'rules without otherwise': [doc => { delete step(doc, 'a3').config.otherwise; }, 'exits', 'rules_without_otherwise'],
    'an edge to a missing step': [doc => { doc.edges.push(edge('a4', 'nowhere', 'zz')); }, 'exits', 'edge_to_missing_step'],
    // Циклы
    'a cycle': [doc => { without(doc, 'a4', 'default'); doc.edges.push(edge('a4', 'default', 'a3')); }, 'cycles', 'cycle'],
    // Типы
    'a ref to a name no step declares': [doc => { step(doc, 'a4').config.branches[0].when = { op: 'known', a: ref('past.openCaseId') }; }, 'types', 'undeclared_ref'],
    'a ref to a name declared only later': [doc => { step(doc, 'a3').config.rows[0].when = { op: '=', a: ref('level'), b: lit('x') }; }, 'types', 'undeclared_ref'],
    'a field the lookup does not return': [doc => { step(doc, 'a3').config.rows[0].when = { op: '>=', a: ref('report.secret'), b: lit(1) }; }, 'types', 'unknown_field'],
    'an operation for another type': [doc => { step(doc, 'a3').config.rows[0].when = { op: '>', a: ref('report.verdict'), b: lit(1) }; }, 'types', 'type_mismatch'],
    'a parameter that does not exist': [doc => { step(doc, 'a3').config.rows[0].when.b = { param: 'lowScore' }; }, 'types', 'unknown_param'],
    'a lookup that does not exist': [doc => { step(doc, 'a2').config.calls[0].lookup = 'report.everything'; }, 'types', 'unknown_lookup'],
    // Действия: D1a has no action steps; a file with one is refused by the format itself.
    'an action step closing a task': [doc => { doc.steps.push({ id: 'a8', type: 'action', name: 'Закрыть', config: { do: 'task.close', code: 'suspicion' } }); }, 'format', 'unknown_step_type'],
    // Пределы
    '61 steps': [doc => { doc.steps.push(...filler(55)); }, 'limits', 'too_large'],
    '201 edges': [doc => { doc.edges.push(...Array.from({ length: 195 }, () => edge('a5', 'next', 'a6'))); }, 'limits', 'too_large'],
    '101 rule rows': [doc => { step(doc, 'a3').config.rows = Array.from({ length: 101 }, (_, i) => ({ ...step(doc, 'a3').config.rows[0], id: `r${i}` })); }, 'limits', 'too_large'],
    '13 branches': [doc => { step(doc, 'a4').config.branches = Array.from({ length: 13 }, (_, i) => ({ name: `b${i}`, when: lit(true) })); }, 'limits', 'too_large'],
    '41 tests': [doc => { doc.tests = Array.from({ length: 41 }, (_, i) => ({ ...doc.tests[0], name: `t${i}` })); }, 'limits', 'too_large'],
    'an expression of 201 nodes': [doc => { step(doc, 'a4').config.branches[0].when = { op: 'or', args: Array.from({ length: 20 }, () => ({ op: 'and', args: Array(9).fill(lit(true)) })) }; }, 'limits', 'expr_too_big'],
    'an expression 13 deep': [doc => { let node = lit(true); for (let i = 0; i < 12; i++) node = { op: 'not', a: node }; step(doc, 'a4').config.branches[0].when = node; }, 'limits', 'expr_too_deep'],
    // Источники
    'a rule row without a source': [doc => { delete step(doc, 'a3').config.rows[0].source; }, 'sources', 'source_missing'],
    'a parameter without a source': [doc => { delete doc.params.highScore.source; }, 'sources', 'source_missing'],
    'a link without the point or the date it was read': [doc => { step(doc, 'a3').config.rows[0].source = { url: 'https://www.fatf-gafi.org/en/publications.html' }; }, 'sources', 'source_incomplete'],
    // Тесты
    'no tests at all': [doc => { delete doc.tests; }, 'tests', 'no_tests'],
    'a result no test reaches': [doc => { doc.tests = doc.tests.slice(0, 1); }, 'tests', 'terminal_not_tested'],
    'a test that fails': [doc => { doc.tests[1].expect.outcome = 'needs_person'; }, 'tests', 'test_failed'],
    // C-18: a file is only ever a draft. It cannot say it is live, whose it is, which version, or who approved it.
    'a file that says it is live': [doc => { doc.state = 'live'; }, 'format', 'schema'],
    'a file that names an owner': [doc => { doc.owner = '00000000-0000-4000-8000-000000000001'; }, 'format', 'schema'],
    'a file that names its version and approval': [doc => { doc.version = 9; doc.approval = 'self'; }, 'format', 'schema'],
    'a file with 100 000 steps': [doc => { doc.steps.push(...filler(100_000)); }, 'limits', 'too_large'],
  };
  for (const [name, [change, check, code]] of Object.entries(files)) {
    const doc = releasable();
    change(doc);
    const started = performance.now();
    const result = await checkRelease(JSON.stringify(doc));
    assert.equal(result.ok, false, name);
    assert.ok(result.problems.some(problem => problem.check === check && problem.code === code), `${name}: ${JSON.stringify(result.problems.slice(0, 4))}`);
    assert.ok(performance.now() - started < 1000, name);
  }
  // The exits name the step and the exit, so the page can point at them.
  const noDefault = await checkRelease(JSON.stringify(without(releasable(), 'a4', 'default')));
  assert.ok(noDefault.problems.some(problem => problem.code === 'port_without_edge' && problem.at === 'a4:default'));
});

test('engine 17: list.contains takes only a wallet address and keeps only hit, list and entry (C-41, C-33, T-36)', async () => {
  assert.deepEqual(Object.keys(LOOKUPS).sort(), ['list.contains', 'report.summary', 'subject.history']);
  assert.deepEqual(Object.keys(LOOKUPS['list.contains'].fields).sort(), ['entryId', 'hit', 'listId']);
  // The query refuses anything that is not a wallet address, and any other argument such as a kind.
  assert.deepEqual(lookupArgs('list.contains', { list: 'доверенные', value: ADDRESS }), { ok: true, args: { list: 'доверенные', value: ADDRESS } });
  for (const value of ['user@example.com', '+77010000000', 'Иванов Иван', '', 'x'.repeat(2000), INPUT.subject]) {
    assert.deepEqual(lookupArgs('list.contains', { list: 'доверенные', value }), { ok: false, code: 'not_wallet_address' }, value);
  }
  assert.equal(lookupArgs('list.contains', { list: 'доверенные', value: ADDRESS, kind: 'email' }).ok, false);
  assert.equal(lookupArgs('list.contains', { list: 'доверенные' }).ok, false);
  // The result keeps three fields; a category, a reason or a date next to them makes the answer a refusal.
  assert.deepEqual(lookupResult('list.contains', { hit: true, listId: LIST_ID, entryId: ENTRY_ID }).ok, true);
  for (const extra of [{ category: 'TRAP_CATEGORY' }, { reason: 'TRAP_REASON' }, { valid_until: '2027-01-01' }, { kind: 'email' }]) {
    assert.equal(lookupResult('list.contains', { hit: true, listId: LIST_ID, entryId: ENTRY_ID, ...extra }).ok, false, JSON.stringify(extra));
  }

  // In a scheme file: a literal e-mail or phone, a computed list name, or an extra `kind` argument are refused before release.
  const scheme = args => {
    const doc = releasable();
    step(doc, 'a2').config.calls.push({ as: 'trusted', lookup: 'list.contains', args, onError: 'unknown' });
    for (const item of doc.tests) item.lookups.trusted = { hit: false, listId: LIST_ID };
    return JSON.stringify(doc);
  };
  const refused = {
    'an e-mail': [{ list: lit('доверенные'), value: lit('user@example.com') }, 'not_wallet_address'],
    'a phone': [{ list: lit('доверенные'), value: lit('+77010000000') }, 'not_wallet_address'],
    'the subject key instead of an address': [{ list: lit('доверенные'), value: ref('input.subject') }, 'not_wallet_address'],
    'a kind next to the value': [{ list: lit('доверенные'), value: ref('input.report.address'), kind: lit('email') }, 'bad_lookup_args'],
    'a computed list name': [{ list: ref('input.subject'), value: ref('input.report.address') }, 'bad_lookup_args'],
  };
  for (const [name, [args, code]] of Object.entries(refused)) {
    const result = await checkRelease(scheme(args));
    assert.ok(result.problems.some(problem => problem.check === 'types' && problem.code === code), `${name}: ${JSON.stringify(result.problems)}`);
  }
  const fine = await checkRelease(scheme({ list: lit('доверенные'), value: ref('input.report.address') }));
  assert.deepEqual(fine.problems, []);

  // At run time a value that is not an address never reaches the port, and the run is partial, not «not in the list».
  const doc = { v: 1, name: 'Список', trigger: manual,
    steps: [start, { id: 'a2', type: 'lookup', name: 'Список',
      config: { calls: [{ as: 'trusted', lookup: 'list.contains', args: { list: lit('доверенные'), value: ref('input.subject') }, onError: 'unknown' }] } },
    end('a3', 'done', ['trusted.hit'])],
    edges: [edge('a1', 'next', 'a2'), edge('a2', 'next', 'a3')] };
  let calls = 0;
  const plan = await interpret(doc, INPUT, { lookup: async () => { calls += 1; return { hit: false, listId: LIST_ID }; } });
  assert.equal(calls, 0);
  assert.equal(plan.quality, 'partial');
  assert.deepEqual(stepOf(plan, 'a2').read, [{ as: 'trusted', lookup: 'list.contains', ok: false, code: 'not_wallet_address' }]);
  assert.deepEqual(plan.fields, { 'trusted.hit': null });

  // A port that answers with a trap category is refused; the trap is nowhere in the plan that would be stored.
  const fixed = { ...doc, steps: [start, { ...doc.steps[1], config: { calls: [{ ...doc.steps[1].config.calls[0], args: { list: lit('доверенные'), value: ref('input.report.address') } }] } }, doc.steps[2]] };
  const trap = await interpret(fixed, INPUT, { lookup: async () => ({ hit: true, listId: LIST_ID, entryId: ENTRY_ID, category: 'TRAP_CATEGORY' }) });
  assert.equal(trap.quality, 'partial');
  assert.equal(stepOf(trap, 'a2').read[0].code, 'bad_result');
  assert.doesNotMatch(JSON.stringify(trap), /TRAP_/);
  const hit = await interpret(fixed, INPUT, { lookup: async request => {
    assert.deepEqual(request, { lookup: 'list.contains', as: 'trusted', args: { list: 'доверенные', value: ADDRESS } });
    return { hit: true, listId: LIST_ID, entryId: ENTRY_ID };
  } });
  assert.deepEqual(hit.doc.trusted, { hit: true, listId: LIST_ID, entryId: ENTRY_ID });
  assert.deepEqual(hit.fields, { 'trusted.hit': true });
});

const DEMO = path.join(root, ENGINE, 'demo/a1-report-policy.json');
/** Public bodies whose published typologies the demo rules may name. */
const PUBLIC_HOSTS = ['ofac.treasury.gov', 'www.fatf-gafi.org'];

test('engine 23: demo scheme A1 passes its own release check, names a source and a public basis for every rule (C-42, PT-27)', async () => {
  const text = fs.readFileSync(DEMO, 'utf8');
  const release = await checkRelease(text);
  assert.deepEqual(release.problems, []);
  assert.equal(release.ok, true);
  assert.deepEqual(release.tests.map(item => [item.name.slice(0, 3), item.ok]),
    ['A-1', 'A-2', 'A-3', 'A-4', 'A-5', 'A-6', 'A-7'].map(name => [name, true]));

  const doc = JSON.parse(text);
  assert.deepEqual(doc.trigger, manual);
  // Every rule row, the otherwise row and every parameter: a source (own, or a link with point and date) and a public basis.
  const rules = doc.steps.filter(item => item.type === 'rules');
  const sourced = [...Object.entries(doc.params).map(([name, param]) => [`param ${name}`, param]),
    ...rules.flatMap(item => [...item.config.rows.map(row => [`${item.id}.${row.id}`, row]), [`${item.id}.otherwise`, item.config.otherwise]])];
  assert.ok(sourced.length >= 7);
  for (const [name, item] of sourced) {
    assert.ok(item.source === 'own' || (item.source && item.source.url && item.source.ref && item.source.readOn), name);
    assert.ok(item.basis && item.basis.title.length > 10, `${name}: basis title`);
    const url = new URL(item.basis.url);
    assert.equal(url.protocol, 'https:', name);
    assert.ok(PUBLIC_HOSTS.includes(url.hostname), `${name}: ${url.hostname}`);
  }
  // Only named queries of the registry; the list is named by a literal, so a release can pin its number.
  for (const call of doc.steps.filter(item => item.type === 'lookup').flatMap(item => item.config.calls)) {
    assert.ok(call.lookup in LOOKUPS, call.lookup);
    assert.equal(call.onError, 'unknown');
  }

  // The rows that decide each test, as 02-decisions.md «Схема А1» lists them.
  const expected = {
    'A-1': [['r1'], [], 'needs_person', 'sanctions', 'complete'],
    'A-2': [['r3'], [], 'needs_person', 'review', 'complete'],
    'A-3': [['r4'], [], 'no_action', 'none', 'complete'],
    'A-4': [['r2'], [], 'needs_person', 'unclear', 'complete'],
    'A-5': [[], ['r1'], 'needs_person', null, 'partial'],
    'A-6': [['otherwise'], [], 'watch', 'watch', 'complete'],
    'A-7': [['otherwise'], [], 'watch', 'watch', 'complete'],
  };
  const results = await runDocTests(release.doc);
  for (const result of results) {
    const [hit, unknown, outcome, level, quality] = expected[result.name.slice(0, 3)];
    const rows = result.plan.trace.find(entry => entry.s === 'a3');
    assert.deepEqual(rows.hit ?? [], hit, result.name);
    assert.deepEqual(rows.unknown ?? [], unknown, result.name);
    assert.equal(result.plan.outcome, outcome, result.name);
    assert.equal(result.plan.fields.level, level, result.name);
    assert.equal(result.plan.quality, quality, result.name);
  }
  // Synthetic data only: test ids are of the synthetic range, addresses are the demo address, no real wallet or person.
  for (const item of doc.tests) {
    assert.match(item.input.report.id, /^00000000-0000-4000-8000-0000000000[0-9a-f]{2}$/, item.name);
    assert.equal(item.input.report.address, ADDRESS, item.name);
  }
  assert.deepEqual([...new Set(text.match(/\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g))], [ADDRESS]);
  assert.doesNotMatch(text, /@|\b(?:bc1|0x)[0-9a-z]{20,}/i);
});
