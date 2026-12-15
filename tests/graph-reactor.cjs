/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '..', 'src/lib/risk/graph-reactor.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const mod = { exports: {} };
new Function('require', 'module', 'exports', outputText)(() => { throw new Error('no deps'); }, mod, mod.exports);
const { reactorPositions, REACTOR_LAYOUT } = mod.exports;

const t = (source, target, volume = 1) => ({ source, target, kind: 'transfer', volume });

test('senders go left, receivers right, both directions right', () => {
  const nodes = [{ id: 'r', type: 'address' }, { id: 'in' }, { id: 'out' }, { id: 'both' }];
  const p = reactorPositions(nodes, [t('in', 'r'), t('r', 'out'), t('r', 'both'), t('both', 'r')], 'r');
  assert.deepEqual(p.get('r'), { x: 0, y: 0 });
  assert.equal(p.get('in').x, -REACTOR_LAYOUT.column);
  assert.equal(p.get('out').x, REACTOR_LAYOUT.column);
  assert.equal(p.get('both').x, REACTOR_LAYOUT.column);
});

test('second hop continues in the parent direction and larger volume sits higher', () => {
  const nodes = ['r', 'a', 'b', 'c', 'd'].map(id => ({ id }));
  const p = reactorPositions(nodes, [t('r', 'a', 5), t('r', 'b', 50), t('a', 'c'), t('d', 'a')], 'r');
  assert.ok(p.get('b').y < p.get('a').y);
  assert.equal(p.get('c').x, 2 * REACTOR_LAYOUT.column);
  assert.equal(p.get('d').x, 2 * REACTOR_LAYOUT.column);
});

test('nodes without transfers are placed below, every node gets a position', () => {
  const nodes = [{ id: 'r', type: 'address' }, { id: 'x' }, { id: 'e', type: 'entity' }];
  const p = reactorPositions(nodes, [t('r', 'x'), { source: 'r', target: 'e', kind: 'owner' }]);
  assert.equal(p.size, 3);
  assert.ok(p.get('e').y > p.get('x').y);
});

// Синтетический граф из разбора v2.1: один центр, входящие и исходящие через один.
function star(total) {
  const nodes = [{ id: 'r', type: 'address' }];
  const edges = [];
  for (let i = 1; i < total; i++) {
    nodes.push({ id: 'n' + i });
    edges.push(i % 2 ? t('n' + i, 'r', i) : t('r', 'n' + i, i));
  }
  return reactorPositions(nodes, edges, 'r');
}
const span = p => { const xs = [...p.values()].map(v => v.x), ys = [...p.values()].map(v => v.y); return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
const scale = ({ w, h }) => Math.min(1, 1000 / Math.max(w, 1), 620 / Math.max(h, 1));

test('large graphs keep a screen-like aspect instead of a thin strip', () => {
  const expected = { 20: 0.9, 100: 0.4, 277: 0.25, 1000: 0.12 };
  for (const [total, min] of Object.entries(expected)) {
    const s = scale(span(star(Number(total))));
    assert.ok(s >= min, `${total} nodes: scale ${s.toFixed(3)} < ${min}`);
  }
});

test('sub-columns of one hop never reach the next hop', () => {
  const nodes = [{ id: 'r', type: 'address' }];
  const edges = [];
  for (let i = 0; i < 60; i++) { nodes.push({ id: 'a' + i }); edges.push(t('r', 'a' + i, 60 - i)); }
  nodes.push({ id: 'deep' }); edges.push(t('a0', 'deep'));
  const p = reactorPositions(nodes, edges, 'r');
  const hop1 = Math.max(...Array.from({ length: 60 }, (_, i) => p.get('a' + i).x));
  assert.ok(p.get('deep').x > hop1, `hop 2 at ${p.get('deep').x} overlaps hop 1 up to ${hop1}`);
});
