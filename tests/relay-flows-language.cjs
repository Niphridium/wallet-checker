/* Relay decision engine, wave D1a: the condition language and the purity of the engine (02-decisions.md «Язык условий»,
   «Тесты первыми» 1, 2, 3, 5, 6; ADR-010; 00-security.md C-13, C-17, C-24). The engine is TypeScript in
   src/programs/relay/flows (05-app.md §ж; older documents say src/lib/flows). */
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
const { Decimal } = flows(`${ENGINE}/decimal.ts`);
const { evaluate, condition, UNKNOWN, FlowFault } = flows(`${ENGINE}/evaluate.ts`);
const { FLOW_LIMITS, parseFlowDoc } = flows(`${ENGINE}/schema.ts`);
const { interpret } = flows(`${ENGINE}/interpret.ts`);

const dec = text => { const value = Decimal.parse(text); assert.ok(value, text); return value; };
const env = (scope = {}, params = {}) => ({ scope, params, budget: { left: FLOW_LIMITS.evalNodes } });
const lit = value => ({ lit: value });
const ref = name => ({ ref: name });
const T = lit(true), F = lit(false), U = ref('report.missing');
const shown = value => value === UNKNOWN ? 'unknown' : value instanceof Decimal ? value.toString() : value;
const run = (expr, scope, params) => shown(evaluate(expr, env(scope, params)));

/** The fault an expression ends with, and how long it took. */
function outcome(expr, scope = {}) {
  const started = performance.now();
  let code = 'value';
  try { evaluate(expr, env(scope)); } catch (error) { code = error instanceof FlowFault ? error.code : `crash: ${error.message}`; }
  return { code, ms: performance.now() - started };
}

test('engine 1: hostile inputs end in a refusal or `limit` within 100 ms, and nothing reaches the prototype (C-17, C-13, T-13)', () => {
  const deep = depth => { let node = T; for (let i = 0; i < depth; i++) node = { op: 'not', a: node }; return node; };
  const cycle = { op: 'not' }; cycle.a = cycle;
  const big = Array.from({ length: 1000 }, (_, i) => `flag_${i}`);
  const hostile = {
    'a ref through __proto__': [{ op: '=', a: ref('__proto__.polluted'), b: lit(1) }, 'invalid'],
    'a ref through constructor': [{ op: 'known', a: ref('constructor.constructor') }, 'invalid'],
    'a parameter named __proto__': [{ op: 'known', a: { param: '__proto__' } }, 'invalid'],
    'a parameter named constructor': [{ op: 'known', a: { param: 'constructor' } }, 'invalid'],
    'an own __proto__ key from JSON': [JSON.parse('{"op":"known","a":{"lit":1},"__proto__":{"polluted":true}}'), 'invalid'],
    'nesting 200 deep': [deep(200), 'invalid'],
    'a cycle in the tree': [cycle, 'invalid'],
    'a list of a million': [{ op: 'in', a: lit('x'), b: lit(Array(1_000_000).fill('x')) }, 'invalid'],
    'a string of 2 001 characters': [{ op: '=', a: lit('x'.repeat(2001)), b: lit('x') }, 'invalid'],
    'an unknown operation': [{ op: 'exec', a: lit('process.exit()') }, 'invalid'],
    'a call by name': [{ op: 'call', name: 'constructor', args: [] }, 'invalid'],
    'an object literal': [lit({ toString: 'x' }), 'invalid'],
    'a fractional JSON number': [{ op: '>', a: lit(0.1), b: lit(0) }, 'invalid'],
    'an integer beyond 2^53': [{ op: '>', a: lit(2 ** 60), b: lit(0) }, 'invalid'],
    '10 000 arguments': [{ op: 'or', args: Array(10_000).fill(T) }, 'invalid'],
    'an extra key next to the operation': [{ op: 'not', a: T, b: T }, 'invalid'],
    'a 39-digit number': [{ op: '>', a: lit('123456789012345678901.123456789012345678'), b: lit(1) }, 'type'],
    'a product over 38 digits': [{ op: 'mul', a: lit('99999999999999999999'), b: lit('99999999999999999999') }, 'overflow'],
    'work over the segment budget': [{ op: 'and', args: Array(20).fill({ op: 'hasAny', a: lit(big), b: lit(big.map(flag => flag + '_other')) }) }, 'limit'],
  };
  for (const [name, [expr, expected]] of Object.entries(hostile)) {
    const result = outcome(expr);
    assert.equal(result.code, expected, name);
    assert.ok(result.ms < 100, `${name}: ${result.ms} ms`);
  }
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  // A ref never walks the prototype chain of the data either: only own fields of plain records count.
  assert.equal(run({ op: 'known', a: ref('report.toString') }, { report: { score: dec('1') } }), false);
  assert.equal(run({ op: 'known', a: ref('report.hasOwnProperty') }, { report: {} }), false);
});

test('engine 1: hostile scheme files are refused before any step runs, within 100 ms (C-17, C-18, T-14)', () => {
  const valid = { v: 1, name: 'Проба', trigger: { type: 'manual', subject: 'report' },
    steps: [{ id: 'a1', type: 'start', name: 'Старт' }, { id: 'a2', type: 'stop', name: 'Стоп', config: { message: 'done' } }],
    edges: [{ from: 'a1', port: 'next', to: 'a2' }] };
  const text = value => JSON.stringify(value);
  const cases = {
    'a __proto__ key at the top': [text(valid).replace('{"v":1', '{"__proto__":{"polluted":true},"v":1'), 'forbidden_key'],
    'a constructor key deep in a step': [text({ ...valid, steps: [{ ...valid.steps[0], constructor: { prototype: 1 } }, valid.steps[1]] }), 'forbidden_key'],
    'a prototype key in a test answer': [text({ ...valid, tests: [{ name: 't', input: { prototype: 1 }, expect: { outcome: 'done' } }] }), 'forbidden_key'],
    'nesting 100 000 deep': [text(valid).replace('"name":"Проба"', `"name":"Проба","description":${'['.repeat(100_000)}${']'.repeat(100_000)}`), 'too_deep'],
    '100 000 steps': [text({ ...valid, steps: Array.from({ length: 100_000 }, (_, i) => ({ id: `s${i}`, type: 'start', name: 'x' })) }), 'too_large'],
    'a list of a million in a condition': [text({ ...valid, params: { big: { type: 'list', value: Array(1_000_000).fill('x'), description: 'x', source: 'own' } } }), 'too_large'],
    'not JSON at all': ['{"v":1,', 'bad_json'],
    'an unknown operation in a rule': [text({ ...valid, steps: [valid.steps[0], { id: 'a3', type: 'branch', name: 'x', config: { branches: [{ name: 'x', when: { op: 'exec', a: lit('rm') } }] } }, valid.steps[1]] }), 'schema'],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) {
    const started = performance.now();
    const parsed = parseFlowDoc(input);
    const ms = performance.now() - started;
    assert.equal(parsed.ok, false, name);
    assert.ok(parsed.problems.some(problem => problem.code === expected), `${name}: ${JSON.stringify(parsed.problems.slice(0, 3))}`);
    assert.ok(ms < 100, `${name}: ${ms} ms`);
  }
  assert.equal(Object.prototype.polluted, undefined);
});

test('engine 1: a scheme that never ends, or waits too long for data, ends in `limit` (C-13)', async () => {
  const input = { report: { id: '00000000-0000-4000-8000-0000000000a1', chain: 'tron', address: 'TDemoSyntheticAddressForTestsXXXXX' },
    subject: 'wallet:tron:TDemoSyntheticAddressForTestsXXXXX' };
  // A loop that validation would refuse; the interpreter stops it on its own after 200 steps.
  const loop = { v: 1, name: 'Петля', trigger: { type: 'manual', subject: 'report' },
    steps: [{ id: 'a1', type: 'start', name: 'Старт' },
      { id: 'a2', type: 'branch', name: 'Снова', config: { branches: [{ name: 'again', when: T }] } }],
    edges: [{ from: 'a1', port: 'next', to: 'a2' }, { from: 'a2', port: 'again', to: 'a2' }] };
  const started = performance.now();
  const plan = await interpret(loop, input, { lookup: async () => { throw new Error('no lookups here'); } });
  assert.equal(plan.state, 'limit');
  assert.equal(plan.fault.code, 'limit');
  assert.equal(plan.path.length, FLOW_LIMITS.runSteps);
  assert.ok(performance.now() - started < 100);
  // A lookup that takes the whole segment time (a clock that jumps 11 s) ends the run in `limit`, not in a decision.
  const slow = { v: 1, name: 'Медленно', trigger: { type: 'manual', subject: 'report' },
    steps: [{ id: 'a1', type: 'start', name: 'Старт' },
      { id: 'a2', type: 'lookup', name: 'Отчёт', config: { calls: [{ as: 'report', lookup: 'report.summary', args: { id: ref('input.report.id') }, onError: 'unknown' }] } },
      { id: 'a3', type: 'result', name: 'Итог', config: { outcome: 'watch' } }],
    edges: [{ from: 'a1', port: 'next', to: 'a2' }, { from: 'a2', port: 'next', to: 'a3' }] };
  let now = 0;
  const timed = await interpret(slow, input, { lookup: async () => { now += 11_000; return { score: '1', coverage: 'complete' }; } }, { clock: () => now });
  assert.equal(timed.state, 'limit');
  assert.equal(timed.outcome, null);
});

test('engine 2: exact decimals: 0.1 + 0.2 = 0.3, a 38-digit amount compares exactly, no floating point (C-17)', () => {
  assert.equal(run({ op: '=', a: { op: 'add', a: lit('0.1'), b: lit('0.2') }, b: lit('0.3') }), true);
  assert.equal(run({ op: 'add', a: lit('0.1'), b: lit('0.2') }), '0.3');
  const big = '12345678901234567890.123456789012345678'; // 20 + 18 = 38 digits
  const less = '12345678901234567890.123456789012345677';
  assert.equal(run({ op: '>', a: lit(big), b: lit(less) }), true);
  assert.equal(run({ op: '=', a: lit(big), b: { op: 'add', a: lit(less), b: lit('0.000000000000000001') } }), true);
  assert.equal(run({ op: '=', a: ref('amount'), b: lit(big) }, { amount: dec(big) }), true);
  assert.equal(run({ op: 'add', a: lit('99999999999999999999.999999999999999998'), b: lit('0.000000000000000001') }), '99999999999999999999.999999999999999999');
  assert.equal(Decimal.parse('123456789012345678901.123456789012345678'), null); // 39 digits
  assert.equal(Decimal.parse('1.0000000000000000001'), null); // 19 digits after the point
  for (const text of ['1e3', '+1', '.5', '5.', '0x10', ' 1', '1 ', 'NaN', 'Infinity', '1_000', '١']) assert.equal(Decimal.parse(text), null, text);
  // The A-7 boundary of scheme A1: just under 70 is not 70.
  assert.equal(run({ op: '>=', a: ref('score'), b: { param: 'highScore' } }, { score: dec('69.999999999999999999') }, { highScore: dec('70') }), false);
  assert.equal(run({ op: '>=', a: ref('score'), b: { param: 'highScore' } }, { score: dec('70.000000000000000000') }, { highScore: dec('70') }), true);
  // Rounding of products and quotients: 18 digits, half to even. Division by zero is unknown, not zero.
  assert.equal(run({ op: 'div', a: lit(1), b: lit(3) }), '0.333333333333333333');
  assert.equal(run({ op: 'div', a: lit(2), b: lit(3) }), '0.666666666666666667');
  assert.equal(run({ op: 'mul', a: lit('1.5'), b: lit('1.5') }), '2.25');
  assert.equal(run({ op: 'mul', a: lit('0.000000000000000001'), b: lit('0.5') }), '0');
  assert.equal(run({ op: 'mul', a: lit('0.000000000000000003'), b: lit('0.5') }), '0.000000000000000002');
  assert.equal(run({ op: 'sub', a: lit('-0.1'), b: lit('0.2') }), '-0.3');
  assert.equal(run({ op: 'div', a: lit(1), b: lit('0.000') }), 'unknown');
  assert.equal(run({ op: 'sum', a: lit(['0.1', '0.2', '0.3']) }), '0.6');
  assert.equal(run({ op: 'max', a: lit(['1.10', '2.5', '-3']) }), '2.5');
  assert.equal(run({ op: 'min', a: lit(['1.10', '2.5', '-3']) }), '-3');
  assert.equal(run({ op: 'min', a: lit([]) }), 'unknown');
  // A decimal string equals the number it writes; two strings compare as text.
  assert.equal(run({ op: '=', a: ref('score'), b: lit('82.00') }, { score: dec('82') }), true);
  assert.equal(run({ op: '=', a: lit('82.00'), b: lit('82') }), false);
  // The source has no floating point: no parseFloat, Number( on data, toFixed or Math.round of amounts.
  for (const file of ['decimal.ts', 'evaluate.ts']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, ENGINE, file), 'utf8'), /parseFloat|Number\.parseFloat|toFixed|toPrecision|Number\(/, file);
  }
});

test('engine 3: three values: truth tables of and, or, not with unknown; a missing field is unknown on every operation, never «no»', () => {
  const values = { true: T, false: F, unknown: U };
  const and = { true: { true: true, false: false, unknown: 'unknown' }, false: { true: false, false: false, unknown: false }, unknown: { true: 'unknown', false: false, unknown: 'unknown' } };
  const or = { true: { true: true, false: true, unknown: true }, false: { true: true, false: false, unknown: 'unknown' }, unknown: { true: true, false: 'unknown', unknown: 'unknown' } };
  for (const a of Object.keys(values)) {
    for (const b of Object.keys(values)) {
      assert.equal(run({ op: 'and', args: [values[a], values[b]] }, { report: {} }), and[a][b], `${a} and ${b}`);
      assert.equal(run({ op: 'or', args: [values[a], values[b]] }, { report: {} }), or[a][b], `${a} or ${b}`);
    }
  }
  assert.equal(run({ op: 'not', a: T }), false);
  assert.equal(run({ op: 'not', a: F }), true);
  assert.equal(run({ op: 'not', a: U }, { report: {} }), 'unknown');
  assert.equal(run({ op: 'and', args: [T, T, U, F] }, { report: {} }), false);
  assert.equal(run({ op: 'or', args: [F, U, F] }, { report: {} }), 'unknown');

  // A missing field (and a whole missing lookup) on each operation: unknown. `known` answers the question itself.
  const scope = { report: { score: dec('50'), verdict: 'medium', flagCodes: ['MIXER'], generatedAt: '2026-12-01T03:00:00Z' } };
  const missing = [ref('report.missing'), ref('gone.field')];
  for (const m of missing) {
    const cases = {
      '=': { op: '=', a: m, b: lit(1) }, '!=': { op: '!=', a: m, b: lit('x') }, '>': { op: '>', a: m, b: lit(1) },
      '>=': { op: '>=', a: lit(1), b: m }, '<': { op: '<', a: m, b: lit(1) }, '<=': { op: '<=', a: m, b: lit(1) },
      in: { op: 'in', a: m, b: lit(['a']) }, 'in (list missing)': { op: 'in', a: lit('a'), b: m },
      startsWith: { op: 'startsWith', a: m, b: lit('T') }, endsWith: { op: 'endsWith', a: lit('T'), b: m }, contains: { op: 'contains', a: m, b: lit('x') },
      hasAny: { op: 'hasAny', a: m, b: lit(['MIXER']) }, add: { op: 'add', a: m, b: lit(1) }, sub: { op: 'sub', a: lit(1), b: m },
      mul: { op: 'mul', a: m, b: lit(1) }, div: { op: 'div', a: lit(1), b: m }, count: { op: 'count', a: m }, sum: { op: 'sum', a: m },
      min: { op: 'min', a: m }, max: { op: 'max', a: m }, lower: { op: 'lower', a: m },
      daysBetween: { op: 'daysBetween', a: m, b: ref('report.generatedAt') }, coalesce: { op: 'coalesce', args: [m, m] },
      'not of a comparison': { op: 'not', a: { op: '=', a: m, b: lit(1) } },
    };
    for (const [name, expr] of Object.entries(cases)) assert.equal(run(expr, scope), 'unknown', `${name} with ${m.ref}`);
    assert.equal(run({ op: 'known', a: m }, scope), false);
    assert.equal(run({ op: 'coalesce', args: [m, ref('report.verdict')] }, scope), 'medium');
  }
  // With values present the same operations decide.
  assert.equal(run({ op: 'known', a: ref('report.score') }, scope), true);
  assert.equal(run({ op: 'in', a: ref('report.verdict'), b: lit(['high', 'medium']) }, scope), true);
  assert.equal(run({ op: 'hasAny', a: ref('report.flagCodes'), b: lit(['MIXER', 'GAMBLING']) }, scope), true);
  assert.equal(run({ op: 'startsWith', a: lit('TDemo'), b: lit('T') }), true);
  assert.equal(run({ op: 'lower', a: lit('MiXeR') }), 'mixer');
  assert.equal(run({ op: 'count', a: ref('report.flagCodes') }, scope), '1');
  assert.equal(run({ op: 'daysBetween', a: ref('report.generatedAt'), b: lit('2026-12-16') }, scope), '14');
  // A date in free text is not parsed: it is unknown, never a guess.
  assert.equal(run({ op: 'daysBetween', a: lit('2026-12-01'), b: ref('text') }, { text: 'next tuesday' }), 'unknown');
  assert.equal(run({ op: 'daysBetween', a: lit('2026-12-01'), b: ref('text') }, { text: '2026-02-30' }), 'unknown');
  // A condition must be a yes, a no or unknown; a number is a fault, not «yes».
  assert.equal(condition(U, env({ report: {} })), UNKNOWN);
  assert.throws(() => condition(lit(1), env()), error => error instanceof FlowFault && error.code === 'type');
  assert.throws(() => run({ op: '>', a: lit('high'), b: lit('medium') }), error => error instanceof FlowFault && error.code === 'type');
});

/** Every file of the engine folder, recursively. */
function engineFiles() {
  const out = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) out.push(file);
    }
  })(ENGINE);
  return out;
}
const BANNED = [/\beval\s*\(/, /new\s+Function\b/, /\bnode:vm\b/, /["']vm["']/, /\bRegExp\s*\(/, /worker_threads/];
const banned = text => BANNED.filter(pattern => pattern.test(text)).map(String);

test('engine 5: the engine code has no eval(, new Function, node:vm, RegExp( or worker_threads (C-17, T-13)', () => {
  const files = engineFiles();
  assert.ok(files.length >= 6, files.join(', '));
  assert.deepEqual(files.flatMap(file => banned(fs.readFileSync(path.join(root, file), 'utf8')).map(found => `${file}: ${found}`)), []);
  // The scan itself works: each banned form in a probe is found.
  for (const probe of ['eval("1")', 'const f = new Function("return 1")', 'import vm from "node:vm"', 'require("vm")',
    'new RegExp(rule.pattern)', 'RegExp (text)', 'import { Worker } from "worker_threads"']) {
    assert.ok(banned(probe).length > 0, probe);
  }
});

/** Value imports of a file (type-only imports ship no code), with their resolved targets. */
function valueImports(file) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  (function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const typeOnly = !!clause && (clause.isTypeOnly || (!clause.name && !!clause.namedBindings && ts.isNamedImports(clause.namedBindings)
        && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every(element => element.isTypeOnly)));
      if (!typeOnly) found.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) found.push(node.moduleSpecifier.text);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      found.push(node.arguments[0] && ts.isStringLiteral(node.arguments[0]) ? node.arguments[0].text : '<computed>');
    }
    ts.forEachChild(node, visit);
  })(tree);
  return found.map(spec => {
    if (!spec.startsWith('@/') && !spec.startsWith('.')) return { spec, file: null };
    const base = spec.startsWith('@/') ? 'src/' + spec.slice(2) : path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    const target = [base, base + '.ts', base + '.tsx', base + '/index.ts'].find(candidate => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile());
    assert.ok(target, `${file}: cannot resolve ${spec}`);
    return { spec, file: target };
  });
}

test('engine 6: the pure files reach no storage, core or outbound code; interpret has no write parameter (C-24)', async () => {
  const pure = ['evaluate.ts', 'interpret.ts', 'validate.ts'].map(file => `${ENGINE}/${file}`);
  const files = new Set(), packages = new Set(), queue = [...pure];
  while (queue.length) {
    const file = queue.shift();
    if (files.has(file)) continue;
    files.add(file);
    for (const { spec, file: target } of valueImports(file)) {
      if (target) queue.push(target);
      else packages.add(spec);
    }
  }
  // Allowlist, not denylist: the engine folder, the one zod module (no eval probe) and the address shapes of the networks.
  const allowed = file => file.startsWith(`${ENGINE}/`) || ['src/lib/zod.ts', 'src/lib/chains/address.ts', 'src/lib/chains/bitcoin.ts', 'src/lib/chains/tron.ts'].includes(file);
  assert.deepEqual([...files].filter(file => !allowed(file)), []);
  assert.deepEqual([...packages].filter(name => !['zod', 'bs58'].includes(name)), []);
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, /server-only|@supabase|fetch\(|XMLHttpRequest|WebSocket|process\.env/, file);
    // zod only through src/lib/zod.ts, which turns off zod's `new Function` probe.
    if (file !== 'src/lib/zod.ts') assert.doesNotMatch(text, /from ["']zod["']/, file);
  }
  // interpret(doc, input, ports, options): the ports type holds one member, `lookup`. There is no commit or write port.
  const source = fs.readFileSync(path.join(root, ENGINE, 'interpret.ts'), 'utf8');
  const tree = ts.createSourceFile('interpret.ts', source, ts.ScriptTarget.Latest, true);
  let ports;
  ts.forEachChild(tree, node => { if (ts.isTypeAliasDeclaration(node) && node.name.text === 'Ports') ports = node; });
  assert.ok(ports && ts.isTypeLiteralNode(ports.type), 'type Ports = { … } in interpret.ts');
  assert.deepEqual(ports.type.members.map(member => member.name.getText(tree)), ['lookup']);
  assert.doesNotMatch(source, /\bcommit|\binsert|\brpc\(|\.from\(|\bupdate\(/);
  assert.equal(interpret.length, 3);
  // A caller that hands over anything else besides `lookup` is refused before a step runs.
  const doc = { v: 1, name: 'Проба', trigger: { type: 'manual', subject: 'report' },
    steps: [{ id: 'a1', type: 'start', name: 'Старт' }, { id: 'a2', type: 'result', name: 'Итог', config: { outcome: 'watch' } }],
    edges: [{ from: 'a1', port: 'next', to: 'a2' }] };
  let wrote = 0;
  await assert.rejects(interpret(doc, {}, { lookup: async () => ({}), commit: async () => { wrote += 1; } }), /only the lookup port/);
  await assert.rejects(interpret(doc, {}, { lookup: 'report.summary' }), /only the lookup port/);
  assert.equal(wrote, 0);
});
