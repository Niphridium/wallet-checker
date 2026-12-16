/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => {
    if (Object.hasOwn(imports, name)) return imports[name];
    throw new Error(`Unexpected dependency in ${file}: ${name}`);
  }, fixture, fixture.exports);
  return fixture.exports;
}

const usdt = load('src/lib/risk/usdt.ts');
const heuristics = load('src/lib/risk/heuristics.ts', { './usdt': usdt });
const transferFilters = load('src/lib/risk/graph-transfer-filter.ts', { './usdt': usdt });
const graph = load('src/lib/risk/graph.ts', { './usdt': usdt, './heuristics': heuristics, './graph-transfer-filter': transferFilters });
const { emptyTransferFilter, parseTransferFilter, filterGraphTransfers, formatGraphUnits } = transferFilters;
const { graphPngFilters } = load('src/lib/risk/graph-png.ts', {
  '@/lib/i18n': { getDict: lang => ({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' }) },
  './graph-transfer-filter': transferFilters,
});
const { fitMinimap, minimapPoint, minimapGraphPoint, minimapViewport } = load('src/lib/risk/graph-minimap.ts');
const { bitcoinFacts } = load('src/lib/risk/bitcoin-facts.ts', { '../bitcoin/output-pattern': load('src/lib/bitcoin/output-pattern.ts') });
const stamp = '2026-11-29T00:00:00.000Z';

test('graph wait respects server retry times without wrapping oversized or malformed delays', () => {
  const { retryAfterDelay } = load('src/lib/api/client.ts');
  const now = Date.parse(stamp);
  assert.equal(retryAfterDelay(' 60 ', now), 60000);
  assert.equal(retryAfterDelay(new Date(now + 42000).toUTCString(), now), 42000);
  assert.equal(retryAfterDelay('0', now), 1000);
  assert.equal(retryAfterDelay(new Date(now - 10000).toUTCString(), now), 1000);
  for (const header of [null, '', 'later', 'broken GMT', '-1', '2147484']) {
    assert.equal(retryAfterDelay(header, now), undefined);
  }
});

test('minimap preserves aspect ratio and maps a zoomed viewport back to graph coordinates', () => {
  const projection = fitMinimap({ x1: -500, y1: -80, x2: 500, y2: 120 }, 180, 112, 10);
  assert.equal(projection.scale, 0.16);
  assert.deepEqual(minimapPoint(projection, { x: -500, y: 20 }), { x: 10, y: 56 });
  assert.deepEqual(minimapPoint(projection, { x: 500, y: 20 }), { x: 170, y: 56 });
  const bounds = { x1: -125, y1: -30, x2: 125, y2: 70 };
  assert.deepEqual(minimapViewport(projection, bounds), { x: 70, y: 48, width: 40, height: 16 });
  const center = minimapGraphPoint(projection, { x: 90, y: 56 });
  assert.ok(Math.abs(center.x) < 1e-9 && Math.abs(center.y - 20) < 1e-9);
  const point = fitMinimap({ x1: -22, y1: 13, x2: -22, y2: 13 }, 180, 112, 10);
  assert.ok(Number.isFinite(point.scale));
  assert.deepEqual(minimapPoint(point, { x: -22, y: 13 }), { x: 90, y: 56 });
});

function tronReport(address, rows, sanctioned = '') {
  const evidence = rows.map(([txId, from, to, amount]) => ({
    txId, from: [from], to: [to], amount, timestamp: Date.parse(stamp), asset: 'USDT', attribution: 'direct',
  }));
  return {
    id: 'fixture', chain: 'tron', address, flags: [], level: 'low', facts: {}, evidence, generatedAt: stamp,
    counterparties: heuristics.aggregateCounterparties(address, rows.map(
      ([txId, from, to, amount]) => ({ txId, from, to, amount, timestamp: Date.parse(stamp) }),
    )).map(party => ({ ...party, flags: party.address === sanctioned ? ['OFAC_SDN'] : [] })),
  };
}

const tron = tronReport('root', [
  ['aa', 'alpha', 'root', 12], ['ab', 'root', 'alpha', 9],
  ['ab', 'root', 'alpha', 3], ['ac', 'root', 'beta', 4],
  ['ad', 'root', 'root', 20],
], 'alpha');

function btcTx(txid, ins, outs) {
  return {
    txid,
    vin: ins.map(([address, value]) => ({ prevout: { scriptpubkey_address: address, value } })),
    vout: outs.map(([address, value]) => ({ scriptpubkey_address: address, value })),
    status: { confirmed: true, block_time: 1700000000 },
  };
}
function btcReport(address, rows) {
  const facts = bitcoinFacts(address, rows);
  return { id: 'fixture', chain: 'bitcoin', address, flags: [], level: 'low', facts: {}, evidence: facts.evidence, counterparties: facts.counterparties, generatedAt: stamp };
}

test('PNG captions describe only active filters and the last included UTC date', () => {
  const { filter } = parseTransferFilter({ asset: 'USDT', from: '1970-01-01', through: '1970-01-02', minimum: '2,01' });
  assert.equal(graphPngFilters('ru', 'out', true, filter),
    'Исходящие переводы · Санкции или заморозка · USDT · 1970-01-01 – 1970-01-02 UTC · За транзакцию ≥ 2,01 USDT');
  const btc = parseTransferFilter({ asset: 'BTC', from: '', through: '2026-11-29', minimum: '0.00000001' });
  assert.equal(graphPngFilters('en', 'in', false, btc.filter),
    'Incoming transfers · BTC · Through 2026-11-29 UTC · Per transaction ≥ 0.00000001 BTC');
  assert.equal(graphPngFilters('en', 'all', false), '');
});

test('TRON graph draws two directions, groups transfer events by transaction, and filters risk', () => {
  const map = graph.buildGraph(tron);
  assert.deepEqual(map.edges.map(edge => [edge.source, edge.target, edge.volume]), [
    ['a:alpha', 'a:root', 12], ['a:root', 'a:alpha', 12], ['a:root', 'a:beta', 4],
  ]);
  assert.deepEqual(map.edges[1].transactions, [{txId: 'ab', timestamp: Date.parse(stamp), amount: 12}]);
  assert.equal(map.edges[1].asset, 'USDT');
  assert.deepEqual(graph.filterGraph(map, 'in', true).edges.map(edge => edge.id), [map.edges[0].id]);
  const outbound = graph.filterGraph(map, 'out', false);
  assert.equal(outbound.edges.length, 2);
  assert.ok(outbound.edges.every(edge => edge.source === 'a:root'));
  assert.equal(graph.canExpandAddress(map, 'root'), false);
  assert.equal(graph.canExpandAddress(map, 'alpha'), true);
});

test('node summary follows visible transfer direction, deduplicates hashes, and preserves legacy links', () => {
  const transfers = graph.buildGraph(tron);
  const root = 'a:root';
  const full = graph.graphNodeTransfers(root, transfers.edges);
  assert.deepEqual([full.peers, full.links.length, full.hashes], [2, 3, 3]);
  assert.deepEqual(full.links.map(({ peer, direction }) => [peer, direction]), [
    ['a:alpha', 'in'], ['a:alpha', 'out'], ['a:beta', 'out'],
  ]);
  const incoming = graph.graphNodeTransfers(root, graph.filterGraph(transfers, 'in', false).edges);
  assert.deepEqual([incoming.peers, incoming.links.length, incoming.hashes], [1, 1, 1]);
  assert.equal(graph.graphNodeTransfers('a:alpha', transfers.edges).links[0].direction, 'out');

  const btcEdge = { kind: 'transfer', asset: 'BTC', source: root, target: 'a:btc-peer', transactions: [{ txId: 'AB' }] };
  const mixed = graph.graphNodeTransfers(root, [
    ...transfers.edges,
    { ...btcEdge, id: 'btc-first' },
    { ...btcEdge, id: 'btc-reversed', source: 'a:btc-peer', target: root, transactions: [{ txId: 'ab' }] },
    { ...btcEdge, id: 'legacy', target: 'a:legacy', transactions: undefined },
    { ...btcEdge, id: 'self', target: root, transactions: [{ txId: 'self-hash' }] },
    { id: 'owner', kind: 'owner', source: root, target: 'entity' },
  ]);
  assert.deepEqual([mixed.peers, mixed.links.length, mixed.hashes], [4, 7, 5]);
  assert.deepEqual(mixed.links.slice(-4).map(({ edge, direction }) => [edge.id, direction]), [
    ['btc-first', 'out'], ['btc-reversed', 'in'], ['legacy', 'out'], ['self', 'self'],
  ]);
});

test('a zero USDT event stays in historical evidence without adding graph edges or nodes', () => {
  const report = tronReport('root', [
    ['real', 'root', 'alpha', 1], ['zero-peer', 'root', 'alpha', 0], ['zero-only', 'spoof', 'root', 0],
  ]);
  // Older snapshots can contain a zero-volume counterparty in their aggregate list.
  report.counterparties.push({ address: 'spoof', inUsdt: 0, outUsdt: 0, flags: [] });
  const map = graph.buildGraph(report);
  assert.equal(report.evidence.length, 3);
  assert.ok(!map.nodes.some(node => node.address === 'spoof'));
  assert.equal(map.edges.length, 1);
  assert.deepEqual(map.edges[0].transactions.map(tx => tx.txId), ['real']);
  assert.equal(report.counterparties[0].txCount, 1);
});

test('merging snapshots keeps distinct event indexes and ignores repeated observations', () => {
  const first = {txId:'same', amount:0.000003, amountUnits:'3', eventCount:2,
    indexedEvents:[{index:0,amountUnits:'1'},{index:1,amountUnits:'2'}]};
  const second = {txId:'same', amount:0.000005, amountUnits:'5', eventCount:2,
    indexedEvents:[{index:1,amountUnits:'2'},{index:2,amountUnits:'3'}]};
  const merged = graph.mergeGraphTransaction(first, second);
  assert.equal(merged.amountUnits, '6');
  assert.equal(merged.amount, 0.000006);
  assert.equal(merged.eventCount, 3);
  assert.equal(graph.mergeGraphTransaction(merged, second), merged);
  assert.equal(graph.mergeGraphTransaction(merged, {txId:'same',amount:0.000004}), merged);
});

test('BTC graph links the exact attributed outputs, skipping fees, change and ambiguous inputs', () => {
  const report = btcReport('root', [
    btcTx('out', [['root', 100_000]], [['root', 69_000], ['alpha', 10_000], ['alpha', 20_000]]),
    btcTx('in', [['alpha', 80_000]], [['root', 55_000], ['alpha', 24_000]]),
    btcTx('ambiguous', [['alpha', 80_000], ['other', 100_000]], [['root', 179_000]]),
  ]);
  const map = graph.buildGraph(report);
  assert.equal(map.edges.length, 2);
  const outgoing = graph.filterGraph(map, 'out', false).edges[0];
  const incoming = graph.filterGraph(map, 'in', false).edges[0];
  assert.deepEqual([outgoing.source, outgoing.target, outgoing.asset, outgoing.volume], ['a:root', 'a:alpha', 'BTC', 0.0003]);
  assert.deepEqual(outgoing.transactions.map(tx => [tx.txId, tx.amount]), [['out', 0.0003]]);
  assert.deepEqual(incoming.transactions.map(tx => [tx.txId, tx.amount]), [['in', 0.00055]]);
  assert.equal(report.evidence.length, 3);
  const legacy = graph.buildGraph({ ...report, evidence: report.evidence.map(tx => ({ ...tx, transfers: undefined })) });
  assert.equal(legacy.edges.length, 2);
  assert.ok(legacy.edges.every(edge => edge.transactions.length === 0));
});

test('BTC case connects a placed peer outside both summaries from attributed outputs only', () => {
  const outs = Array.from({length: 25}, (_, i) => ['peer-' + i, 1000 - i]);
  const report = btcReport('root', [
    btcTx('fanout', [['root', 30000]], outs),
    btcTx('return', [['peer-24', 1500]], [['root', 1200]]),
    btcTx('ambiguous', [['root', 700], ['peer-unknown', 800]], [['peer-ambiguous', 1400]]),
  ]);
  report.counterparties = report.counterparties.filter(party => party.address !== 'peer-24').slice(0, 12);
  const placed = ['root', 'peer-24', 'peer-ambiguous'].map(address => ({address, chain: 'bitcoin'}));
  placed.push({address: 'peer-23', chain: 'tron'});
  const before = JSON.stringify(report);
  assert.equal(graph.buildGraph(report).nodes.length, 9);
  const map = graph.buildGraph(report, placed);
  assert.equal(map.nodes.length, 10);
  const links = map.edges.filter(edge => [edge.source, edge.target].includes('a:peer-24'));
  assert.deepEqual(links.map(edge => [edge.direction, edge.volume, edge.transactions[0].txId]),
    [['in', 1200 / 1e8, 'return'], ['out', 976 / 1e8, 'fanout']]);
  assert.equal(JSON.stringify(report), before);
});

test('TRON case keeps a placed low-volume transfer visible outside the top twenty', () => {
  const report = tronReport('root', Array.from({length: 25}, (_, i) => ['tx-' + i, 'root', 'peer-' + i, 25 - i]));
  const source = graph.buildGraph(report);
  const graphWithPlacedAddress = {...source, nodes: source.nodes.map(node =>
    node.address === 'peer-24' ? {...node, type: 'address'} : node)};
  const hidden = new Set(graph.rankTronCounterparties(graphWithPlacedAddress).slice(20).map(row => row.id));
  const visible = graph.visibleTronGraph(graphWithPlacedAddress, hidden);
  assert.equal(visible.edges.length, 21);
  assert.equal(visible.edges.find(edge => edge.target === 'a:peer-24').transactions[0].txId, 'tx-24');
});

test('TRON filters by inclusive UTC day and transaction amount, preserving exact units and the original snapshot', () => {
  const map = graph.buildGraph(tron);
  const original = map.edges.find(edge => edge.source === 'a:root');
  const start = Date.parse(stamp);
  const atStart = {txId:'start',timestamp:start,amount:9007199254.740992,amountUnits:'9007199254740993'};
  const atEnd = {txId:'end',timestamp:start+86_399_999,amount:0.000003,amountUnits:'3',eventCount:2};
  const edge = {...original,volume:9870000000,transactions:[
    {txId:'previous',timestamp:start-1,amount:5}, atStart, atEnd,
    {txId:'below',timestamp:start+100,amount:0.000002,amountUnits:'2'},
    {txId:'tomorrow',timestamp:start+86_400_000,amount:30}, {txId:'unknown',amount:50},
  ]};
  const aggregate = {...original,id:'aggregate-only',transactions:[]};
  const snapshot = {...map,edges:[edge,aggregate]};
  const before = structuredClone(snapshot);
  const { filter } = parseTransferFilter({...emptyTransferFilter,from:'2026-11-29',through:'2026-11-29',minimum:'0,000003'},'USDT');
  const displayed = filterGraphTransfers(snapshot,filter);
  assert.deepEqual(displayed.edges.map(item => item.id),[edge.id]);
  assert.deepEqual(displayed.edges[0].transactions,[atStart,atEnd]);
  assert.equal(displayed.edges[0].volumeUnits,'9007199254740996');
  assert.equal(graph.tronEdgeUnits(displayed.edges[0]),9007199254740996n);
  assert.equal(formatGraphUnits(displayed.edges[0].volumeUnits,'USDT','en-US'),'9,007,199,254.740996');
  assert.deepEqual(snapshot,before);
  const assetOnly = parseTransferFilter({...emptyTransferFilter,asset:'USDT'}).filter;
  assert.deepEqual(filterGraphTransfers(snapshot,assetOnly).edges,[edge,aggregate]);
  assert.deepEqual(parseTransferFilter({...emptyTransferFilter,from:'2026-11-30',through:'2026-11-29'}),{error:'dates'});
  assert.deepEqual(parseTransferFilter({...emptyTransferFilter,from:'2026-02-29'}),{error:'dates'});
});

test('BTC filters in satoshis on a mixed graph and keeps direction and risk filters composable', () => {
  const btc = graph.buildGraph(btcReport('root', [btcTx('out', [['root',100_000]], [['alpha',40_000]]),
    btcTx('in', [['alpha',90_000]], [['root',50_000]]),
  ]));
  const [incoming, outgoing] = btc.edges;
  outgoing.risky = true;
  outgoing.transactions.push({txId:'one-satoshi',amount:0.00000001});
  const mixed = {...btc,edges:[...btc.edges,...graph.buildGraph(tron).edges]};
  const { filter } = parseTransferFilter({...emptyTransferFilter,asset:'BTC',minimum:'0.00000001'});
  const btcOnly = filterGraphTransfers(mixed,filter);
  assert.deepEqual(btcOnly.edges.map(edge => edge.asset),['BTC','BTC']);
  const displayed = graph.filterGraph(btcOnly,'out',true);
  assert.deepEqual(displayed.edges.map(edge => edge.id),[outgoing.id]);
  assert.deepEqual(displayed.edges[0].transactions.map(tx => tx.txId),['out','one-satoshi']);
  assert.equal(displayed.edges[0].volumeUnits,'40001');
  assert.equal(displayed.edges[0].volume,0.00040001);
  assert.equal(incoming.volume,0.0005);
  const tighter = parseTransferFilter({...emptyTransferFilter,asset:'BTC',minimum:'0.00000002'}).filter;
  assert.deepEqual(filterGraphTransfers(mixed,tighter).edges[1].transactions.map(tx => tx.txId),['out']);
  assert.deepEqual(parseTransferFilter({...emptyTransferFilter,minimum:'1'}),{error:'minimum'});
  assert.deepEqual(parseTransferFilter({...emptyTransferFilter,minimum:'0.000000001'},'BTC'),{error:'minimum'});
  assert.equal(filterGraphTransfers(mixed,parseTransferFilter(emptyTransferFilter).filter),mixed);
});

test('second-hop graph merges shared nodes and keeps root-snapshot edges unchanged', () => {
  const original = graph.buildGraph(tron);
  const fromAlpha = graph.buildGraph(tronReport('alpha', [
    ['new-root-event', 'alpha', 'root', 900],
    ['to-gamma', 'alpha', 'gamma', 18],
  ]));
  const fromBeta = graph.buildGraph(tronReport('beta', [['also-gamma', 'gamma', 'beta', 4]]));
  const next = graph.expandGraph(original, fromAlpha, 'alpha');
  const merged = graph.expandGraph(next, fromBeta, 'beta');
  assert.deepEqual(merged.edges.slice(0, original.edges.length), original.edges);
  assert.equal(merged.nodes.filter(node => node.address === 'gamma').length, 1);
  assert.ok(merged.edges.some(edge => edge.source === 'a:alpha' && edge.target === 'a:gamma'));
  assert.ok(merged.edges.some(edge => edge.source === 'a:gamma' && edge.target === 'a:beta'));
  assert.deepEqual(graph.expandGraph(merged, fromAlpha, 'alpha'), merged);
  assert.equal(graph.canExpandAddress(original, 'gamma'), false);
});

test('expansion route checks membership and chain before loading TRON and BTC branches', async () => {
  const bitcoin = btcReport('broot', [btcTx('in', [['balpha', 8000]], [['broot', 7000]])]);
  const loaded = [];
  let blocked = false;
  let failHistory = false;
  const reservations = [];
  const budget = load('src/shared/budget/budget.ts', { 'server-only': {}, 'node:crypto': require('node:crypto'), 'node:net': require('node:net'),
    '@/lib/storage/server': { storageConfigured: () => true, storageClient: () => ({ rpc: async (fn, args) => {
      reservations.push([fn, args.p_pool, args.p_cost]);
      return { data: blocked ? 'pool' : 'ok', error: null };
    } }) } });
  const route = load('src/app/api/graph/[id]/neighbors/route.ts', {
    '@/lib/chains/address': { validateAddress: async value => ({ ok: true, address: value.split(':')[1], chain: value.split(':')[0] }) },
    '@/lib/api/owner-route': load('src/lib/api/owner-route.ts', { 'server-only': {}, '@/app/routes.manifest': {}, '@/lib/storage/server': {} }),
    '@/shared/budget/budget': budget,
    '@/lib/api/cross-site': { refuseOtherSite: () => null },
    '@/lib/risk/engine': { buildReport: async address => {
      loaded.push(address);
      const result = address === 'balpha'
        ? btcReport(address, [btcTx('btc-next', [['balpha', 8000]], [['bgamma', 7000]])])
        : tronReport(address, [[address, address, 'gamma', 5]]);
      return { ...result, facts: { historyStatus: failHistory ? 'error' : 'checked' } };
    } },
    '@/lib/risk/graph': graph,
    '@/lib/storage/check-snapshots': { readCheckSnapshot: async id => id === 'tron' ? { report: tron } : id === 'bitcoin' ? { report: bitcoin } : null },
  });
  const send = (id, address) => route.POST(new Request('https://wallet.example/api/graph/' + id + '/neighbors', {
    method: 'POST', body: JSON.stringify({address}),
  }), {params: Promise.resolve({id})});
  assert.equal((await send('tron', 'bitcoin:alpha')).status, 404);
  assert.equal((await send('tron', 'tron:gamma')).status, 404);
  assert.equal((await send('missing', 'tron:alpha')).status, 404);
  assert.equal((await send('tron', 'tron:root')).status, 404);
  assert.deepEqual(loaded, []);
  const valid = await send('tron', 'tron:alpha');
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get('cache-control'), 'private, no-store');
  assert.equal((await valid.json()).graph.edges[0].transactions[0].txId, 'alpha');
  const btc = await send('bitcoin', 'bitcoin:balpha');
  assert.equal(btc.status, 200);
  const secondHop = graph.expandGraph(graph.buildGraph(bitcoin), (await btc.json()).graph, 'balpha');
  assert.equal(secondHop.edges.find(edge => edge.target === 'a:bgamma').transactions[0].txId, 'btc-next');
  failHistory = true;
  assert.equal((await send('tron', 'tron:alpha')).status, 502);
  blocked = true;
  const limited = await send('tron', 'tron:alpha');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  assert.equal(loaded.length, 3);
  // Only an expansion that reaches the sources takes a unit of the guest pool, and a refused one builds nothing.
  assert.deepEqual(reservations, Array(4).fill(['reserve_budget', 'guest', 1]));
});

const { graphActivityBins, graphTransferDays, graphTransferPeriod, orderGraphTransactions } = load('src/lib/risk/graph-timeline.ts', { './graph-transfer-filter': transferFilters });

test('node activity bins count hashes per UTC period and the selected period includes every matching leg', () => {
  const times = ['2026-11-01T23:59:59.999Z', '2026-11-01T23:59:59.999Z', '2026-11-03T00:00:00Z'];
  const rows = times.map((value, i) => ({time: Date.parse(value), tx: {txId: i < 2 ? 'abc' : 'def'}}));
  rows.push({time: undefined, tx: {txId:'undated'}});
  const bins = graphActivityBins(rows);
  assert.deepEqual(bins.map(b => b.count), [1, 0, 1]);
  const { filter } = parseTransferFilter({...emptyTransferFilter, from: bins[0].from, through: bins[0].through});
  assert.equal(rows.filter(row => transferFilters.transferTimeMatches(row.time, filter)).length, 2);
  assert.deepEqual(graphActivityBins([rows[3]]), []);
  const wide = graphActivityBins([...rows, {time: Date.parse('2019-01-01Z'), tx: {txId: 'old'}}]);
  assert.ok(wide.length <= 28);
  assert.equal(wide.reduce((n,b) => n+b.count, 0), 3);
});

test('TRON timeline groups saved hashes at UTC midnight with exact micro-USDT and preserves undated transactions', () => {
  const midnight = Date.parse('2026-12-01T00:00:00Z');
  const transactions = [
    { txId: 'previous', amount: 0.42, timestamp: midnight - 1 },
    { txId: 'unknown', amount: 1, timestamp: 0 },
    { txId: 'big', amount: 9007199254.74099, amountUnits: '9007199254740993', timestamp: midnight, eventCount: 2 },
    { txId: 'dust', amount: 0.000001, amountUnits: '1', timestamp: midnight + 1 },
    { txId: 'badDate', amount: 2, timestamp: 1e20 },
  ];
  const groups = graphTransferDays({ asset: 'USDT', checkedAt: '2026-12-05', volume: 100, transactions });
  assert.deepEqual(groups.map(g => [g.day,g.units,g.transactions.map(tx => tx.txId)]), [
    [midnight, 9007199254740994n, ['dust','big']], [midnight - 86400000, 420000n, ['previous']],
    [null, 3000000n, ['unknown','badDate']],
  ]);
  assert.equal(transactions[0].txId, 'previous');
  assert.deepEqual(graphTransferDays({ volume: 12, asset: 'USDT' }), []);
});

test('period uses transfer times on each directed link and excludes undated rows and aggregate-only volumes', () => {
  const from = Date.parse('2026-11-30T00:00:00Z'), until = from + 86400000;
  for (const asset of ['USDT', 'BTC']) {
    const scale = asset === 'BTC' ? 1e8 : 1e6;
    const edge = { kind:'transfer', asset, source:'A', target:'B', checkedAt:'2026-12-02T10:00:00Z', volumeUnits:'160',
      transactions: [ {txId:'hash-a', amountUnits:'100', amount:100/scale, timestamp:from},
        {txId:'hash-b', amountUnits:'20', amount:20/scale, timestamp:until}, {txId:'hash-c', amountUnits:'30', amount:30/scale} ] };
    const opposite = { ...edge, target:'A', source:'B', volumeUnits:'5', transactions:[{txId:'hash-d', amount:5/scale, amountUnits:'5', timestamp:1e20}] };
    const aggregate = { ...edge, transactions:undefined };
    const graph = {nodes:[], edges:[edge, opposite, aggregate]};
    assert.deepEqual(graphTransferPeriod(edge), {first:from, last:until, undated:1});
    assert.deepEqual(graphTransferPeriod(opposite), {first:undefined, last:undefined, undated:1});
    assert.deepEqual(transferFilters.dateFilterOmissions(graph.edges,{asset,from}),{undatedRows:2,incompleteLinks:2});
    assert.deepEqual(transferFilters.dateFilterOmissions(graph.edges,{asset,from,minimum:10n}),{undatedRows:1,incompleteLinks:2});
    const result = filterGraphTransfers(graph,{from,until});
    assert.deepEqual(result.edges.map(e=>[e.source,e.target,e.volumeUnits,e.transactions.map(tx=>tx.txId)]),[['A','B','100',['hash-a']]]);
    assert.equal(filterGraphTransfers(graph,{from}).edges.length,1);
    assert.equal(edge.transactions.length,3);
  }
});

test('BTC timeline totals the rows on the filtered link in satoshis and leaves unknown amounts undetermined', () => {
  const timestamp = Date.parse('2026-11-29T05:04:03Z');
  const edge = { id: 'send', asset: 'BTC', kind: 'transfer', volume: 500, transactions: [
    { txId:'small', timestamp, amount: 0.00000001 }, { txId:'large', timestamp, amount:0.00234567 },
    { txId:'older', timestamp:timestamp-86400000, amount:0.00000003 },
  ] };
  assert.equal(graphTransferDays(edge)[0].units,234568n);
  const filtered = filterGraphTransfers({nodes:[], edges:[edge]}, {asset:'BTC', minimum:10n});
  assert.deepEqual(graphTransferDays(filtered.edges[0]).map(g=>[g.units,g.transactions.length]),[[234567n,1]]);
  assert.equal(graphTransferDays({...edge,asset:undefined})[0].units,undefined);
  assert.equal(graphTransferDays({...edge,transactions:[...edge.transactions,{txId:'missing',timestamp,amount:NaN}]})[0].units,undefined);
});

test('transaction ordering uses exact units, places unknown values last and keeps dated rows before undated', () => {
  const day = Date.parse('2026-11-29T00:00:00Z');
  const rows = [
    {txId:'a',timestamp:day+1,amount:9007199254.74099,amountUnits:'9007199254740993'},
    {txId:'c',timestamp:day,amount:NaN},
    {txId:'b',amount:9007199254.74099,amountUnits:'9007199254740992'},
  ];
  const ids = order => orderGraphTransactions(rows,order,'USDT').map(tx=>tx.txId);
  assert.deepEqual(ids('smallest'),['b','a','c']);
  assert.deepEqual(ids('largest'),['a','b','c']);
  assert.deepEqual(ids('oldest'),['c','a','b']);
  assert.deepEqual(ids('newest'),['a','c','b']);
  assert.deepEqual(rows.map(tx=>tx.txId),['a','c','b']);
});

test('graph and connection table format stored units and distinguish a missing volume from zero', () => {
  const { edgeAmount } = transferFilters;
  assert.equal(edgeAmount({ asset: 'USDT', volumeUnits: '9007199254740993000001' }, 'en-US'), '9,007,199,254,740,993.000001');
  const transactions = [{ amount: 9007199254.740992, amountUnits: '9007199254740993' }];
  const legacy = { asset: 'USDT', volume: transactions[0].amount, transactions };
  assert.equal(edgeAmount(legacy, 'en-US'), '9,007,199,254.740993');
  assert.equal(graph.tronEdgeUnits(legacy).toString(), '9007199254740993');
  assert.equal(edgeAmount({ ...legacy, volume: 9500000000 }, 'en-US'), '9,500,000,000');
  assert.equal(edgeAmount({ asset: 'BTC', volumeUnits: '1' }, 'en-US'), '0.00000001');
  assert.equal(edgeAmount({ asset: 'BTC', volume: 0.125 }, 'ru-RU'), '0,125');
  assert.equal(edgeAmount({ asset: 'USDT', volume: 0 }, 'en-US'), '0');
  assert.equal(edgeAmount({ asset: 'USDT' }, 'en-US'), '—');
});

test('scored graph labels refer to the checked address and preserve insufficient or older evidence', () => {
  for (const chain of ['tron', 'bitcoin']) {
    const base = { ...tron, chain, score: 0, complete: true, level: 'low', verdict: 'clean', methodologyVersion: chain + '-v2' };
    const old = graph.buildGraph(base);
    assert.equal(old.assessments.length, 1);
    assert.deepEqual([old.assessments[0].address, old.assessments[0].score], ['root', 0]);
    const partial = graph.buildGraph({ ...base, score: 69, level: 'medium', verdict: 'medium', complete: false,
      generatedAt: '2026-11-30T10:00:00Z' });
    const unknown = graph.buildGraph({ ...base, verdict: 'insufficient', complete: false, generatedAt: '2026-11-30T11:00:00Z' });
    const legacy = { nodes: old.nodes, edges: old.edges, width: 100, height: 100 };
    assert.equal(graph.graphAssessments([unknown, legacy, old])[0].score, null);
    assert.equal(graph.graphAssessments([old, partial])[0].complete, false);
    const branch = graph.buildGraph({ ...base, address: 'alpha', score: 82, level: 'high', verdict: 'high' });
    const expanded = graph.expandGraph(old, branch, 'alpha');
    assert.deepEqual(expanded.assessments.map(x => [x.address, x.score]), [['root', 0], ['alpha', 82]]);
    assert.deepEqual(graph.graphAssessments([legacy]), []);
  }
});

const estimates = load('src/lib/cases/transfer-estimate.ts', {
    '../risk/graph-transfer-filter': transferFilters,
    '../risk/graph-timeline': load('src/lib/risk/graph-timeline.ts', { './graph-transfer-filter': transferFilters }),
    './annotations': load('src/lib/cases/annotations.ts', {
      '@/lib/zod': load('src/lib/zod.ts', { zod: require('zod') }), '@/lib/chains/address': load('src/lib/chains/address.ts', { './tron': load('src/lib/chains/tron.ts', { bs58: require('bs58') }), './bitcoin': load('src/lib/chains/bitcoin.ts', { bs58: require('bs58') }) }),
    }),
  });
const { graphTransactionsCsv, graphTransferRowsCsv } = load('src/lib/risk/graph-transactions-csv.ts', {
  '../cases/transfer-estimate': estimates,
  '../lists/csv-export': load('src/lib/lists/csv-export.ts'),
  './evidence': load('src/lib/risk/evidence.ts'),
  './graph-timeline': load('src/lib/risk/graph-timeline.ts', { './graph-transfer-filter': transferFilters }),
  './graph-transfer-filter': transferFilters,
});

test('CSV of a TRON connection preserves selected hashes, order and exact micro-USDT', () => {
  const enormous = '9'.repeat(81);
  const edge = { source: 'a:sender', target: 'a:recipient', asset: 'USDT', checkedAt: stamp,
    transactions: [{ txId: 'excluded', amount: 12 }] };
  const csv = graphTransactionsCsv(edge, [
    { txId: 'second', amount: 0, amountUnits: enormous, eventCount: 2, timestamp: Date.parse(stamp) },
    { txId: 'first', amount: 0, amountUnits: '1' },
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  const [, a, b] = csv.split('\r\n');
  assert.ok(a.includes('"TRON","USDT","sender","recipient","second","' + stamp + '"'));
  assert.ok(a.includes('"' + '9'.repeat(75) + '.999999","' + enormous + '","2"'));
  assert.ok(b.includes('"first","","0.000001","1"'));
  assert.ok(!csv.includes('excluded'));
});

test('BTC connection CSV retains one satoshi, missing evidence and spreadsheet-safe fields', () => {
  const edge = { source: 'a:@test', target: 'a:peer', asset: 'BTC' };
  const csv = graphTransactionsCsv(edge, [{ txId: 'sat', amount: 0.00000001 },
    { txId: 'unknown', timestamp: -1, amount: NaN }]);
  const [, sat, missing] = csv.split('\r\n');
  assert.ok(sat.includes(`"BTC","BTC","'@test","peer","sat","","0.00000001","1"`));
  assert.ok(missing.includes('"unknown","","","","","https://blockstream.info/tx/unknown"'));
  assert.equal(graphTransactionsCsv(edge, []).split('\r\n').length, 2);
});

test('address transfer CSV keeps the two sides of a shared transaction distinct and retains order', () => {
  for (const asset of ['USDT','BTC']) {
    const tx = {txId:'a'.repeat(64), amount:0.00000001, amountUnits:'1'};
    const incoming = {edge:{asset,source:'a:start',target:'a:focus'},tx};
    const outgoing = {edge:{asset,source:'a:focus',target:'a:end'},tx};
    const [header, first, second, end] = graphTransferRowsCsv([outgoing, incoming]).split('\r\n');
    assert.ok(header.includes('sender')); assert.equal(end,'');
    assert.ok(first.includes('"focus","end","'+tx.txId+'"'));
    assert.ok(second.includes('"start","focus","'+tx.txId+'"'));
    assert.equal(graphTransferRowsCsv([incoming]), graphTransactionsCsv(incoming.edge,[tx]));
  }
});

test('individual arrows preserve direction, exact amounts and aggregate-only evidence on both chains', () => {
  const { graphArrows } = load('src/lib/risk/graph-arrows.ts', {
    './graph-timeline': load('src/lib/risk/graph-timeline.ts', { './graph-transfer-filter': transferFilters }),
  });
  const tron = { id: 'group', kind: 'transfer', asset: 'USDT', source: 'a:sender', target: 'a:peer',
    transactions: [{ txId: 'same', amount: 5, amountUnits: '5000001', eventCount: 2 }, { txId: 'next', amount: 10 }] };
  const bitcoin = { ...tron, id: 'other', asset: 'BTC', source: 'a:peer', target: 'a:sender',
    transactions: [{ txId: 'same', amount: 0.00000001 }] };
  const old = { ...tron, id: 'old', transactions: undefined, volume: 84 };
  const entity = { id: 'owner', kind: 'owner' };
  const edges = [tron, bitcoin, old, entity];
  assert.equal(graphArrows(edges, false), edges);
  const arrows = graphArrows(edges, true);
  assert.equal(arrows.length, 5);
  assert.equal(new Set(arrows.map(a => a.id)).size, 5);
  assert.deepEqual(arrows.slice(0,3).map(a => [a.source, a.target, a.txId, a.volumeUnits]), [
    ['a:sender', 'a:peer', 'same', '5000001'], ['a:sender', 'a:peer', 'next', '10000000'], ['a:peer', 'a:sender', 'same', '1']]);
  assert.equal(arrows[0].transactions[0].eventCount, 2);
  assert.equal(arrows[0].transactions.length, 1);
  assert.equal(arrows[3], old);
  assert.equal(arrows[4], entity);
  assert.equal(tron.transactions.length, 2);
});

test('connection counts distinguish events, BTC hashes, partial volumes and unitemized totals', () => {
  const { graphConnectionCount, connectionCountText } = transferFilters;
  const row = {txId: 'abc', amount: 0.000005, amountUnits:'5', eventCount:2};
  const edge = {asset:'USDT',volumeUnits:'5',transactions:[row]};
  assert.deepEqual(graphConnectionCount(edge),{count:2,exact:true});
  assert.deepEqual(graphConnectionCount({...edge,volumeUnits:'6'}),{count:2,exact:false});
  const legacy={...row,eventCount:undefined};
  assert.equal(connectionCountText({...edge,transactions:[legacy]},false),'Transfers USDT · at least 1');
  const indexed={...legacy,indexedEvents:[{index:4,amountUnits:'3'},{index:5,amountUnits:'2'}]};
  assert.deepEqual(graphConnectionCount({...edge,transactions:[indexed]}),{count:2,exact:true});
  assert.deepEqual(graphConnectionCount({...edge,transactions:[indexed,{...indexed,txId:'ABC'}]}),{count:2,exact:false});
  assert.deepEqual(graphConnectionCount({...edge,asset:'TRX'}),{count:2,exact:true});
  assert.deepEqual(graphConnectionCount({...edge,asset:'BTC',volumeUnits:'500'}),{count:1,exact:true});
  assert.equal(graphConnectionCount({...edge,transactions:[]}),undefined);
});

const peers = load('src/lib/risk/graph-counterparties.ts', {
  '../cases/transfer-estimate': estimates,
  './graph-transfer-filter': transferFilters,
  './graph-timeline': load('src/lib/risk/graph-timeline.ts', { './graph-transfer-filter': transferFilters }),
});

test('counterparty counts follow TRON events and unique BTC hashes across both directions', () => {
  const mk = (asset,id,from,to,hash,events) => ({asset,id,source:from,target:to,kind:'transfer',volume:1,transactions:[{txId:hash,amount:1,eventCount:events}]});
  const edges = [mk('USDT','one','me','tron','AAA',3),mk('TRX','two','tron','me','aaa',2),
    mk('BTC','three','me','btc','BBB'),mk('BTC','four','btc','me','bbb'),{kind:'transfer',asset:'BTC',source:'btc',target:'me',volume:2},
    {kind:'transfer',asset:'USDT',source:'me',target:'unknown',volume:2}];
  const rows = peers.sortCounterpartyRows(peers.graphCounterpartyRows('me',edges,[]),'transfers');
  assert.deepEqual(rows.map(row=>[row.id,row.count,row.hashes]),[['tron',{count:5,exact:true},1],['btc',{count:1,exact:false},1],['unknown',undefined,0]]);
});

test('USD counterparties combine assets per direction, deduplicate hashes and sort before rounding', () => {
  const time = Date.UTC(2026,10,2);
  const stamp = new Date(time).toISOString();
  const make = (peer, asset, hash, incoming = false) => ({
    id: peer + asset + hash, asset, kind: 'transfer', source: incoming ? 'a:' + peer : 'a:me',
    target: incoming ? 'a:me' : 'a:' + peer, volume: 1, transactions: [{txId:hash, amount:1, timestamp:time}],
  });
  const edges = [make('A','TRX','1'),make('A','USDT','1'),make('B','USDT','2'),make('C','TRX','3'),make('D','TRX','4',true)];
  const rates = ['1.0041','1','2.0042'];
  const quotes = rates.map((rate,i)=>({transfer:{from:'me',to:edges[i].target.slice(2),asset:edges[i].asset,txId:edges[i].transactions[0].txId},
    usdQuote:{units:'1000000',rate,transferAt:stamp,asOf:stamp,source:'https://example.com/quotes'}}));
  const rows = peers.graphCounterpartyRows('a:me',edges,quotes);
  assert.deepEqual(peers.sortCounterpartyRows(rows,'sent').map(x=>x.id),['a:B','a:A','a:D','a:C']);
  assert.deepEqual(peers.sortCounterpartyRows(rows,'sent',true).map(x=>x.id),['a:D','a:A','a:B','a:C']);
  const a=rows.find(row=>row.id==='a:A');
  assert.equal(a.hashes,1);
  assert.equal(a.sent.valuation.estimate.amount,'2.00');
  assert.equal(a.sent.valuation.valued,2);
  assert.equal(a.sent.valuation.estimate.complete,true);
  assert.equal(rows.find(row=>row.id==='a:C').sent.valuation.estimate,undefined);
  assert.equal(peers.graphCounterpartyRows('a:me',edges,quotes.slice(1))[0].sent.valuation.estimate.complete,false);
  assert.equal(peers.graphCounterpartyRows('a:me',edges).length,5);
});

test('counterparties group opposite directions per asset, retain exact units and deduplicate dated hashes', () => {
  const base = { kind:'transfer', source:'a:me', target:'a:peer', asset:'USDT' };
  const stamp = Date.parse('2026-12-01T00:00:00Z');
  const rows = peers.graphCounterpartyRows('a:me', [
    { ...base, id:'out', volume:1, volumeUnits:'987654321987654321', transactions:[{txId:'AAA',amount:1}] },
    { ...base, id:'in', source:base.target,target:base.source,volume:3,transactions:[
      {txId:'aaa',amount:1,timestamp:stamp}, {txId:'bbb',amount:2,timestamp:stamp-1}] },
    { ...base, asset:'BTC', volume:0.00000001, transactions:[{txId:'aaa',amount:0.00000001}] },
    { ...base, target:base.source, volume:10 }, { ...base, kind:'owner' }, { ...base, source:'outside', target:'other' },
  ]);
  assert.equal(rows.length,2);
  const [usdtRow,btcRow]=rows;
  assert.equal(usdtRow.sent.units,987654321987654321n);assert.equal(usdtRow.received.units,3000000n);
  assert.equal(usdtRow.hashes,2);assert.equal(usdtRow.first,stamp-1);assert.equal(usdtRow.last,stamp);
  assert.deepEqual(usdtRow.monthly.get(peers.peerMonth(stamp)).map(({edge,hash})=>[edge.id,hash]), [['in','aaa']]);
  assert.deepEqual(usdtRow.monthly.get(peers.peerMonth(stamp-1)).map(item=>item.hash), ['bbb']);
  assert.deepEqual(btcRow.monthly.get(null).map(item=>item.hash), ['aaa']);
  assert.equal(btcRow.sent.units,1n);assert.equal(btcRow.received.units,0n);assert.equal(btcRow.first,undefined);
});

test('counterparty sorting preserves missing totals, aggregate-only volumes and separate currencies', () => {
  const base={kind:'transfer', source:'me', asset:'BTC'};
  const rows=peers.graphCounterpartyRows('me',[
    {...base,target:'missing'}, {...base,target:'known',volume:1}, {...base,target:'zero',volume:0},
    {...base,target:'usdt',asset:'USDT',volume:12}, {...base,source:'known',target:'me',volume:0.5},
  ]);
  assert.deepEqual(peers.sortCounterpartyRows(rows,'sent').map(r=>r.id),['known','zero','missing','usdt']);
  assert.equal(rows[0].sent.units,undefined);
  assert.equal(rows[1].hashes,0);assert.equal(rows[1].last,undefined);
  assert.deepEqual(peers.sortCounterpartyRows(rows,'received').map(r=>r.id),['known','missing','zero','usdt']);
});

test('node overview totals only visible transfers per asset, direction and known UTC dates', () => {
  const stamp = Date.UTC(2026, 11, 1);
  const edge = { source:'me', target:'peer', kind:'transfer', asset:'USDT',
    transactions:[{txId:'abc',timestamp:stamp}], volumeUnits:'90071992547409930' };
  const summary = graph.graphNodeTransfers('me', [
    edge, {...edge, target:'other', volumeUnits:'1', transactions:[{txId:'def',timestamp:stamp+86400000}]},
    {...edge, source:'peer', target:'me', volumeUnits:'2'},
    {...edge, target:'me', volumeUnits:'3'},
    {...edge, asset:'BTC', volumeUnits:'1'}, {...edge, asset:'BTC', volumeUnits:undefined,transactions:[]},
    {...edge, source:'unrelated', transactions:[{txId:'old',timestamp:1}]}
  ]);
  const overview = peers.graphNodeActivity(summary.links);
  assert.deepEqual(overview.totals.map(t => [t.direction,t.asset,t.units?.toString()]), [
    ['out','USDT','90071992547409931'], ['in','USDT','2'], ['self','USDT','3'], ['out','BTC',undefined]
  ]);
  assert.deepEqual([overview.first,overview.last],[stamp,stamp+86400000]);
  const legacy = peers.graphNodeActivity([{edge:{...edge,asset:undefined,transactions:[{txId:'legacy',timestamp:0}]},direction:'in',peer:'peer'}]);
  assert.equal(legacy.first,undefined);
  assert.equal(legacy.last,undefined);
});

test('direct USD shares use only priced transfers across assets and retain unpriced categories', () => {
  const time=Date.UTC(2026,11,1), stamp=new Date(time).toISOString();
  const edge=(asset,peer,hash,volume=1)=>({kind:'transfer',id:hash,source:'a:'+peer,target:'a:root',asset,volume,
    transactions:[{txId:hash,amount:1,timestamp:time}]});
  const edges=[edge('TRX','alpha','1'),edge('USDT','beta','2',2),edge('TRX','gamma','3')];
  const links=graph.graphNodeTransfers('a:root',edges).links;
  const labels=[{address:'alpha',category:'service'},{address:'alpha',category:'ofac'},{address:'gamma',category:'frozen'}];
  const quotes=edges.slice(0,2).map((e,i)=>({transfer:{asset:e.asset,from:e.source.slice(2),to:'root',txId:e.id},
    usdQuote:{transferAt:stamp,asOf:stamp,units:'1000000',rate:i?'0.003':'0.001',source:'https://example.com/quote'}}));
  const [usd]=peers.directCounterpartyGroups(links,'in',labels,quotes);
  assert.equal(usd.asset,'USD');
  assert.equal(usd.total,4000000000000000n);
  assert.deepEqual(usd.coverage,{full:1,partial:1,missing:1});
  assert.deepEqual(usd.groups.map(g=>g.units),[3000000000000000n,1000000000000000n,undefined]);
  const ring=peers.exposureBreakdown(usd);
  assert.equal(ring.labeledEnd,90);
  assert.equal(ring.segments.at(-1).end,360);
  assert.deepEqual(peers.directCounterpartyGroups(links,'out',labels,quotes),[]);
  const [empty]=peers.directCounterpartyGroups(links,'in',labels,[]);
  assert.equal(empty.total,undefined);
  assert.deepEqual(empty.coverage,{full:0,partial:0,missing:3});
});

test('direct exposure uses historical label evidence and groups overlapping labels without double counting', () => {
  const report = structuredClone(tron);
  report.counterparties.find(p => p.address === 'alpha').serviceLabels = ['Synthetic service'];
  report.flags.push({code:'FROZEN_COUNTERPARTY',evidence:[{kind:'tether',address:'alpha'}]});
  const base = graph.buildGraph(report), stamp2 = '2026-12-02T09:00:00Z';
  const observations = graph.graphCategoryObservations([base,{categoryObservations:[{address:'alpha',category:'service',observedAt:stamp2}]}]);
  assert.equal(observations.filter(item=>item.category==='service').length,1);
  assert.equal(observations.find(item=>item.category==='service').observedAt,stamp2);
  const links = graph.graphNodeTransfers('a:root',base.edges).links;
  const [incoming] = peers.directCounterpartyGroups(links,'in',observations);
  assert.equal(incoming.total,12000000n);
  assert.deepEqual(incoming.groups[0].categories,['frozen','ofac','service']);
  const [outgoing] = peers.directCounterpartyGroups(links,'out',observations);
  assert.equal(outgoing.total,16000000n);assert.equal(outgoing.groups.length,2);
  assert.deepEqual(outgoing.groups[1].categories,[]);
  const btcLink = {peer:'a:alpha',direction:'out',edge:{kind:'transfer',asset:'BTC',volumeUnits:'90071992547409931'}};
  const mixed = peers.directCounterpartyGroups([...links,btcLink,{...btcLink,edge:{kind:'transfer',asset:'BTC'}}], 'out', []);
  assert.equal(mixed.find(x=>x.asset==='BTC').total,undefined);
  assert.equal(mixed.find(x=>x.asset==='USDT').groups.length,1);
  assert.equal(peers.directCounterpartyGroups([btcLink],'out',[])[0].total,90071992547409931n);
});

test('counterparty CSV mirrors the chosen rows and preserves exact values and missing evidence', () => {
  const { counterpartyCsv } = load('src/lib/risk/graph-counterparties-csv.ts', {
    './graph-counterparties': peers,
    '../lists/csv-export': load('src/lib/lists/csv-export.ts'),
    './graph-transfer-filter': transferFilters,
  });
  const rows = peers.graphCounterpartyRows('a:seed', [
    { kind:'transfer', id:'first', source:'a:seed', target:'a:peer', asset:'USDT', volumeUnits:'1234567890123456789' },
    { kind:'transfer', id:'second', source:'a:peer2', target:'a:seed', asset:'BTC' },
  ]);
  const csv = counterpartyCsv('a:seed', rows.slice().reverse(), row => ({
    address: row.id.slice(2), label:'=SUM("a")', observations:[], visible:row.asset === 'BTC',
  }));
  const [,btc,tron] = csv.trim().split('\r\n');
  assert.ok(btc.includes('"BTC","0","","0","","","","true"'));
  assert.ok(tron.includes('"USDT","1234567890123.456789","0"'));
  assert.ok(tron.includes(`"'=SUM(""a"")"`));
});

const { indirectGraphRoutes, graphTransferLeg, joinGraphTransfers } = load('src/lib/risk/graph-indirect.ts', {
  './graph-timeline': load('src/lib/risk/graph-timeline.ts', { './graph-transfer-filter': transferFilters }),
});

test('indirect exposure follows two distinct dated transfers of one asset, in either direction', () => {
  for (const asset of ['BTC','USDT']) {
    const edge = (from,to,tx,time) => ({ id:from+to,kind:'transfer',asset,source:'a:'+from,target:'a:'+to,
      transactions:[{txId:tx.repeat(64),timestamp:time,amount:1}] });
    const first=edge('start','via','a',2000), second=edge('via','end','b',3000);
    const observations=['start','end'].map(address=>({ address,category:'ofac' }));
    for (const [focus,direction] of [['start','out'],['end','in']]) {
      const routes=edges=>indirectGraphRoutes('a:'+focus,direction,edges,observations);
      const [found]=routes([second,first]);
      assert.deepEqual([found.first.edge.id,found.second.edge.id],[first.id,second.id]);
      assert.equal(found.categories[0].address,focus==='start'?'end':'start');
      for (const wrong of [edge('via','end','A',3000),edge('via','end','a',3000),edge('via','end','b',1999),edge('via','end','b',2000),
        edge('via','end','b',undefined),edge('end','via','b',3000),edge('via','start','b',3000),
        {...second,asset:asset==='BTC'?'USDT':'BTC'}, {...second,kind:'owner'}, {...second,transactions:[]}, {...second,transactions:[{...second.transactions[0], amount:0}]}]) {
        assert.equal(routes([first,wrong]).length,0);
      }
      const repeated={...second,transactions:[second.transactions[0],...edge('via','end','a',9000).transactions]};
      assert.equal(routes([first,repeated])[0].second.witness.txId,'b'.repeat(64));
    }
  }
});

test('two-hop routes select the smallest positive delay between distinct hashes and order competing paths', () => {
  const hour = 3600000;
  const tx = (hash, hours) => ({txId: hash.repeat(64), timestamp: hours * hour, amount: 1});
  for (const asset of ['BTC', 'USDT']) {
    const edge = (source, target, transactions) => ({id: source+target, kind:'transfer', asset,
      source:'a:'+source, target:'a:'+target, transactions});
    const edges = [
      edge('start', 'near', [tx('1',1), tx('a',49), tx('b',50)]),
      edge('near', 'end', [tx('B',51), tx('c',52), tx('a',49)]),
      edge('start', 'far', [tx('d',1)]), edge('far', 'end', [tx('e',25)]),
    ];
    const observations = ['start', 'end'].map(address => ({address,category:'ofac'}));
    for (const [focus, direction] of [['start','out'], ['end','in']]) {
      const routes = indirectGraphRoutes('a:'+focus, direction, edges, observations);
      assert.deepEqual(routes.map(route=>route.gap), [2*hour, 24*hour]);
      assert.equal(routes[0].first.witness.txId,'a'.repeat(64));
      assert.equal(routes[0].second.witness.txId,'B'.repeat(64));
    }
  }
});

test('manual tracing retains the picked hash and exact units in either selection order without labels', () => {
  for (const asset of ['BTC', 'USDT']) {
    const edge = { kind:'transfer', asset, source:'a:start', target:'a:via' };
    const next = { ...edge, source:'a:via', target:'a:end' };
    const a = { txId:'b'.repeat(64), timestamp:100, amount:1.23456789, amountUnits:'99999999999999999' };
    const b = { ...a, txId:'c'.repeat(64), timestamp:300, amount:0.00000007, amountUnits:'7' };
    const first = graphTransferLeg(edge,a), last = graphTransferLeg(next,b);
    for (const pair of [[first,last],[last,first]]) {
      const { route } = joinGraphTransfers(...pair);
      assert.deepEqual(route.hops.map(h=>[h.from,h.to,h.txId,h.units]), [
        ['start','via',a.txId,asset==='BTC'?'123456789':a.amountUnits], ['via','end',b.txId,'7'],
      ]);
    }
    assert.equal(joinGraphTransfers(first, graphTransferLeg(next,{...b,timestamp:100})).error,'time');
    assert.equal(joinGraphTransfers(first, graphTransferLeg(next,{...b,txId:a.txId.toUpperCase()})).error,'hash');
    assert.equal(joinGraphTransfers(first, graphTransferLeg({...next,asset:asset==='BTC'?'USDT':'BTC'},b)).error,'asset');
    for (const wrong of [{...next,target:'a:start'}, {...next,source:'a:other'}]) {
      assert.equal(joinGraphTransfers(first, graphTransferLeg(wrong,b)).error,'direction');
    }
    for (const invalid of [{...a,txId:'missing'}, {...a,timestamp:0}, {...a,amount:0,amountUnits:'0'}]) {
      assert.equal(graphTransferLeg(edge,invalid),undefined);
    }
    assert.equal(graphTransferLeg({...edge,target:'entity:via'},a),undefined);
  }
});

test('exposure rings close at the exact category boundary, count shared hashes once and preserve missing volume', () => {
  for (const asset of ['BTC', 'USDT']) {
    const link = (peer,units,hash,when) => ({peer:'a:'+peer,direction:'in',edge:{asset,volumeUnits:units,
      transactions:[{txId:hash,timestamp:when}]}});
    const links=[link('labeled','20000000000000001','ABC',2000), link('plain','40000000000000002','abc',2000),
      link('plain','1','second',3000)];
    const observations=['ofac','service'].map(category=>({address:'labeled',category}));
    const [assetGroup]=peers.directCounterpartyGroups(links,'in',observations);
    const ring=peers.exposureBreakdown(assetGroup);
    assert.deepEqual(ring.segments.map(s=>s.key),['ofac+service','unknown']);
    assert.deepEqual([ring.hashes,ring.first,ring.last],[2,2000,3000]);
    assert.deepEqual([ring.segments[0].start,ring.segments[1].end],[0,360]);
    assert.equal(ring.segments[0].end,ring.segments[1].start);
    assert.equal(ring.labeledEnd,ring.segments[1].start);
    assert.ok(Math.abs(ring.labeledEnd-120)<0.00001);
    for (const units of [undefined,'0']) {
      const [legacy]=peers.directCounterpartyGroups([link('plain',units,'legacy',0)],'in',[]);
      const noVolume=peers.exposureBreakdown(legacy);
      assert.equal(noVolume.first,undefined);assert.equal(noVolume.last,undefined);
      assert.equal(noVolume.segments[0].end,0);assert.equal(noVolume.hashes,1);
    }
  }
});

test('bulk connection visibility uses peer evidence, preserves protected paths and never hides part of an oversized group', () => {
  const {nodeConnectionGroups,changeHiddenConnections} = load('src/lib/cases/connection-groups.ts',{
    '../risk/graph':graph,'../risk/graph-counterparties':peers,
    './connection-colors':load('src/lib/cases/connection-colors.ts',{'@/lib/zod':load('src/lib/zod.ts',{zod:require('zod')})}),
  });
  for(const asset of ['USDT','BTC']) {
    const edge=(id,source,target)=>({id,source:'a:'+source,target:'a:'+target,kind:'transfer',asset});
    const forward=edge('first','root','named'),reverse=edge('reverse','named','root'),other=edge('plain','root','unknown');
    const self=edge('self','root','root'), protectedEdge=edge('p','root','protected');
    const key=e=>[asset,e.source,e.target].join('|');
    const alreadyHidden=key(edge('h','else','root'));
    const hidden=new Set([alreadyHidden]);
    const groups=nodeConnectionGroups('a:root',[forward,{...forward,id:'same-key'},reverse,other,self,protectedEdge,
      edge('unrelated','named','unknown'),edge('h','else','root'),{...other,kind:'owner'}],new Map(),
      [{address:'named',category:'ofac'},{address:'named',category:'service'},{address:'root',category:'ofac'}],
      {'a:unknown':{label:'My note'}},new Set(['p']),hidden);
    assert.deepEqual([...groups.get('all')],[key(forward),key(reverse),key(other),key(self)]);
    assert.deepEqual([...groups.get('named')],[key(forward),key(reverse),key(other)]);
    assert.deepEqual([...groups.get('unknown')],[key(other)]);
    assert.deepEqual([...groups.get('ofac')],[key(forward),key(reverse)]);
    assert.deepEqual([...groups.get('service')],[key(forward),key(reverse)]);
    const pick=[alreadyHidden,...groups.get('ofac')];
    assert.equal(changeHiddenConnections(hidden,pick,true,2),undefined);
    const applied=changeHiddenConnections(hidden,pick,true,3);
    assert.deepEqual(applied.changed,[key(forward),key(reverse)]);
    const restored=changeHiddenConnections(applied.keys,applied.changed,false,3);
    assert.deepEqual([...restored.keys],[alreadyHidden]);assert.deepEqual([...hidden],[alreadyHidden]);
  }
});

test('graph alert hashes match all visible transfers for the monitored address on its chain', () => {
  const hash = 'ab'.repeat(32);
  const node = 'a:observed';
  for (const [chain, asset, otherAsset] of [['bitcoin', 'BTC', 'USDT'], ['tron', 'USDT', 'BTC']]) {
    const out = { id: 'out', kind: 'transfer', source: node, target: 'a:peer1', asset, transactions: [{ txId: hash }] };
    const incoming = { ...out, id: 'in', source: 'a:peer2', target: node, transactions: [{ txId: hash.toUpperCase() }] };
    const unrelated = { ...out, id: 'other', source: 'a:elsewhere' };
    const links = [out, incoming, unrelated, { ...out, id: 'wrong-chain', asset: otherAsset },
      { ...out, id: 'ownership', kind: 'owner' }, { ...out, id: 'aggregate', transactions: undefined }];
    const absent = 'f'.repeat(64);
    const matches = graph.graphAlertTransfers(links, 'observed', chain, [hash.toUpperCase(), absent]);
    assert.deepEqual([...matches.get(hash).values()], [{ edge: out, txId: hash }, { edge: incoming, txId: hash.toUpperCase() }]);
    assert.equal(matches.get(absent).size, 0);
    assert.equal(graph.graphAlertTransfers([out], 'observed', chain, [hash]).get(hash).size, 1);
  }
});

test('node distinguishes network transaction hashes from indexed USDT events and incomplete legacy evidence', () => {
  const base = { kind: 'transfer', source: 'me', target: 'other' };
  const tx = { txId: 'AB', indexedEvents: [{ index: 0 }, { index: 1 }] };
  const result = graph.graphNodeTransfers('me', [
    { ...base, asset: 'USDT', transactions: [tx, tx, { txId: 'CD', eventCount: 3 }] },
    { ...base, asset: 'TRX', transactions: [{ txId: 'ab' }] },
    { ...base, asset: 'BTC', transactions: [{ txId: 'ab' }] },
  ]);
  assert.deepEqual([result.hashes, result.indexedEvents, result.unindexedHashes], [3, 2, 1]);
});

test('saved coverage separates empty history, missing source metadata and receipt reconciliation from execution', () => {
  const i18n = load('src/lib/i18n/index.ts', { './ru':load('src/lib/i18n/ru.ts'), './en':load('src/lib/i18n/en.ts') });
  const { qualityLines } = load('src/lib/risk/check-quality.ts', { '../i18n':i18n });
  assert.equal(i18n.sourceDisplayName('onchain','bitcoin','en'),'Bitcoin transaction history');
  assert.equal(i18n.sourceDisplayName('onchain','bitcoin','ru'),'История транзакций Bitcoin');
  assert.match(i18n.sourceDisplayName('onchain','tron','en'),/TronGrid/);
  const quality = graph.savedQuality({ complete: false, sources: [{ id: 'opensanctions', status: 'error' }],
    facts: { transfersAnalyzed: 0, historyStatus: 'checked' } });
  const lines = qualityLines(quality, 'tron', { results: [{ status: 'matched' }, { status: 'unavailable' }] }, 'en');
  for (const expected of ['Result saved', 'Partial coverage', 'Records in retrieved history · 0', i18n.getDict('en').sourceName.opensanctions + ' · unavailable', 'Receipts matched in batch review · 1 / 2']) assert.ok(lines.includes(expected));
  const failure = qualityLines({ ...quality, history: 'error' }, 'tron', undefined, 'en');
  assert.ok(failure.includes('Transfer history unavailable'));
  assert.ok(!failure.some(line => line.startsWith('Records in retrieved history')));
  const old = qualityLines(undefined, 'bitcoin', undefined, 'en');
  assert.ok(old.includes('Coverage not recorded'));
  assert.ok(old.includes('TRON receipt reconciliation does not apply to BTC'));
});

test('saved coverage names an optional source that was not checked', () => {
  const i18n = load('src/lib/i18n/index.ts', { './ru':load('src/lib/i18n/ru.ts'), './en':load('src/lib/i18n/en.ts') });
  const { qualityLines } = load('src/lib/risk/check-quality.ts', { '../i18n':i18n });
  const quality = { complete: true, sources: [{ id: 'ofac_sdn', status: 'checked' }, { id: 'opensanctions', status: 'unavailable' }] };
  for (const [lang, complete, line] of [['ru', 'Запланированные источники проверены, кроме: ', ' · не проверено'], ['en', 'Configured sources checked, except: ', ' · not checked']]) {
    const name = i18n.sourceDisplayName('opensanctions', 'tron', lang);
    const lines = qualityLines(quality, 'tron', undefined, lang);
    assert.ok(lines.includes(complete + name), lines.join('\n'));
    assert.ok(lines.includes(name + line), lines.join('\n'));
    assert.ok(!lines.some(row => /недоступно|unavailable/.test(row)), lines.join('\n'));
  }
  const all = qualityLines({ complete: true, sources: [{ id: 'ofac_sdn', status: 'checked' }] }, 'tron', undefined, 'en');
  assert.ok(all.includes('Configured sources checked'));
});

test('addresses with matching prefixes and suffixes keep distinct canvas captions', () => {
  const { uniqueAddressLabels } = load('src/lib/cases/graph-label-spacing.ts');
  const first = 'TPxck11111111111112222222222QAvx3';
  const second = first.replace('12','42');
  const labels = uniqueAddressLabels([first,second,first,'T987654321099988877766655544433322']);
  assert.equal(labels.size,3);
  assert.notEqual(labels.get(first),labels.get(second));
  assert.equal(labels.get('T987654321099988877766655544433322'),'T9876…33322');
});

test('funds flow selects each direction independently, keeps connected branches and never combines native units with USDT', () => {
  const { graphFlowPreview } = load('src/lib/risk/graph-flow-preview.ts', { './graph-transfer-filter': transferFilters });
  const edge = (source, target, volumeUnits, asset = 'USDT') => ({ source, target, asset, volumeUnits, kind: 'transfer' });
  const nodes = ['root', 'sender', 'recipient', 'small', 'native', 'branch', 'leaf'].map(id =>
    ({ id, type: id === 'root' ? 'address' : 'wallet' }));
  const edges = [
    edge('sender', 'root', '9007199254740994'), edge('root', 'sender', '20'),
    edge('root', 'recipient', '100'), edge('small', 'root', '9007199254740993'),
    edge('native', 'root', '9999999999999999999', 'TRX'), edge('branch', 'root', '1'), edge('branch', 'leaf', '1'),
  ];
  const flow = graphFlowPreview({ nodes, edges });
  assert.deepEqual([...flow.hidden].sort(), ['native', 'small']);
  assert.ok(flow.left.has('sender'));
  assert.ok(!flow.left.has('recipient'));
  assert.equal(graphFlowPreview({ nodes: [...nodes, { id: 'other', type: 'address' }], edges }), undefined);
});
