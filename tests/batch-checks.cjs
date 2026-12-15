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

const { parseBatchCsv } = load(join(src, 'lib/batch/input.ts'));
const { batchCsv, rowsWithResults } = load(join(src, 'lib/batch/model.ts'));
const { csvCells } = load(join(src, 'lib/lists/csv.ts'));
const tron = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
const btc = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';

test('batch CSV prepares TRON and BTC, normalizes duplicates and preserves invalid rows', async () => {
  const { rows } = await parseBatchCsv('\uFEFF"chain";"address"\r\n' + [
    `TRON;"${tron}"`, `BTC;${btc}`, `bitcoin;${btc.toUpperCase()}`, `BTC;${tron}`, 'TRON;wat\0', 'TRON',
  ].join('\r\n'));
  assert.deepEqual(rows.map(row => [row.position, row.chain, row.state, row.duplicate_of, row.error_code]), [
    [1, 'tron', 'pending', undefined, undefined], [2, 'bitcoin', 'pending', undefined, undefined],
    [3, 'bitcoin', 'duplicate', 2, undefined], [4, 'tron', 'invalid', undefined, 'chain'],
    [5, null, 'invalid', undefined, 'address'], [6, null, 'invalid', undefined, 'columns'],
  ]);
  assert.equal(rows[2].address, btc);
  assert.equal(rows[4].address, 'wat�');
});

test('batch CSV enforces file and record limits and checks headers and quoting', async () => {
  const input = count => 'address\n' + `${tron}\n`.repeat(count);
  assert.equal((await parseBatchCsv(input(50))).rows.length, 50);
  assert.deepEqual(await parseBatchCsv(input(51)), { error: 'row_limit' });
  assert.deepEqual(await parseBatchCsv('address\n' + 'А'.repeat(16384)), { error: 'file_limit' });
  for (const [input, error] of [['address', 'csv_empty'], ['chain\nBTC', 'csv_header'],
    ['address,ADDRESS\nx,y', 'csv_header'], ['address\n"bad', 'csv_format']]) {
    assert.deepEqual(await parseBatchCsv(input), { error });
  }
});

test('batch export returns the existing report for each duplicate and escapes invalid input', () => {
  const empty = { duplicate_of: null, report_id: null, checked_at: null, score: null, level: null, verdict: null, error_code: null };
  const reportId = '66e0b710-363a-48f5-a5c1-b4f2939bd891';
  const rows = [
    { ...empty, position: 1, address: btc, chain: 'bitcoin', state: 'partial', report_id: reportId, verdict: 'insufficient' },
    { ...empty, position: 2, address: btc, chain: 'bitcoin', state: 'duplicate', duplicate_of: 1 },
    { ...empty, position: 3, address: '=1+1', chain: null, state: 'invalid', error_code: 'address' },
  ];
  assert.equal(rowsWithResults(rows)[1].result, rows[0]);
  const csv = csvCells(batchCsv(rows, id => `https://wallet.example/en/risk-reports?report=${id}`));
  assert.deepEqual(csv.slice(1).map(row => row[3]), ['partial', 'partial', 'invalid']);
  assert.equal(csv[2][4], '1');
  assert.equal(csv[1][6], '');
  assert.equal(csv[1][10], reportId);
  assert.equal(csv[1][11], csv[2][11]);
  assert.equal(csv[3][1], "'=1+1");
});
