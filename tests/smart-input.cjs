/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const ts = require('typescript');

const src = join(__dirname, '../src');
const modules = new Map();
function load(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const target = { exports: {} };
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  modules.set(file, target);
  new Function('require', 'module', 'exports', outputText)(name => {
    if (name.startsWith('@/')) return load(join(src, name.slice(2) + '.ts'));
    if (name.startsWith('.')) return load(resolve(dirname(file), name + '.ts'));
    return require(name);
  }, target, target.exports);
  return target.exports;
}

const { recognizeSmartInput, smartListCsv, SMART_INPUT_LIMIT } = load(join(src, 'lib/analysis/smart-input.ts'));
const { parseBatchCsv } = load(join(src, 'lib/batch/input.ts'));
const { BATCH_ROW_LIMIT } = load(join(src, 'lib/batch/model.ts'));
const tron = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
const btc = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const legacy = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const hash = 'a1'.repeat(32);

test('an empty field or only spaces and invisible characters is empty', () => {
  for (const text of ['', '  \n\t ', '\u200B\u2060', ' , ; ']) assert.deepEqual(recognizeSmartInput(text), { kind: 'empty' });
});

test('one TRON or Bitcoin address is a wallet check, with prefixes and spaces cleaned', () => {
  assert.deepEqual(recognizeSmartInput(` tron:${tron}\n`), { kind: 'address', address: tron, chain: 'tron' });
  assert.deepEqual(recognizeSmartInput(`bitcoin:${btc}`), { kind: 'address', address: btc, chain: 'bitcoin' });
  assert.deepEqual(recognizeSmartInput(`\u200B${legacy}`), { kind: 'address', address: legacy, chain: 'bitcoin' });
  assert.deepEqual(recognizeSmartInput(btc.toUpperCase()), { kind: 'address', address: btc, chain: 'bitcoin' });
});

test('a 64-hex hash is a transaction, with or without 0x and in any case', () => {
  assert.deepEqual(recognizeSmartInput(hash), { kind: 'hash', hash });
  assert.deepEqual(recognizeSmartInput(` 0X${hash.toUpperCase()} `), { kind: 'hash', hash });
  assert.deepEqual(recognizeSmartInput(hash.slice(1)), { kind: 'unknown', entry: hash.slice(1) });
  assert.deepEqual(recognizeSmartInput(`${hash}0`), { kind: 'unknown', entry: `${hash}0` });
});

test('anything else is unknown; a single entry is kept to explain why', () => {
  const evm = '0x' + 'ab'.repeat(20);
  assert.deepEqual(recognizeSmartInput(evm), { kind: 'unknown', entry: evm });
  assert.deepEqual(recognizeSmartInput('Касса-7'), { kind: 'unknown', entry: 'Касса-7' });
  assert.deepEqual(recognizeSmartInput(`привет мир\n${hash}`), { kind: 'unknown' });
});

test('several addresses by line, space, comma or semicolon are a list; other entries are skipped', () => {
  assert.deepEqual(recognizeSmartInput(`${tron}\r\n${btc}\n\n`), { kind: 'list', addresses: [tron, btc], skipped: 0 });
  assert.deepEqual(recognizeSmartInput(`address,chain\n${tron},TRON;${legacy}\t${hash}`),
    { kind: 'list', addresses: [tron, legacy], skipped: 4 });
  assert.deepEqual(recognizeSmartInput(`${tron} ${tron}`), { kind: 'list', addresses: [tron, tron], skipped: 0 });
});

test('a list holds one batch at most', () => {
  const many = count => Array.from({ length: count }, () => tron).join('\n');
  assert.equal(recognizeSmartInput(many(BATCH_ROW_LIMIT)).kind, 'list');
  assert.deepEqual(recognizeSmartInput(many(BATCH_ROW_LIMIT + 1)), { kind: 'too_many', count: BATCH_ROW_LIMIT + 1 });
  assert.ok(many(BATCH_ROW_LIMIT).length < SMART_INPUT_LIMIT);
  assert.ok(Array.from({ length: BATCH_ROW_LIMIT }, () => 'bc1q' + 'q'.repeat(86)).join('\n').length < SMART_INPUT_LIMIT);
});

test('the list becomes a batch file the batch check accepts as is', async () => {
  const list = recognizeSmartInput(`${tron}\n${btc}\n${tron}`);
  const { rows } = await parseBatchCsv(smartListCsv(list.addresses));
  assert.deepEqual(rows.map(row => [row.position, row.chain, row.state]), [
    [1, 'tron', 'pending'], [2, 'bitcoin', 'pending'], [3, 'tron', 'duplicate'],
  ]);
});
