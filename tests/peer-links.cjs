/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '..', 'src/lib/risk/peer-links-core.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const mod = { exports: {} };
new Function('require', 'module', 'exports', outputText)(() => { throw new Error('no deps'); }, mod, mod.exports);
const { aggregatePeerLinks } = mod.exports;

test('matches pairs across batches, preserves repeated events but counts distinct hashes and directions', () => {
  const event = (from, to, txId, units, timestamp = 1) => ({ from, to, txId, units, timestamp });
  const first = event('A', 'B', '1', '9007199254740993');
  const second = event('B', 'A', '2', '1', 2);
  const histories = [
    { address: 'A', events: [first, first, second, event('A', 'X', '3', '1'), event('A','A','4','1')] },
    { address: 'B', events: [first, first, second, event('B', 'C', '5', '2')] },
  ];
  const found = aggregatePeerLinks(histories, new Set(['A','B','C']), new Set(['B>C']));
  assert.deepEqual(found.map(({from,to,units,txCount}) => [from,to,units,txCount]),
    [['A','B','18014398509481986',1],['B','A','1',1]]);
  assert.equal(found[1].latest.txId, '2');
});

test('links between two known services are hidden by default, all other links stay visible', () => {
  const { peerLinkHiddenByDefault } = mod.exports;
  const services = new Set(['EX1', 'EX2']);
  assert.equal(peerLinkHiddenByDefault({ from: 'EX1', to: 'EX2' }, services), true);
  assert.equal(peerLinkHiddenByDefault({ from: 'EX2', to: 'EX1' }, services), true);
  assert.equal(peerLinkHiddenByDefault({ from: 'EX1', to: 'wallet' }, services), false);
  assert.equal(peerLinkHiddenByDefault({ from: 'wallet', to: 'other' }, services), false);
  assert.equal(peerLinkHiddenByDefault({ from: 'EX1', to: 'EX2' }, new Set()), false);
});
