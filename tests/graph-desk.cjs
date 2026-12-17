/* Investigation desk (wave G1, 05-app.md §г; CA-4 and CA-5 of §з). Node groups and node colours of the case document,
   «По времени», expanding counterparties with a choice, undo, and groups and colours in the SVG and XLSX exports.
   Untrusted text has one cleaner (C-15 of 00-security.md). The public report graph exports stay byte for byte those of nexus. */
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
    const target = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (!target) throw new Error('No source for ' + file);
    if (!loaded.has(target)) {
      const fixture = { exports: {} };
      loaded.set(target, fixture.exports);
      const { outputText } = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
      });
      new Function('require', 'module', 'exports', outputText)(name => Object.hasOwn(stubs, name) ? stubs[name]
        : name.startsWith('@/') ? load(path.join(root, 'src', name.slice(2)))
          : name.startsWith('.') ? load(path.resolve(path.dirname(target), name)) : require(name), fixture, fixture.exports);
    }
    return loaded.get(target);
  }
  return file => load(path.join(root, file));
}

const load = sources({ 'server-only': {} });
const { untrustedText } = load('src/shared/untrusted-text.ts');
const { caseNodeGroups, caseNodeColors, marksOnGraph } = load('src/core/cases/desk-fields.ts');
const { CASE_LIMITS } = load('src/lib/cases/model.ts');
const { NODE_MARKS, NODE_MARK_KEYS } = load('src/lib/ui/palette.ts');
const { timeColumns, timeColumnLabel, UNDATED } = load('src/programs/graph/desk/time-columns.ts');
const { bandedSteps } = load('src/programs/graph/desk/bands.ts');
const marks = load('src/programs/graph/desk/node-marks.ts');
const { EXPAND_LIMIT, pickPeer, expansionBatch } = load('src/programs/graph/desk/expand-choice.ts');
const { nodeMarkSheet } = load('src/core/cases/desk-sheet.ts');
const { caseGraphHistory, emptyGraphHistory } = load('src/lib/cases/graph-history.ts');

const RLO = '\u202E', LRI = '\u2066', PDI = '\u2069', ZWSP_BOM = '\uFEFF';
const HOSTILE = '<script>alert(1)</script>' + RLO + 'gpj.exe' + LRI + 'x' + PDI;
const uuid = index => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const node = index => 'a:T' + String(index).padStart(33, '0');
const group = (index, patch = {}) => ({ id: uuid(index), name: 'Group ' + index, color: 'blue', members: [node(index)], ...patch });

test('untrusted text: control and direction characters go, whitespace collapses, length is cut without splitting a pair', () => {
  assert.equal(untrustedText('  a\u0000b\u0007c\u007F\u009Fd  ', 60), 'abcd');
  assert.equal(untrustedText('a\u0085b', 60), 'a b', 'the next-line control is a line break');
  assert.equal(untrustedText('one\ttwo\nthree\r\nfour\u2028five', 60), 'one two three four five');
  assert.equal(untrustedText(RLO + 'abc' + '\u202A\u202B\u202C\u202D\u200E\u200F\u061C' + LRI + '\u2067\u2068' + PDI + ZWSP_BOM, 60), 'abc');
  assert.equal(untrustedText('e\u0301', 60), 'é', 'NFC');
  assert.equal(untrustedText('\uD800x\uDC00y', 60), 'xy', 'lone surrogates are dropped');
  assert.equal(untrustedText('😀'.repeat(5), 3), '😀😀😀');
  assert.equal(untrustedText('a'.repeat(100), 60).length, 60);
  assert.equal(untrustedText('Обменник «Север» · ZWJ\u200Dok', 60), 'Обменник «Север» · ZWJ\u200Dok', 'ordinary text and joiners stay');
  assert.equal(untrustedText(HOSTILE, 60), '<script>alert(1)</script>gpj.exex', 'markup is text: escaping is the job of each output');
});

test('CA-4: the document schema takes 12 groups and refuses 13', () => {
  assert.equal(CASE_LIMITS.groups, 12);
  const twelve = Array.from({ length: 12 }, (_, i) => group(i + 1));
  assert.equal(caseNodeGroups.safeParse(twelve).success, true);
  assert.equal(caseNodeGroups.safeParse([...twelve, group(13)]).success, false);
});

test('CA-4: a group name up to 60 characters passes through untrustedText; longer or empty after cleaning is refused', () => {
  assert.equal(CASE_LIMITS.groupName, 60);
  const ok = caseNodeGroups.parse([group(1, { name: 'Я'.repeat(60) })]);
  assert.equal(ok[0].name, 'Я'.repeat(60));
  assert.equal(caseNodeGroups.safeParse([group(1, { name: 'Я'.repeat(61) })]).success, false);
  assert.equal(caseNodeGroups.safeParse([group(1, { name: RLO + '\u0000 \t' + PDI })]).success, false);
  assert.equal(caseNodeGroups.safeParse([group(1, { name: 7 })]).success, false);
  const hostile = caseNodeGroups.parse([group(1, { name: HOSTILE })]);
  assert.equal(hostile[0].name, '<script>alert(1)</script>gpj.exex');
  assert.ok(![RLO, LRI, PDI].some(mark => hostile[0].name.includes(mark)));
});

test('CA-4: a colour outside the six named keys is refused for groups and nodes', () => {
  assert.deepEqual([...NODE_MARK_KEYS].sort(), ['amber', 'blue', 'brown', 'olive', 'plum', 'teal']);
  for (const key of NODE_MARK_KEYS) for (const theme of ['console', 'report']) assert.match(NODE_MARKS[theme][key], /^#[0-9A-F]{6}$/);
  for (const color of ['red', '#ff0000', 'blue; background:url(x)', 'BLUE', '', null, 'constructor', '__proto__']) {
    assert.equal(caseNodeGroups.safeParse([group(1, { color })]).success, false, String(color));
    assert.equal(caseNodeColors.safeParse({ [node(1)]: color }).success, false, String(color));
  }
  assert.deepEqual(caseNodeColors.parse({ [node(1)]: 'teal', 'e:fixture-holder': 'amber' }), { [node(1)]: 'teal', 'e:fixture-holder': 'amber' });
});

test('CA-4: members are node ids, at least one; a node sits in one group; group ids are unique; the colour map is bounded', () => {
  for (const members of [[], ['<b>'], ['javascript:alert(1)'], ['a:' + 'x'.repeat(300)], ['annotation:' + uuid(1)]]) {
    assert.equal(caseNodeGroups.safeParse([group(1, { members })]).success, false, JSON.stringify(members).slice(0, 40));
  }
  assert.equal(caseNodeGroups.safeParse([group(1, { members: [node(1), node(2)] }), group(2, { members: [node(2)] })]).success, false);
  assert.equal(caseNodeGroups.safeParse([group(1), group(2, { id: uuid(1) })]).success, false);
  assert.equal(caseNodeGroups.safeParse([group(1, { members: [node(1), node(1)] })]).success, false);
  assert.equal(caseNodeGroups.safeParse([group(1, { collapsed: false })]).success, false);
  assert.equal(caseNodeGroups.safeParse([group(1, { collapsed: true })]).success, true);
  assert.equal(caseNodeGroups.safeParse([group(1, { id: 'not-a-uuid' })]).success, false);
  const members = Array.from({ length: CASE_LIMITS.groupMembers + 1 }, (_, i) => node(i));
  assert.equal(caseNodeGroups.safeParse([group(1, { members })]).success, false);
  const colors = Object.fromEntries(Array.from({ length: CASE_LIMITS.nodeColors + 1 }, (_, i) => [node(i), 'blue']));
  assert.equal(caseNodeColors.safeParse(colors).success, false);
  assert.equal(caseNodeColors.safeParse({ 'not a node': 'blue' }).success, false);
  const parsed = caseNodeGroups.parse([{ ...group(1), extra: '<img src=x>' }]);
  assert.equal('extra' in parsed[0], false, 'unknown keys are dropped');
});

test('CA-4: on save, members and colours keep only nodes of the document; empty groups and maps go', () => {
  const included = new Set([node(1), node(2)]);
  const kept = marksOnGraph([group(1, { members: [node(1), node(9)] }), group(2, { members: [node(8)] })],
    { [node(2)]: 'plum', [node(7)]: 'amber' }, included);
  assert.deepEqual(kept, { groups: [group(1, { members: [node(1)] })], nodeColors: { [node(2)]: 'plum' } });
  assert.deepEqual(marksOnGraph([group(3, { members: [node(3)] })], { [node(3)]: 'blue' }, included), { groups: undefined, nodeColors: undefined });
  assert.deepEqual(marksOnGraph(undefined, undefined, included), { groups: undefined, nodeColors: undefined });
});

const day = (date, hour = 12) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
const transfer = (id, source, target, ...timestamps) => ({ id, source, target, kind: 'transfer', asset: 'USDT',
  transactions: timestamps.map((timestamp, index) => ({ txId: id + index, amount: 1, ...(timestamp !== undefined && { timestamp }) })) });

test('«По времени»: three transfers with known dates give three columns in order; a transfer without a date goes to «без даты»', () => {
  const nodes = ['a:root', 'a:b', 'a:c', 'a:d', 'a:e'].map(id => ({ id, type: id === 'a:root' ? 'address' : 'wallet' }));
  const edges = [
    transfer('e3', 'a:root', 'a:d', day('2026-11-03')),
    transfer('e1', 'a:b', 'a:root', day('2026-11-01')),
    transfer('e2', 'a:root', 'a:c', day('2026-11-02')),
    transfer('e4', 'a:root', 'a:e', undefined),
  ];
  const layout = timeColumns(nodes, edges, 'a:root', { x: 500, y: 300 });
  assert.deepEqual(layout.columns.map(column => column.members), [['a:b', 'a:root'], ['a:c'], ['a:d'], ['a:e']]);
  assert.deepEqual(layout.columns.map(column => column.unit), ['day', 'day', 'day', UNDATED]);
  assert.equal(timeColumnLabel(layout.columns[3], 'ru'), 'без даты');
  assert.equal(timeColumnLabel(layout.columns[3], 'en'), 'no date');
  assert.match(timeColumnLabel(layout.columns[0], 'ru'), /2026/);
  const x = id => layout.positions.get(id).x;
  assert.ok(x('a:b') < x('a:c') && x('a:c') < x('a:d') && x('a:d') < x('a:e'), 'left to right by time');
  assert.equal(x('a:b'), x('a:root'));
  assert.deepEqual(layout.positions.get('a:root'), { x: 500, y: 300 }, 'the root keeps its place');
  assert.equal(layout.headers.length, 4);
  assert.ok(layout.headers.every(header => header.y < Math.min(...[...layout.positions.values()].map(point => point.y))));
  assert.deepEqual(layout.headers.map(header => header.key), layout.columns.map(column => column.key));
});

test('«По времени»: the first transfer of a node decides; long periods fold into months; a node without transfers has no date', () => {
  const nodes = [{ id: 'a:root', type: 'address' }, { id: 'a:x' }, { id: 'e:holder', type: 'entity' }];
  const first = timeColumns(nodes, [transfer('t', 'a:x', 'a:root', day('2026-11-05'), day('2026-11-02'), undefined)], 'a:root');
  assert.deepEqual(first.columns.map(column => [column.unit, column.members]), [['day', ['a:root', 'a:x']], [UNDATED, ['e:holder']]]);
  const many = Array.from({ length: 20 }, (_, i) => ({ id: 'a:p' + i }));
  const spread = timeColumns([{ id: 'a:root', type: 'address' }, ...many],
    many.map((peer, i) => transfer('m' + i, 'a:root', peer.id, Date.UTC(2026, i < 10 ? 9 : 10, 1 + i))), 'a:root');
  assert.deepEqual(spread.columns.map(column => column.unit), ['month', 'month']);
  assert.equal(spread.columns[1].members.length, 10);
  const empty = timeColumns([], [], undefined);
  assert.deepEqual([empty.columns, empty.headers, empty.positions.size], [[], [], 0]);
});

test('«По времени» with groups: each group gets its own band, so its box holds only its members; columns stay by date', () => {
  const nodes = ['a:root', 'a:b', 'a:c', 'a:d', 'a:e', 'a:f'].map(id => ({ id, type: id === 'a:root' ? 'address' : 'wallet' }));
  const edges = [
    transfer('e1', 'a:b', 'a:root', day('2026-11-01')),
    transfer('e2', 'a:root', 'a:c', day('2026-11-02')),
    transfer('e3', 'a:root', 'a:d', day('2026-11-03')),
    transfer('e4', 'a:root', 'a:e', day('2026-11-02')),
    transfer('e5', 'a:f', 'a:root', day('2026-11-03')),
  ];
  const lanes = new Map([['a:b', 1], ['a:d', 1], ['a:e', 2]]);
  const plain = timeColumns(nodes, edges, 'a:root', { x: 500, y: 300 });
  const layout = timeColumns(nodes, edges, 'a:root', { x: 500, y: 300 }, id => lanes.get(id) ?? 0);
  const at = id => layout.positions.get(id);
  assert.deepEqual(layout.columns, plain.columns, 'groups do not change the columns');
  for (const id of ['a:b', 'a:c', 'a:d', 'a:e', 'a:f']) assert.equal(at(id).x, plain.positions.get(id).x, id + ' keeps its column');
  assert.deepEqual(at('a:root'), { x: 500, y: 300 }, 'the root keeps its place');
  // A group box spans its members (with their labels and padding): every other node stays well clear of that band.
  const clear = (members, others) => {
    const top = Math.min(...members.map(id => at(id).y)), bottom = Math.max(...members.map(id => at(id).y));
    for (const id of others) assert.ok(at(id).y <= top - 100 || at(id).y >= bottom + 100, `${id} is outside the band of ${members}`);
  };
  clear(['a:b', 'a:d'], ['a:root', 'a:c', 'a:e', 'a:f']);
  clear(['a:e'], ['a:root', 'a:b', 'a:c', 'a:d', 'a:f']);
  assert.ok(at('a:root').y < at('a:b').y && at('a:b').y < at('a:e').y, 'ungrouped nodes first, then the groups in their order');
  assert.ok(layout.headers.every(header => header.y < Math.min(...[...layout.positions.values()].map(point => point.y))));
  assert.deepEqual(timeColumns(nodes, edges, 'a:root', { x: 500, y: 300 }, () => 0).positions, plain.positions, 'one band is the plain layout');
});

test('«По шагам» with groups: columns stay, each group moves to its own band; no groups leave the layout alone', () => {
  // Senders left, the checked address in the middle, recipients right: the column layout of the case canvas.
  const wide = new Map([['a:s1', { x: -320, y: -126 }], ['a:s2', { x: -320, y: -42 }], ['a:s3', { x: -320, y: 42 }], ['a:s4', { x: -320, y: 126 }],
    ['a:root', { x: 0, y: 0 }], ['a:r1', { x: 320, y: -42 }], ['a:r2', { x: 320, y: 42 }]].map(([id, p]) => [id, { x: p.x + 500, y: p.y + 300 }]));
  const groups = new Map([['a:s2', 1], ['a:s4', 1], ['a:r1', 1], ['a:s3', 2]]);
  const bandOf = id => groups.get(id) ?? 0;
  assert.equal(bandedSteps(wide, () => 0, 'a:root'), undefined, 'no groups: nothing moves');
  // The funds-flow preview: the top sender left, the address, the top recipient right. A box around the sender holds nobody else.
  const preview = new Map([['a:s1', { x: 275, y: 310 }], ['a:root', { x: 500, y: 310 }], ['a:r1', { x: 725, y: 310 }]]);
  assert.equal(bandedSteps(preview, id => id === 'a:s1' ? 1 : 0, 'a:root'), undefined, 'a box with nobody else inside: nothing moves');
  const across = bandedSteps(preview, id => id === 'a:root' ? 0 : 1, 'a:root');
  assert.deepEqual(['a:s1', 'a:root', 'a:r1'].map(id => across.get(id).x), [275, 500, 725], 'sender left, recipient right');
  assert.ok(across.get('a:s1').y >= 310 + 100 && across.get('a:s1').y === across.get('a:r1').y, 'a group across the address moves below it');
  const banded = bandedSteps(wide, bandOf, 'a:root');
  const at = id => banded.get(id);
  for (const id of wide.keys()) assert.equal(at(id).x, wide.get(id).x, id + ' keeps its column');
  assert.deepEqual(at('a:root'), wide.get('a:root'), 'the root keeps its place');
  const clear = (members, axis) => {
    const low = Math.min(...members.map(id => at(id)[axis])), high = Math.max(...members.map(id => at(id)[axis]));
    for (const id of banded.keys()) if (!members.includes(id)) assert.ok(at(id)[axis] <= low - 100 || at(id)[axis] >= high + 100, `${id} is outside the band of ${members}`);
  };
  clear(['a:s2', 'a:s4', 'a:r1'], 'y');
  clear(['a:s3'], 'y');
  assert.ok(at('a:s2').y < at('a:s4').y, 'the order inside a column is kept');
  assert.ok(at('a:s1').y < at('a:s2').y && at('a:s2').y < at('a:s3').y, 'ungrouped first, then the groups in order');
  // A narrow canvas turns the layout: rows instead of columns, and the bands go across.
  const narrow = new Map([...wide].map(([id, p]) => [id, { x: p.y, y: p.x }]));
  const turned = bandedSteps(narrow, bandOf, 'a:root');
  for (const id of narrow.keys()) assert.equal(turned.get(id).y, narrow.get(id).y, id + ' keeps its row');
  assert.deepEqual(turned.get('a:root'), narrow.get('a:root'));
  assert.ok(turned.get('a:s1').x < turned.get('a:s2').x && turned.get('a:s2').x < turned.get('a:s3').x);
});

test('CA-5: expanding counterparties takes at most 10 per press; the 11th is refused; no free report slot stops it', () => {
  assert.equal(EXPAND_LIMIT, 10);
  let picked = [];
  for (let i = 0; i < 10; i++) picked = pickPeer(picked, 'T' + i, true).picked;
  assert.equal(picked.length, 10);
  assert.deepEqual(pickPeer(picked, 'T10', true), { error: 'expand_limit' });
  assert.deepEqual(pickPeer(picked, 'T3', false).picked.length, 9);
  assert.deepEqual(pickPeer(picked, 'T3', true).picked, picked, 'checking twice adds nothing');
  assert.deepEqual(expansionBatch(picked, { addresses: 2, slots: 12 }), { batch: picked });
  assert.deepEqual(expansionBatch([...picked, 'T10'], { addresses: 2, slots: 12 }), { error: 'expand_limit' });
  assert.deepEqual(expansionBatch(picked, { addresses: 2, slots: 0 }), { error: 'no_slots' });
  assert.deepEqual(expansionBatch(picked, { addresses: 2, slots: 3 }), { error: 'no_slots' }, 'each address needs a report slot');
  assert.deepEqual(expansionBatch(picked, { addresses: 35, slots: 12 }), { error: 'case_limit' });
  assert.deepEqual(expansionBatch([], { addresses: 2, slots: 12 }), { error: 'empty' });
  assert.deepEqual(expansionBatch(['T1', 'T1'], { addresses: 2, slots: 12 }), { batch: ['T1'] });
});

test('groups and node colours: edits refuse the 13th group, an empty name, a foreign colour; collapse and colour are kept', () => {
  const start = { groups: [], nodeColors: {} };
  let state = start;
  for (let i = 1; i <= 12; i++) {
    const made = marks.addGroup(state, { id: uuid(i), name: ' Group ' + i + RLO, color: 'olive', members: [node(i)] });
    assert.ok(made.marks, 'group ' + i);
    state = made.marks;
  }
  assert.equal(state.groups[0].name, 'Group 1');
  assert.deepEqual(marks.addGroup(state, { id: uuid(13), name: 'Thirteen', color: 'olive', members: [node(13)] }), { error: 'group_limit' });
  assert.deepEqual(marks.addGroup(start, { id: uuid(1), name: RLO, color: 'olive', members: [node(1)] }), { error: 'group_name' });
  assert.deepEqual(marks.addGroup(start, { id: uuid(1), name: 'ok', color: 'red', members: [node(1)] }), { error: 'color' });
  assert.deepEqual(marks.addGroup(start, { id: uuid(1), name: 'ok', color: 'blue', members: [] }), { error: 'no_nodes' });
  const moved = marks.addGroup(state, { id: uuid(20), name: 'Moved', color: 'plum', members: [node(1), node(2)] });
  assert.equal(moved.marks.groups.length, 11, 'the limit counts the result: two groups emptied by the move go');
  const two = marks.addGroup(marks.addGroup(start, { id: uuid(1), name: 'A', color: 'blue', members: [node(1), node(2)] }).marks,
    { id: uuid(2), name: 'B', color: 'teal', members: [node(2), node(3)] }).marks;
  assert.deepEqual(two.groups.map(item => item.members), [[node(1)], [node(2), node(3)]], 'a node moves to the newest group');
  const collapsed = marks.setGroupCollapsed(two, uuid(2), true);
  assert.equal(collapsed.groups[1].collapsed, true);
  assert.equal('collapsed' in marks.setGroupCollapsed(collapsed, uuid(2), false).groups[1], false);
  assert.equal(marks.setGroupColor(two, uuid(1), 'amber').groups[0].color, 'amber');
  assert.equal(marks.setGroupColor(two, uuid(1), 'pink'), two);
  assert.deepEqual(marks.removeGroup(two, uuid(1)).groups.map(item => item.id), [uuid(2)]);
  const colored = marks.colorNodes(start, [node(1), node(2)], 'brown');
  assert.deepEqual(colored.marks.nodeColors, { [node(1)]: 'brown', [node(2)]: 'brown' });
  assert.deepEqual(marks.colorNodes(colored.marks, [node(1)], undefined).marks.nodeColors, { [node(2)]: 'brown' });
  assert.deepEqual(marks.colorNodes(start, [node(1)], 'magenta'), { error: 'color' });
  const full = { groups: [], nodeColors: Object.fromEntries(Array.from({ length: CASE_LIMITS.nodeColors }, (_, i) => [node(i), 'blue'])) };
  assert.deepEqual(marks.colorNodes(full, [node(1000)], 'blue'), { error: 'color_limit' });
  assert.ok(marks.colorNodes(full, [node(1)], 'teal').marks, 'recolouring a coloured node fits');
});

test('groups: a node joins an existing group or leaves it; a rename is cleaned; the member limit holds', () => {
  const start = { groups: [group(1, { members: [node(1), node(2)] }), group(2, { members: [node(3)] })], nodeColors: {} };
  const joined = marks.joinGroup(start, uuid(2), [node(1)]);
  assert.deepEqual(joined.marks.groups.map(item => item.members), [[node(2)], [node(3), node(1)]], 'a node moves into the chosen group');
  assert.deepEqual(marks.joinGroup(start, uuid(1), [node(3)]).marks.groups.map(item => item.id), [uuid(1)], 'the emptied group goes');
  assert.deepEqual(marks.joinGroup(start, uuid(9), [node(1)]), { error: 'no_group' });
  assert.deepEqual(marks.joinGroup(start, uuid(1), []), { error: 'no_nodes' });
  const many = { groups: [group(1, { members: Array.from({ length: CASE_LIMITS.groupMembers }, (_, i) => node(i + 10)) })], nodeColors: {} };
  assert.deepEqual(marks.joinGroup(many, uuid(1), [node(1)]), { error: 'group_limit' });
  assert.deepEqual(marks.leaveGroup(start, [node(3), node(1)]).groups.map(item => item.members), [[node(2)]]);
  const renamed = marks.renameGroup(start, uuid(1), '  Exchange ' + RLO + 'in\u0000flow  ');
  assert.equal(renamed.marks.groups[0].name, 'Exchange inflow');
  assert.deepEqual(marks.renameGroup(start, uuid(1), LRI + ' ' + PDI), { error: 'group_name' });
  assert.deepEqual(marks.renameGroup(start, uuid(1), 'x'.repeat(61)).marks.groups[0].name, 'x'.repeat(60), 'cut to 60');
  assert.deepEqual(marks.renameGroup(start, uuid(9), 'Name'), { error: 'no_group' });
});

test('groups on the canvas: an open group is a box around its nodes, a closed one is a single node; edges follow', () => {
  const state = { groups: [group(1, { name: HOSTILE, members: ['a:x', 'a:y'], color: 'plum' }), group(2, { name: 'Closed', members: ['a:p', 'a:q', 'a:gone'], collapsed: true, color: 'teal' })],
    nodeColors: { 'a:x': 'amber', 'a:gone': 'blue' } };
  const ids = new Set(['a:x', 'a:y', 'a:p', 'a:q', 'a:r']);
  const points = { 'a:p': { x: 0, y: 0 }, 'a:q': { x: 100, y: 50 } };
  const canvas = marks.markCanvas(state, ids, id => points[id], 'ru');
  assert.deepEqual(canvas.parents.map(item => [item.id, item.mark]), [['group:' + uuid(1), 'plum']]);
  assert.ok(!canvas.parents[0].label.includes(RLO) && canvas.parents[0].label.startsWith('<script>'), 'the label is clean text');
  assert.equal(canvas.parentOf.get('a:x'), 'group:' + uuid(1));
  assert.deepEqual(canvas.collapsed.map(item => [item.id, item.position, item.members]), [['group:' + uuid(2), { x: 50, y: 25 }, ['a:p', 'a:q']]]);
  assert.match(canvas.collapsed[0].label, /Closed/);
  assert.match(canvas.collapsed[0].label, /2/);
  assert.deepEqual([...canvas.hidden].sort(), ['a:p', 'a:q']);
  assert.deepEqual([...canvas.rings], [['a:x', 'amber']]);
  assert.deepEqual(marks.rewire({ source: 'a:r', target: 'a:p' }, canvas), { source: 'a:r', target: 'group:' + uuid(2) });
  assert.equal(marks.rewire({ source: 'a:p', target: 'a:q' }, canvas), undefined, 'an edge inside a closed group is not drawn');
  assert.deepEqual(marks.rewire({ source: 'a:x', target: 'a:y' }, canvas), { source: 'a:x', target: 'a:y' });
  const alone = marks.markCanvas({ groups: [group(3, { members: ['a:missing'] })], nodeColors: {} }, ids, () => undefined, 'en');
  assert.deepEqual([alone.parents, alone.collapsed], [[], []], 'a group without nodes on the canvas draws nothing');
});

test('undo returns a group, a colour, a collapse and the arrangement; redo repeats them (graph-history.ts, 40 steps)', () => {
  const document = { title: 'Desk', notes: '', addresses: [], snapshots: [], positions: {} };
  let state = caseGraphHistory(emptyGraphHistory, { type: 'reset', document });
  const edit = apply => { state = caseGraphHistory(state, { type: 'edit', apply: draft => ({ ...draft, document: apply(draft.document) }) }); };
  const grouped = marks.addGroup({ groups: [], nodeColors: {} }, { id: uuid(1), name: 'Pair', color: 'blue', members: [node(1), node(2)] }).marks;
  edit(doc => ({ ...doc, groups: grouped.groups }));
  edit(doc => ({ ...doc, nodeColors: { [node(1)]: 'amber' } }));
  edit(doc => ({ ...doc, groups: marks.setGroupCollapsed(grouped, uuid(1), true).groups }));
  edit(doc => ({ ...doc, graphView: { center: { x: 0, y: 0 }, zoom: 1, order: 'time' } }));
  edit(doc => ({ ...doc, groups: [] }));
  assert.deepEqual(state.draft.document.groups, []);
  state = caseGraphHistory(state, { type: 'undo' });
  assert.deepEqual(state.draft.document.groups.map(item => [item.name, item.collapsed]), [['Pair', true]], 'undo returns the group');
  state = caseGraphHistory(state, { type: 'undo' });
  assert.equal(state.draft.document.graphView, undefined);
  state = caseGraphHistory(state, { type: 'undo' });
  assert.equal(state.draft.document.groups[0].collapsed, undefined);
  state = caseGraphHistory(state, { type: 'undo' });
  assert.equal(state.draft.document.nodeColors, undefined);
  state = caseGraphHistory(state, { type: 'undo' });
  assert.equal(state.draft.document.groups, undefined);
  for (let i = 0; i < 5; i++) state = caseGraphHistory(state, { type: 'redo' });
  assert.deepEqual(state.draft.document.groups, []);
  assert.deepEqual(state.draft.document.nodeColors, { [node(1)]: 'amber' });
  assert.equal(state.draft.document.graphView.order, 'time');
});

/** A small DOM for the SVG exporter: elements, text nodes and an XML serializer that escapes like the browser's. */
function fakeDom() {
  const escape = (value, attribute) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(attribute ? /"/g : /$^/, '&quot;');
  class Element {
    constructor(tag) { this.tag = tag; this.attributes = new Map(); this.children = []; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    appendChild(child) { this.children.push(child); return child; }
  }
  const serialize = element => `<${element.tag}${[...element.attributes].map(([name, value]) => ` ${name}="${escape(value, true)}"`).join('')}>`
    + (element.textContent !== undefined ? escape(element.textContent) : element.children.map(serialize).join('')) + `</${element.tag}>`;
  return {
    document: {
      createElementNS: (_ns, tag) => new Element(tag),
      createElement: () => ({ getContext: () => ({ font: '', measureText: text => ({ width: text.length * 7 }) }) }),
    },
    XMLSerializer: class { serializeToString(element) { return serialize(element); } },
  };
}

/** Cytoscape elements as the exporter reads them: position, size, computed style and data. */
function fakeElement({ id, position = { x: 0, y: 0 }, size = [32, 32], style = {}, data = {}, classes = [], parent = false, edge }) {
  const numeric = name => Number.parseFloat(style[name] ?? 0) || 0;
  return {
    id: () => id, isParent: () => parent, position: () => position, width: () => size[0], height: () => size[1],
    style: name => style[name] ?? (name === 'opacity' ? '1' : name === 'label' ? '' : name === 'shape' ? 'ellipse' : undefined),
    numericStyle: numeric, data: key => data[key], hasClass: name => classes.includes(name),
    ...(edge && { sourceEndpoint: () => edge[0], targetEndpoint: () => edge[1], controlPoints: () => [], midpoint: () => ({ x: 50, y: 0 }) }),
  };
}

function fakeCore(nodes, edges) {
  const collection = items => ({ forEach: callback => items.forEach(callback), boundingBox: () => ({ x1: -100, y1: -100, w: 300, h: 200 }) });
  const all = { ...collection([...nodes, ...edges]), nodes: () => collection(nodes), edges: () => collection(edges) };
  return { elements: () => all };
}

test('CA-4: a hostile group name stays text in the SVG export; group boxes and node colours are drawn', async () => {
  const dom = fakeDom();
  Object.assign(globalThis, dom);
  try {
    const { renderGraphSvg } = sources({ 'server-only': {} })('src/lib/risk/graph-svg.ts');
    const [stored] = caseNodeGroups.parse([group(1, { name: HOSTILE, members: ['a:x'], color: 'plum' })]);
    const canvas = marks.markCanvas({ groups: [stored], nodeColors: { 'a:x': 'amber' } }, new Set(['a:x']), () => ({ x: 0, y: 0 }), 'ru');
    const { report } = NODE_MARKS;
    const box = fakeElement({ id: canvas.parents[0].id, parent: true, size: [80, 60], data: { label: canvas.parents[0].label },
      style: { label: canvas.parents[0].label, shape: 'round-rectangle', 'background-color': report[canvas.parents[0].mark], 'background-opacity': '0.08',
        'border-color': report[canvas.parents[0].mark], 'border-width': '2', 'text-valign': 'top', 'font-size': '13', color: '#1F2421', 'font-family': 'Inter' } });
    const ring = fakeElement({ id: 'a:x', data: { address: 'x' }, style: { label: 'x', 'background-color': '#C9CEC6', 'border-color': '#6E776F',
      'border-width': '3', 'underlay-color': report[canvas.rings.get('a:x')], 'underlay-opacity': '1', 'underlay-padding': '5', 'text-valign': 'bottom', 'font-size': '13' } });
    const plain = fakeElement({ id: 'a:y', position: { x: 100, y: 0 }, data: { address: 'y' }, style: { label: 'y', 'underlay-opacity': '0', 'text-valign': 'bottom', 'font-size': '13' } });
    const svg = await renderGraphSvg(fakeCore([box, ring, plain], []), 'Brand', 'Desk', []).text();
    assert.ok(!svg.includes('<script'), 'no markup from the name');
    assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt;gpj.exex'));
    assert.ok(![RLO, LRI, PDI].some(mark => svg.includes(mark)), 'no direction marks');
    assert.ok(svg.includes(`stroke="${report.plum}"`), 'the group box');
    assert.ok(svg.includes(`fill="${report.amber}"`), 'the node colour ring');
    assert.equal(svg.split(`fill="${report.amber}"`).length, 2, 'a node without a colour has no ring');
  } finally {
    delete globalThis.document;
    delete globalThis.XMLSerializer;
  }
});

function workbookSheets(buffer) {
  const { unzipSync } = require(require.resolve('fflate', { paths: [require.resolve('write-excel-file/node')] }));
  const zip = unzipSync(new Uint8Array(buffer));
  return Object.fromEntries(Object.entries(zip).map(([name, bytes]) => [name, Buffer.from(bytes).toString()]));
}

test('CA-4: a hostile group name is a text cell in the XLSX export, never a formula; the sheet appears only with marks', async () => {
  const { graphXlsx } = load('src/lib/risk/graph-xlsx.ts');
  const graph = { nodes: [{ id: 'a:x', type: 'wallet', address: 'x', label: 'x', risk: 'none', x: 0, y: 0 }], edges: [] };
  const [stored] = caseNodeGroups.parse([group(1, { name: '=HYPERLINK("http://example.test")' + RLO, members: ['a:x'], color: 'plum' }),
  ]);
  const [scripted] = caseNodeGroups.parse([group(2, { name: HOSTILE, members: ['a:x'] })]);
  for (const name of [stored, scripted]) {
    const sheet = nodeMarkSheet({ groups: [name], nodeColors: { 'a:x': 'amber' } }, graph, 'ru');
    const files = workbookSheets(await graphXlsx(graph, { id: 'case', createdAt: '2026-12-16T00:00:00Z' }, 'ru',
      undefined, [], [], undefined, [], undefined, [sheet]));
    const xml = Object.entries(files).filter(([file]) => file.startsWith('xl/')).map(([, text]) => text).join('\n');
    assert.ok(!/<f[ >]/.test(xml), 'no formula cells');
    assert.ok(!xml.includes('<script'), 'no markup');
    assert.ok(![RLO, LRI, PDI].some(mark => xml.includes(mark)));
    assert.ok(xml.includes(name.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'))
      || xml.includes(name.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')), 'the name is kept as text');
    assert.ok(xml.includes('Группы и цвета узлов'));
  }
  assert.equal(nodeMarkSheet({}, graph, 'en'), undefined);
  const plain = workbookSheets(await graphXlsx(graph, { id: 'case', createdAt: '2026-12-16T00:00:00Z' }, 'en'));
  assert.ok(!Object.values(plain).some(text => text.includes('Node groups and colours')));
});

/** The public report graph as its canvas computes it: column labels (line height 1.2), a plain node and an entity card (Cytoscape's default 1). */
function reportCore() {
  const label = { 'font-size': '12', 'font-family': 'Inter', 'font-weight': '500', color: '#1F2421', 'text-valign': 'bottom', 'text-margin-y': '7', 'text-max-width': '260' };
  const node = (id, x, text, style = {}) => fakeElement({ id, position: { x, y: 0 }, size: [38, 38], data: { address: id.slice(2) },
    style: { label: text, 'background-color': '#C9CEC6', 'background-opacity': '1', 'border-color': '#6E776F', 'border-width': '3', ...label, ...style } });
  const edge = (id, from, to, text) => fakeElement({ id, edge: [{ x: from, y: 0 }, { x: to, y: 0 }], style: { label: text, 'line-color': '#6E776F',
    'line-style': 'solid', width: '2.5', 'target-arrow-shape': 'triangle', 'target-arrow-color': '#6E776F', 'font-size': '12', 'font-family': 'Inter', color: '#1F2421' } });
  return fakeCore([
    node('a:root', 0, 'Fixture label\nПроверяемый адрес\nTRON · 90/100', { 'line-height': '1.2', 'border-color': '#9E3B2F', 'border-width': '6', 'font-weight': '600' }),
    node('a:sender', -320, 'Fixture exchange\nОтправитель', { 'line-height': '1.2' }),
    node('a:recipient', 320, 'TNiq9…QZH81\nПолучатель', { 'line-height': '1' }),
    fakeElement({ id: 'e:entity', position: { x: 0, y: 160 }, size: [120, 44], style: { label: 'Entity name\nOFAC SDN', shape: 'round-rectangle',
      'background-color': '#FFFFFF', 'background-opacity': '1', 'border-color': '#2F4A6B', 'border-width': '2', 'font-size': '12', 'font-family': 'Inter', 'text-valign': 'center', 'line-height': '1', color: '#1F2421' } }),
  ], [edge('t:in', -300, -20, '520 USDT (≥5)'), edge('t:out', 20, 300, '525 USDT (≥5)')]);
}
const reportGraph = {
  nodes: [
    { id: 'a:root', type: 'address', address: 'root', label: 'Fixture label', risk: 'high', x: 0, y: 0 },
    { id: 'a:sender', type: 'wallet', address: 'sender', label: 'Fixture exchange', risk: 'none', x: -320, y: 0 },
    { id: 'a:recipient', type: 'wallet', address: 'recipient', label: 'TNiq9…QZH81', risk: 'high', x: 320, y: 0 },
  ],
  edges: [
    { id: 't:in', kind: 'transfer', source: 'a:sender', target: 'a:root', asset: 'USDT', volume: 520,
      transactions: [{ txId: 'a'.repeat(64), amount: 500, timestamp: 1789000000000 }, { txId: 'b'.repeat(64), amount: 20, timestamp: 1789100000000 }] },
    { id: 't:out', kind: 'transfer', source: 'a:root', target: 'a:recipient', asset: 'USDT', volume: 525,
      transactions: [{ txId: 'c'.repeat(64), amount: 525, timestamp: 1789200000000 }] },
  ],
};

test('the SVG export draws the outer ring of a node: the checked address, sanctions, the money path', async () => {
  Object.assign(globalThis, fakeDom());
  try {
    const { renderGraphSvg } = sources({ 'server-only': {} })('src/lib/risk/graph-svg.ts');
    const ring = (id, x, style) => fakeElement({ id, position: { x, y: 0 }, size: [38, 38], data: { address: id.slice(2) },
      style: { label: id, 'border-width': '2', 'text-valign': 'bottom', 'font-size': '12', ...style } });
    const svg = await renderGraphSvg(fakeCore([
      ring('a:root', 0, { 'outline-width': '2', 'outline-offset': '3', 'outline-color': '#123456', 'outline-style': 'solid' }),
      ring('a:path', 100, { 'outline-width': '2', 'outline-offset': '3', 'outline-color': '#654321', 'outline-style': 'dashed' }),
      ring('a:plain', 200, {}),
    ], []), 'Brand', 'Report', []).text();
    // 38 of the node, 2 of its border, 3 + 3 of the gap and 2 of the ring: radius 24.
    assert.match(svg, /<ellipse cx="0" cy="0" rx="24" ry="24" fill="none" stroke="#123456" stroke-width="2"\/?>/);
    assert.match(svg, /stroke="#654321" stroke-width="2" stroke-dasharray="4 2"/);
    assert.equal(svg.split('fill="none" stroke="#').length, 3, 'a node without an outline has no ring');
  } finally {
    delete globalThis.document;
    delete globalThis.XMLSerializer;
  }
});

/** Nodes and arrows with the geometry spaceTransferLabels reads: a letter is 7 wide, a name takes two lines under its node, an amount one. */
function amountCore(nodes, arrows) {
  const box = (x, y, w, h) => ({ x1: x - w / 2, x2: x + w / 2, y1: y - h / 2, y2: y + h / 2, w, h });
  const items = nodes.map(({ x, y, size = [44, 44], name = '', parent = false }) => ({ isParent: () => parent,
    boundingBox: ({ includeNodes }) => includeNodes === false ? box(x, y + size[1] / 2 + 22, name.length * 7, name ? 36 : 0) : box(x, y, ...size) }));
  const edges = arrows.map(([from, to, label, labelAt], index) => {
    const data = { label, labelAt, w: arrows.length - index }, classes = new Set();
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    return { hidden: () => classes.has('crowded-label'), size: () => data.autoAmountSize,
      place: () => box(middle.x + data.autoAmountX, middle.y + data.autoAmountY, label.length * 7, 18),
      data: key => typeof key === 'string' ? data[key] : Object.assign(data, key),
      hasClass: name => classes.has(name), addClass: name => classes.add(name), toggleClass: (name, on) => on ? classes.add(name) : classes.delete(name),
      selected: () => false, controlPoints: () => undefined, sourceEndpoint: () => from, targetEndpoint: () => to, midpoint: () => middle,
      boundingBox: () => box(middle.x, middle.y, label.length * 7, 18) };
  });
  const taken = items.filter(item => !item.isParent()).flatMap(item => [item.boundingBox({}), item.boundingBox({ includeNodes: false })]);
  return { edges, taken, cy: { zoom: () => 1, batch: run => run(), nodes: () => items, edges: () => ({ toArray: () => [...edges] }) } };
}
const collide = (a, b) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;

test('amounts on the desk: none is covered by a node, a name or another amount, and an open group does not hide them', () => {
  const { spaceTransferLabels } = load('src/lib/cases/graph-label-spacing.ts');
  const names = ['Заморожен Tether', 'Миксер', 'Биржа Б', 'Платёжный сервис', 'Игорный сервис'];
  const peers = names.map((name, i) => ({ x: 340, y: (i - 2) * 110, name }));
  const transit = { x: 640, y: -110, name: 'Транзитный кошелёк' };
  const { cy, edges, taken } = amountCore([{ x: 0, y: 0, size: [60, 60], name: 'Касса-7' }, ...peers, transit,
    { x: 490, y: -90, size: [460, 160], name: 'Вывод через миксер', parent: true }],
  [...peers.map((peer, i) => [{ x: 30, y: i * 4 - 8 }, { x: 318, y: peer.y }, '24 600 USDT (≥2)', 'target']),
    [{ x: 362, y: -110 }, { x: 618, y: -110 }, '12 100 USDT (≥2)', 'mid']]);
  spaceTransferLabels(cy, true);
  assert.deepEqual(edges.map(edge => edge.hidden()), edges.map(() => false), 'every amount has a free place');
  for (const [i, edge] of edges.entries()) {
    assert.ok(!taken.some(box => collide(box, edge.place())), `amount ${i} covers a node or a name`);
    assert.ok(!edges.some((other, j) => j !== i && collide(other.place(), edge.place())), `amount ${i} covers another amount`);
  }
});

test('amounts on a crowded desk: «авто» leaves out those without a free place, «показать» draws all of them', () => {
  const { spaceTransferLabels } = load('src/lib/cases/graph-label-spacing.ts');
  const fan = Array.from({ length: 30 }, (_, i) => [{ x: 30, y: 0 }, { x: 318, y: (i - 15) * 12 }, '24 600 USDT (≥2)', 'target']);
  const auto = amountCore([], fan);
  spaceTransferLabels(auto.cy, true);
  const shown = auto.edges.filter(edge => !edge.hidden());
  assert.ok(shown.length > 0 && shown.length < fan.length);
  assert.ok(!shown.some((edge, i) => shown.some((other, j) => j > i && collide(edge.place(), other.place()))));
  const all = amountCore([], fan);
  spaceTransferLabels(all.cy, false);
  assert.ok(all.edges.every(edge => !edge.hidden() && edge.size() === 13));
});

test('the SVG export reads one label of an arrow, so the desk never writes an amount at its ends', () => {
  const { graphCanvasStyle } = load('src/check/graph-canvas-style.ts');
  const rules = workspace => JSON.stringify(graphCanvasStyle({ theme: 'report', workspace, flow: false, desk: workspace, font: 'Inter' }));
  assert.doesNotMatch(rules(true), /"(source|target)-label"/);
  assert.match(rules(false), /"(source|target)-label"/, 'the map of the report is not exported');
});

test('the public report graph: without desk marks the SVG and XLSX exports are byte for byte the recorded ones', async () => {
  const sha = text => require('node:crypto').createHash('sha256').update(text).digest('hex');
  // Recorded from nexus 078a59b, before the desk; re-recorded for the light theme of «Chain Intelligence» (only colours changed).
  // A new value changes every public report export: record it on purpose only.
  Object.assign(globalThis, fakeDom());
  try {
    const { renderGraphSvg } = sources({ 'server-only': {} })('src/lib/risk/graph-svg.ts');
    const svg = await renderGraphSvg(reportCore(), 'Brand', 'Report', ['TRON · 90/100']).text();
    assert.equal(sha(svg), '9280c9cc63cc366dba333c7f33ba17d1c4fe91cc8fc60aeff500b3abc9eaeaf0');
  } finally {
    delete globalThis.document;
    delete globalThis.XMLSerializer;
  }
  const { graphXlsx } = load('src/lib/risk/graph-xlsx.ts');
  const files = workbookSheets(await graphXlsx(reportGraph, { id: 'report', createdAt: '2026-12-16T00:00:00Z' }, 'ru'));
  assert.equal(sha(Object.keys(files).sort().map(name => name + '\n' + files[name]).join('\n')), '4bde522b191eced7033b1b67491288fa801f16fd89c3b8b0c19f26d571afeaf3');
});
