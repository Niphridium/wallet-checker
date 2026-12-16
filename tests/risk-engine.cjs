/* CommonJS is required by this isolated TypeScript fixture loader. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
function load(file, resolve) {
 const fixtureModule = { exports: {} };
 const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
 new Function('require', 'module', 'exports', code)(resolve, fixtureModule, fixtureModule.exports);
 return fixtureModule.exports;
}
const usdt = load('src/lib/risk/usdt.ts', require);
const withUsdt = name => name === './usdt' || name === '../risk/usdt' ? usdt : require(name);
const heuristics = load('src/lib/risk/heuristics.ts', withUsdt);
const graphDeps = { './heuristics': heuristics, './graph-transfer-filter': load('src/lib/risk/graph-transfer-filter.ts', withUsdt) };
const graphLib = load('src/lib/risk/graph.ts', name => graphDeps[name] ?? withUsdt(name));
const tronFormat = load('src/lib/chains/tron.ts', require);
const outbound = load('src/lib/outbound.ts', name => name === 'server-only' ? {} : require(name));
/**
 * The shared TronGrid queue as core_source_slot and core_source_hold keep it (tests/core-budget.cjs runs the SQL), in
 * memory: one queue per client, as one database serves every instance.
 */
function memoryPace() {
 let next = 0, heldUntil = 0;
 return {
  sourceSlot: async (source, gap, maxWait) => {
   const now = Date.now(), start = Math.max(now, next, heldUntil);
   if (start - now > maxWait) return null;
   next = start + gap;
   return start - now;
  },
  sourceHold: async (source, ms) => {
   if (ms > 0) heldUntil = Math.max(heldUntil, Date.now() + Math.min(ms, 300_000));
   return Math.max(0, Math.ceil(heldUntil - Date.now()));
  },
 };
}
const tronClient = () => {
 const pace = memoryPace();
 return load('src/lib/tron/client.ts', name => name === 'server-only' ? {} : name === '@/lib/chains/tron' ? tronFormat : name === '@/lib/outbound' ? outbound : name === '@/shared/budget/pace' ? pace : withUsdt(name));
};
/** Loads a source module with its real dependencies (one module graph per call). */
function srcModule(file) {
 const root = path.join(__dirname, '..');
 const modules = new Map();
 const resolve = target => {
  const found = [target, target + '.ts', target + '.tsx', path.join(target, 'index.ts')].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
  if (!found) throw Error(target);
  if (!modules.has(found)) modules.set(found, load(path.relative(root, found), name => {
   if (name === 'server-only') return {};
   if (name.startsWith('@/')) return resolve(path.join(root, 'src', name.slice(2)));
   if (name.startsWith('.')) return resolve(path.resolve(path.dirname(found), name));
   return require(name);
  }));
  return modules.get(found);
 };
 return resolve(path.join(root, 'src', file));
}
function engine(opts = {}) {
 const reject = async () => { throw Error('fixture outage'); };
 // A string option fails with that provider message; true keeps the generic outage.
 const failure = option => typeof option === 'string' ? async () => { throw Error(option); } : reject;
 return load('src/lib/risk/engine.ts', name => {
  if (name === 'server-only') return {};
  if (name === './scoring') return load('src/lib/risk/scoring.ts',require);
  if (name === './evidence') return load('src/lib/risk/evidence.ts',require);
  if (name === './source-errors') return load('src/lib/risk/source-errors.ts',require);
  if (name === './usdt') return usdt;
  if (name === '@/lib/tron/transfer-index') return { readTronTransferIndex: opts.readTronTransferIndex ?? (async () => undefined) };
  if (name === './bitcoin-engine') return {buildBitcoinReport:opts.bitcoin ?? (async()=>{throw Error('Unexpected Bitcoin fixture');})};
  if (name === '@/lib/sources/services') return { SERVICE_META: {count: 1, importedAt:'2026-10-11'}, serviceLookup: a => (opts.service && a === 'target') || (opts.serviceParty && a === 'party0') ? ['Fixture service'] : [] };
  if (name === '@/lib/risk/heuristics') return heuristics;
   if (name === '@/lib/ofac/runtime') return { currentOfac: async () => ({ available:!opts.ofacStale, publishDate:'2026-10-09', count:341, lookup:a => (opts.sanctioned && a === 'target') || (opts.sanctionParty && a === 'party0') ? {name:'Fixture',uid:1,programs:[]} : undefined }) };
  if (name === '@/lib/sources/ofac') return { OFAC_META: { publishDate: '2026-10-09', tronAddressCount: 341 }, ofacLookup: a => opts.sanctioned && a === 'target' ? { name: 'Fixture', uid: 1, programs: [] } : undefined };
  if (name === '@/lib/tron/client') return {getNativeTrxHistory: async () => ({status:'checked',scanned:0,hasMore:false,transfers:[]}), ...(opts.tronClient ?? {
   USDT_CONTRACT: 'contract',
   getAccount: opts.outage ? reject : opts.accountError ? failure(opts.accountError) : async () => ({ exists: true, createTime: opts.noCreateTime ? undefined : opts.createTime ?? Date.now() - 100 * 86400000, trxBalance: 1 }),
   getUsdtBalance: opts.outage ? reject : opts.balanceError ? failure(opts.balanceError) : async () => 100,
   getUsdtTransfers: opts.historyError ? async () => { throw Error(opts.historyError); } : opts.outage ? reject : async () => ({
    transfers: opts.transfers ?? Array.from({ length: opts.parties ?? 1 }, (_, i) => ({ txId: `tx${i}`, from: `party${i}`, to: 'target', amount: opts.amount ?? 100, timestamp: opts.transferTime ?? Date.now() })),
    truncated: opts.truncated ?? false, conflicts: opts.conflicts,
   }),
   isUsdtBlacklisted: opts.outage ? reject : async a => { if (opts.partyError && a !== 'target') return failure(opts.partyError)(); return (opts.frozen && a === 'target') || (opts.frozenParty && a === 'party0'); },
  })};
  throw Error(name);
 });
}
test('provider outage is insufficient, activation unknown', async () => {
 const r = await engine({ outage: true }).buildReport('target');
 assert.equal(r.complete, false); assert.equal(r.verdict, 'insufficient'); assert.equal(r.facts.activated, undefined);
});

test('graph history takes the first TronGrid slot and retries a failed history while caching a checked empty window', async () => {
 const calls = [];
 let outage = true;
 const app = engine({tronClient: {
   isUsdtBlacklisted: async () => { calls.push('freeze'); return false; },
   getAccount: async () => { calls.push('account'); return {exists:true}; },
   getUsdtBalance: async () => { calls.push('balance'); return 0; },
   getUsdtTransfers: async () => {
     calls.push('history');
     if (outage) throw Error('TronGrid 503 /history');
     return {transfers: [], truncated:false};
   }
 }});
 const first = app.buildReport('target');
 assert.equal(first, app.buildReport('target'));
 assert.equal((await first).facts.historyStatus, 'error');
 assert.equal(calls[0], 'history');
 outage = false;
 const second = await app.buildReport('target');
 assert.equal(second.facts.historyStatus, 'checked');
 assert.equal(await app.buildReport('target'), second);
 assert.equal(calls.filter(call => call === 'history').length, 2);
});

test('a failed or truncated 90-day refresh keeps the last graph and the original update time', async t => {
 const account = 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
 const peer = 'TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
 const env = process.env.TRON_INDEX_ADDRESSES;
 process.env.TRON_INDEX_ADDRESSES = account;
 t.after(() => {
  if (env === undefined) delete process.env.TRON_INDEX_ADDRESSES;
  else process.env.TRON_INDEX_ADDRESSES = env;
 });
 const now = Date.parse('2026-11-30T06:00:00Z');
 const updated = '2026-11-30T06:00:03.000Z';
 const tx = { txId: 'a'.repeat(64), from: account, to: peer, amount: 7.000001, amountUnits: '7000001', timestamp: now - 1000 };
 let snapshot;
 let state = 'success';
 let writes = 0;
 const index = load('src/lib/tron/transfer-index.ts', name => {
  if (name === 'server-only') return {};
  if (name === '@/lib/chains/tron') return load('src/lib/chains/tron.ts', require);
  if (name === './client') return {getUsdtTransfers: async (address, max, range) => {
   assert.equal(address, account);
   assert.equal(max, 2000);
   assert.equal(range.to - range.from, 90 * 86_400_000);
   assert.ok(range.signal);
   if (state === 'outage') throw Error('TronGrid unavailable');
   return { transfers: state === 'success' ? [tx] : [], truncated: state === 'truncated', conflicts: state === 'disputed' ? [{txId:tx.txId}] : undefined };
  }};
  if (name === '@/lib/storage/server') return {
   storageConfigured: () => true,
   storageClient: () => ({
    rpc: async (operation, params) => {
     assert.equal(operation, 'publish_tron_transfer_index');
     writes++;
     snapshot = { window_start_ms: params.p_window_start_ms, window_end_ms: params.p_window_end_ms,
      transfers: params.p_transfers, updated_at: updated };
     return { data: true };
    },
    from: table => {
     assert.equal(table, 'wallet_tron_transfer_index');
     return { select: () => ({ eq: (column, address) => {
      assert.equal(column, 'address');
      return { maybeSingle: async () => ({ data: address === account ? snapshot : null }) };
     } }) };
    },
   }),
  };
  throw Error(name);
 });
 assert.equal((await index.refreshTronTransferIndex(now)).updated, 1);
 state = 'truncated';
 assert.equal((await index.refreshTronTransferIndex(now + 300_000)).incomplete, 1);
 state = 'disputed';
 assert.equal((await index.refreshTronTransferIndex(now + 400_000)).incomplete, 1);
 state = 'outage';
 assert.equal((await index.refreshTronTransferIndex(now + 600_000)).failed, 1);
 assert.equal(writes, 1);
 const risk = engine({ outage: true, readTronTransferIndex: index.readTronTransferIndex });
 const report = await risk.buildReport(account);
 assert.equal(report.complete, false);
 assert.equal(report.facts.historyStatus, 'checked');
 assert.deepEqual(report.facts.indexedHistory, { windowStart: now - 90 * 86_400_000, windowEnd: now, updatedAt: updated });
 const graph = graphLib.buildGraph(report);
 const edge = graph.edges.find(edge => edge.kind === 'transfer');
 assert.equal(edge.transactions[0].amountUnits, '7000001');
 assert.equal(edge.checkedAt, updated);
 assert.deepEqual(graph.indexedHistory, [{ address: account, updatedAt: updated }]);
 assert.equal((await risk.buildDeepReport(account, 'tron', () => {})).facts.indexedHistory.updatedAt, updated);
 assert.equal((await risk.buildReport(peer)).facts.historyStatus, 'error');
 assert.equal((await risk.buildReport(account, {monitoring:true})).facts.historyStatus, 'error');
});
test('counterparty errors are visible and invalidate clean verdict', async () => {
 const r = await engine({ partyError: true }).buildReport('target');
 assert.equal(r.verdict, 'insufficient'); assert.equal(r.counterparties[0].blacklistStatus, 'error');
 assert.equal(r.sources.find(s => s.id === 'tether_blacklist').status, 'error');
});
test('balance failure is incomplete', async () => {
 const r = await engine({balanceError: true}).buildReport('target'); assert.equal(r.verdict, 'insufficient');
});
test('TRON monitoring uses OFAC, on-chain history and Tether without sharing the regular report cache', async () => {
 const {buildReport} = engine({service:true});
 const full = await buildReport('target');
 const monitor = await buildReport('target', {monitoring:true});
 assert.deepEqual(full.sources.map(s=>s.id).sort(), ['ofac_sdn','onchain','services','tether_blacklist']);
 assert.equal(full.flags.some(f=>f.code==='SERVICE_MATCH'), true);
 assert.equal(monitor.complete, true);
 assert.equal(monitor.coverage, 'monitoring_ofac_onchain');
 assert.deepEqual(monitor.sources.map(s=>s.id).sort(), ['ofac_sdn','onchain','tether_blacklist']);
 assert.equal(monitor.flags.some(f=>f.code==='SERVICE_MATCH'), false);
 assert.equal(await buildReport('target'), full);
 const failure = await engine({outage:true}).buildReport('target',{monitoring:true});
 assert.equal(failure.complete, false);
});
test('confirmed sanctions and frozen findings survive provider failures', async () => {
 const r = await engine({ sanctioned: true, outage: true }).buildReport('target');
 assert.equal(r.verdict, 'sanctioned'); assert.equal(r.level, 'high'); assert.equal(r.complete, false);
 const f = await engine({ frozen: true, partyError: true }).buildReport('target'); assert.equal(f.verdict, 'frozen');
});
test('successful scope distinguishes unselected counterparties', async () => {
 const r = await engine({parties: 12}).buildReport('target'); assert.equal(r.complete, true); assert.equal(r.verdict, 'clean');
 const note = r.sources.find(s => s.id === 'tether_blacklist').note;
 assert.equal(note.checked, note.attempted); assert.equal(note.total, 12);
 assert.equal(r.counterparties.at(-1).blacklistStatus, 'not_checked');
});


test('RU/EN PDF renders incomplete report with visible counterparty errors', async () => {
 const renderer = await import('@react-pdf/renderer');
 const modules = new Map();
 function source(file) {
  const options = [file, file + '.ts', file + '.tsx', path.join(file, 'index.ts')];
  const target = options.find(f => fs.existsSync(f) && fs.statSync(f).isFile());
  if (!target) throw Error(file);
  if (modules.has(target)) return modules.get(target);
  const value = load(path.relative(path.join(__dirname, '..'), target), name => {
   if (name === '@react-pdf/renderer') return renderer;
   if (name.startsWith('@/')) return source(path.join(__dirname, '..', 'src', name.slice(2)));
   if (name.startsWith('.')) return source(path.resolve(path.dirname(target), name));
   return require(name);
  });
  modules.set(target, value); return value;
 }
 const {ReportDocument} = source(path.join(__dirname, '..', 'src/lib/pdf/ReportDocument.tsx'));
 const r = await engine({partyError: true}).buildReport('target');
 const missingHistory = await engine({outage: true}).buildReport('target');
 const supportedFinding = await engine({sanctionParty: true}).buildReport('target');
 const historical = { ...supportedFinding, methodologyVersion: 'tron-v1', flags: [{ code: 'SERVICE_MATCH', source: 'services', severity: 'high', params: { name: 'Fixture service' } }] };
 for (const lang of ['ru', 'en']) {
  const meta = { reportHash:'fixture', onlineUrl:'https://example.com/report/fixture' };
  const document = ReportDocument({ report:r, lang, meta });
  const text = JSON.stringify(document);
  assert.ok(text.includes(lang === 'ru' ? 'Недостаточно данных' : 'Insufficient data'));
  assert.ok(text.includes(lang === 'ru' ? 'Tether: ошибка проверки' : 'Tether: check failed'));
  const missingText = JSON.stringify(ReportDocument({ report: missingHistory, lang, meta }));
  assert.ok(missingText.includes(lang === 'ru' ? 'История USDT недоступна.' : 'USDT history is unavailable.'));
  assert.ok(!missingText.includes(lang === 'ru' ? 'У адреса нет переводов USDT.' : 'The address has no USDT transfers.'));
  const withEvidence = ReportDocument({ report: supportedFinding, lang, meta });
  const withEvidenceText = JSON.stringify(withEvidence);
  assert.ok(withEvidenceText.includes('tron-v2'));
  const evidenceBytes = await renderer.renderToBuffer(withEvidence);
  assert.equal(evidenceBytes.subarray(0, 5).toString(), '%PDF-');
  assert.ok(evidenceBytes.includes('https://tronscan.org/#/transaction/tx0'));
  assert.ok(evidenceBytes.includes('https://sanctionssearch.ofac.treas.gov/'));
  const oldText = JSON.stringify(ReportDocument({ report: historical, lang, meta }));
  assert.ok(oldText.includes('tron-v1'));
  assert.ok(oldText.includes(lang === 'ru' ? 'Метка адреса давала 90 баллов' : 'An address label carried 90 points'));
  const buffer = await renderer.renderToBuffer(document);
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-'); assert.ok(buffer.length > 5000);
  fs.writeFileSync(path.join(require('node:os').tmpdir(), `wallet-checker-incomplete-${lang}.pdf`), buffer);
 }
});
test('TronGrid Approval events are not counted as USDT transfers', async () => {
 const client = tronClient();
 const realFetch = global.fetch;
 const row = (type, value) => ({ transaction_id: 'a'.repeat(64), type, from: 'party', to: 'target', value, block_timestamp: 1 });
 global.fetch = async () => new Response(JSON.stringify({ data: [row('Transfer', '5000000'), row('Approval', (2n ** 256n - 1n).toString())], meta: {} }));
 try {
  const { transfers, truncated } = await client.getUsdtTransfers('target');
  assert.deepEqual(transfers.map(t => [t.txId, t.amount]), [['a'.repeat(64), 5]]);
  assert.equal(truncated, false);
 } finally { global.fetch = realFetch; }
});

test('TronGrid HTTP 200 failure makes a report incomplete and differs from empty history', async t => {
 const client = () => tronClient();
 // Public USDT contract used only as a checksum-valid fixture address.
 const address = client().USDT_CONTRACT;
 let history = { success: false, error: 'fixture outage', data: [] };
 t.mock.method(global, 'fetch', async url => {
  if (url.includes('/transactions/trc20')) return Response.json(history);
  if (url.includes('/v1/accounts/')) return Response.json({ success: true, data: [] });
  return Response.json({ result: { result: true }, constant_result: ['0'] });
 });
 const failed = await engine({ tronClient: client() }).buildReport(address);
 assert.equal(failed.verdict, 'insufficient');
 assert.equal(failed.complete, false);
 assert.equal(failed.facts.historyStatus, 'error');
 assert.deepEqual(failed.sources.find(s => s.id === 'onchain').note, { kind: 'error', parts: [{ part: 'history', reason: 'invalid_response' }] });

 history = { success: true, data: [] };
 const empty = await engine({ tronClient: client() }).buildReport(address);
 assert.equal(empty.complete, true);
 assert.equal(empty.verdict, 'unused');
 assert.equal(empty.facts.historyStatus, 'checked');
 assert.equal(empty.facts.windowTruncated, false);

 const ru = load('src/lib/i18n/ru.ts', require).ru;
 const en = load('src/lib/i18n/en.ts', require).en;
 const { historyWindowText } = load('src/lib/i18n/report.ts', name => {
  if (name === '@/lib/i18n') return { getDict: lang => lang === 'ru' ? ru : en };
  if (name === '@/lib/risk/evidence') return load('src/lib/risk/evidence.ts', require);
  if (name === '@/lib/risk/source-errors') return load('src/lib/risk/source-errors.ts', require);
  return require(name);
 });
 assert.match(historyWindowText(failed, 'ru'), /недоступна/);
 assert.match(historyWindowText(failed, 'en'), /unavailable/);
 assert.match(historyWindowText(empty, 'ru'), /нет переводов/);
 assert.match(historyWindowText({ ...empty, facts: { ...empty.facts, windowTruncated: true } }, 'en'), /coverage is limited/);
});

test('TronGrid rejects malformed responses and a failed second history page', async t => {
 const client = tronClient();
 let pages = [];
 t.mock.method(global, 'fetch', async () => Response.json(pages.shift()));
 pages = [{ success: false, data: [] }, { success: true }, { success: true, data: [{}] }];
 for (let i = 0; i < 3; i++) {
  await assert.rejects(client.getAccount(client.USDT_CONTRACT), /Invalid TronGrid account response/);
 }
 pages = [{ data: [{ address: '41A614F803B6FD780986A42C78EC9C7F77E6DED13C' }] }];
 assert.deepEqual(await client.getAccount(client.USDT_CONTRACT), {
  exists: true, createTime: undefined, latestOperationTime: undefined, trxBalance: 0,
 });
 const event = { transaction_id: 'b'.repeat(64), type: 'Transfer', from: 'party', to: 'target', value: '0', block_timestamp: 1 };
 pages = [{ data: [{ ...event, value: '1e5' }] }];
 await assert.rejects(client.getUsdtTransfers('target'), /Invalid TronGrid transfer event/);
 pages = [{ data: [event], meta: { fingerprint: 'next' } }, { success: false }];
 await assert.rejects(client.getUsdtTransfers('target'), /Invalid TronGrid transfer page/);
 pages = [{ constant_result: ['2'] }, { result: { result: false }, constant_result: ['0'] }];
 await assert.rejects(client.isUsdtBlacklisted(client.USDT_CONTRACT), /Invalid USDT blacklist result/);
 await assert.rejects(client.getUsdtBalance(client.USDT_CONTRACT), /invalid contract response/);
});

test('TronGrid rejects repeated cursors and bounds pagination even with only Approval events', async t => {
 const newClient = () => tronClient();
 const cursors = [];
 let repeat = true;
 t.mock.method(global, 'fetch', async url => {
  const query = new URL(url).searchParams;
  assert.equal(query.get('only_confirmed'), 'true');
  assert.equal(query.get('limit'), '200');
  cursors.push(query.get('fingerprint'));
  return Response.json({ data: [{ type: 'Approval' }], meta: { fingerprint: repeat ? '1' : String(cursors.length) } });
 });
 await assert.rejects(newClient().getUsdtTransfers('target'), /Invalid TronGrid transfer pagination/);
 assert.deepEqual(cursors, [null, '1']);
 repeat = false;
 cursors.length = 0;
 assert.deepEqual(await newClient().getUsdtTransfers('target'), { transfers: [], truncated: true });
 assert.deepEqual(cursors, [null, '1', '2', '3', '4']);
});

test('TronGrid marks a transfer limit only when it excludes history', async t => {
 const client = tronClient();
 const event = { transaction_id: 'c'.repeat(64), type: 'Transfer', from: 'party', to: 'target', value: '0', block_timestamp: 1 };
 let data = [event];
 t.mock.method(global, 'fetch', async () => Response.json({ data }));
 const exact = await client.getUsdtTransfers('target', 1);
 assert.equal(exact.truncated, false);
 assert.equal(exact.transfers[0].amount, 0);
 data = [event, { ...event, transaction_id: 'd'.repeat(64) }];
 const capped = await client.getUsdtTransfers('target', 1);
 assert.equal(capped.transfers.length, 1);
 assert.equal(capped.truncated, true);
});

test('TronGrid uses a fixed range on every index page and rejects out-of-window data', async t => {
 const client = tronClient();
 const to = Date.parse('2026-11-30T06:00:00Z');
 const from = to - 90 * 86_400_000;
 let outside = false;
 const cursors = [];
 t.mock.method(global, 'fetch', async url => {
  const query = new URL(url).searchParams;
  assert.equal(query.get('min_timestamp'), String(from));
  assert.equal(query.get('max_timestamp'), String(to));
  assert.equal(query.get('only_confirmed'), 'true');
  assert.equal(query.get('contract_address'), client.USDT_CONTRACT);
  const cursor = query.get('fingerprint');
  cursors.push(cursor);
  const row = { transaction_id: (cursor ? 'f' : 'e').repeat(64), from: 'party', to: 'target',
    type: 'Transfer', value: '123', block_timestamp: outside ? from - 1 : cursor ? from : to };
  return Response.json({ data: [row], ...(cursor ? {} : { meta: { fingerprint: 'next' } }) });
 });
 const indexed = await client.getUsdtTransfers('target', 2000, { from, to });
 assert.deepEqual(cursors, [null,'next']);
 assert.deepEqual(indexed.transfers.map(tx => tx.timestamp), [to,from]);
 assert.equal(indexed.truncated, false);
 outside = true;
 await assert.rejects(client.getUsdtTransfers('target', 2000, { from, to }), /outside the index window/);
});

test('TRON excludes a disputed indexed event across pages while retaining observations and other transfers', async t => {
 const client = tronClient(), hash = 'e'.repeat(64);
 const row = { transaction_id: hash, from: 'party', to: 'target', type: 'Transfer', value: '1000000', block_timestamp: 10, event_index: 1 };
 const changed = { ...row, value: '3000000' };
 t.mock.method(global, 'fetch', async url => Response.json(new URL(url).searchParams.has('fingerprint')
   ? { data: [changed, changed, row, { ...row, event_index: 2 }] }
   : { data: [row], meta: {fingerprint:'page2'} }));
 const pages = [];
 const result = await client.getUsdtTransfers('target',400,undefined,async (_,rows)=>pages.push(rows.map(x=>x.eventIndex)));
 assert.deepEqual(pages, [[1],[2]]);
 assert.deepEqual(result.transfers.map(x=>x.eventIndex),[2]);
 assert.equal(result.conflicts.length,1);assert.equal(result.conflicts[0].eventIndex,1);
 assert.deepEqual(result.conflicts[0].observations.map(x=>x.amountUnits),['1000000','3000000']);
 const report = await engine(result).buildReport('target');
 assert.deepEqual(report.tronTransferConflicts,result.conflicts);
 assert.equal(report.facts.usdtIn,1);assert.equal(report.complete,false);
 assert.deepEqual(report.sources.find(s=>s.id==='onchain').note,{kind:'transfer_conflicts',excluded:1,retained:1});
 assert.deepEqual(report.evidence.map(x=>x.eventIndex),[2]);
 assert.equal(graphLib.buildGraph(report).edges.find(edge=>edge.kind==='transfer').volume,1);
});

test('TRON reconciles account and event observations including conflicts listed before a matching log', async t => {
 const client = tronClient(), hash = 'b'.repeat(64);
 const row = {transaction_id:hash,type:'Transfer',from:'peer',to:'target',value:'2000000',block_timestamp:10};
 const log=(index,value)=>({transaction_id:hash,event_index:index,event_name:'Transfer',contract_address:client.USDT_CONTRACT,result:{from:'peer',to:'target',value}});
 t.mock.method(global,'fetch', async url=>Response.json(new URL(url).pathname.endsWith('/events')
   ? {success:true,data:[log(4,'8000000'),log(4,'2000000'),log(4,'8000000'),log(7,'9000000')]}
   : {data:[{...row,event_index:4},{...row,value:'9000000'}]}));
 const result=await client.getUsdtTransfers('target');
 assert.deepEqual(result.transfers.map(x=>[x.eventIndex,x.amountUnits]),[[7,'9000000']]);
 assert.deepEqual(result.conflicts.map(x=>[x.txId,x.eventIndex]),[[hash,4]]);
 assert.deepEqual(result.conflicts[0].observations.map(x=>[x.source,x.amountUnits]),[
   ['account_history','2000000'],['transaction_events','8000000'],['transaction_events','2000000']]);
});

test('TRON reconciles identical transfer rows with indexed events and preserves exact USDT units', async t => {
 const client = tronClient();
 const hash = 'e'.repeat(64);
 const value = '9007199254740993';
 const row = { transaction_id: hash, from: 'party', to: 'target', type: 'Transfer', value, block_timestamp: 10 };
 const calls = [];
 t.mock.method(global, 'fetch', async url => {
  const parsed = new URL(url);
  calls.push(parsed.pathname);
  if (parsed.pathname.endsWith('/events')) {
   const log = index => ({ transaction_id: hash, contract_address: client.USDT_CONTRACT, event_name: 'Transfer',
    event_index: String(index), result: { from: 'party', to: 'target', value } });
   return Response.json({ success: true, data: [log(2), log(2), log(5), { ...log(1), contract_address: 'another-contract' }] });
  }
  const page = parsed.searchParams.has('fingerprint');
  return Response.json(page
   ? { data: [row, { ...row, token_info: { address: 'another-contract' } }] }
   : { data: [row, row], meta: { fingerprint: 'next' } });
 });
 const result = await client.getUsdtTransfers('target');
 assert.equal(result.truncated, false);
 assert.deepEqual(result.transfers.map(({ eventIndex, amountUnits }) => [eventIndex, amountUnits]), [[2, value], [5, value]]);
 assert.equal(calls.filter(path => path.endsWith('/events')).length, 1);
 const report = await engine({ transfers: result.transfers }).buildReport('target');
 assert.equal(report.counterparties[0].txCount, 2);
 assert.deepEqual(report.evidence.map(tx => tx.amountUnits), [value, value]);
 const graph = graphLib.buildGraph(report);
 const [group] = graph.edges.find(edge => edge.kind === 'transfer').transactions;
 assert.equal(group.amountUnits, (BigInt(value) * 2n).toString());
 assert.equal(group.eventCount, 2);
});

test('TRON service labels remain visible and contribute zero to risk', async () => {
 const r = await engine({service: true}).buildReport('target');
 assert.equal(r.verdict, 'service'); assert.equal(r.level, 'low'); assert.equal(r.score, 0);
 assert.equal(r.methodologyVersion, 'tron-v2');
 const graph = graphLib.buildGraph(r);
 assert.equal(graph.nodes[0].label, 'Fixture service');
 const match = r.flags.find(f => f.code === 'SERVICE_MATCH');
 assert.equal(match.params.name, 'Fixture service');
 assert.deepEqual(match.evidence, [{ kind: 'service', address: 'target', labels: ['Fixture service'], importedAt: '2026-10-11' }]);
 assert.ok(!r.flags.some(f => f.code === 'OFAC_SDN_MATCH'));
 const linked = await engine({serviceParty: true}).buildReport('target');
 assert.equal(linked.score, 0); assert.deepEqual(linked.counterparties[0].serviceLabels, ['Fixture service']);
 assert.deepEqual(linked.flags.find(f => f.code === 'SERVICE_COUNTERPARTY').evidence[0], { kind: 'transactions', indexes: [0] });
 const dust = await engine({serviceParty: true, amount:0}).buildReport('target');
 assert.ok(!dust.flags.some(f => f.code === 'SERVICE_COUNTERPARTY'));
});
test('TRON service label cannot mask sanctions, contract freeze or incomplete coverage', async () => {
 const sanctioned = await engine({service: true, sanctioned: true}).buildReport('target');
 assert.equal(sanctioned.verdict, 'sanctioned'); assert.equal(sanctioned.score, 90);
 assert.deepEqual(sanctioned.flags.find(f => f.code === 'OFAC_SDN_MATCH').evidence,
  [{ kind: 'ofac', uid: 1, address: 'target', publishDate: '2026-10-09' }]);
 const counterparty = await engine({service: true, sanctionParty: true, parties: 2}).buildReport('target');
 assert.equal(counterparty.verdict, 'high'); assert.equal(counterparty.score, 90);
 const proof = counterparty.flags.find(f => f.code === 'OFAC_COUNTERPARTY').evidence;
 assert.deepEqual(proof, [{ kind: 'transactions', indexes: [0] }, { kind: 'ofac', uid: 1, address: 'party0', publishDate: '2026-10-09' }]);
 assert.equal(counterparty.evidence[proof[0].indexes[0]].txId, 'tx0');
 const frozen = await engine({service: true, frozen: true, frozenParty: true, parties: 2}).buildReport('target');
 assert.equal(frozen.verdict, 'frozen');
 const freeze = frozen.flags.find(f => f.code === 'USDT_FROZEN').evidence[0];
 assert.equal(freeze.kind, 'tether'); assert.equal(freeze.address, 'target');
 assert.ok(Number.isFinite(Date.parse(freeze.checkedAt)));
 assert.deepEqual(frozen.flags.find(f => f.code === 'FROZEN_COUNTERPARTY').evidence[0], {kind: 'transactions', indexes: [0]});
 const incomplete = await engine({service: true, outage: true}).buildReport('target');
 assert.equal(incomplete.verdict, 'insufficient');
 // An OFAC address gets the same report as before OpenSanctions was removed: OFAC finding, no owner profile from another list.
 const listed = await engine({service: true, sanctioned: true}).buildReport('target');
 assert.equal(listed.verdict, 'sanctioned');
 assert.deepEqual(listed.flags.map(f => f.code).sort(), ['OFAC_SDN_MATCH', 'SERVICE_MATCH']);
 assert.deepEqual(listed.sources.map(s => s.id).sort(), ['ofac_sdn', 'onchain', 'services', 'tether_blacklist']);
 assert.equal('entity' in listed || 'watchlist' in listed, false);
});
test('service search uses only the approved TRON and BTC catalogs', () => {
 const tron = require('../data/service-catalog-tron.json');
 const bitcoin = require('../data/service-catalog-bitcoin.json');
 const services = load('src/lib/sources/services.ts', name => {
   if (name === 'server-only') return {};
   if (name.endsWith('/service-catalog-tron.json')) return tron;
   if (name.endsWith('/service-catalog-bitcoin.json')) return bitcoin;
   throw new Error(`Unexpected source ${name}`);
 });
 assert.equal(services.SERVICE_META.count, Object.keys(tron.addresses).length);
 assert.equal(services.serviceMeta('bitcoin').count, Object.keys(bitcoin.addresses).length);
 assert.deepEqual(services.serviceLookup('not-a-wallet'), []);
 assert.deepEqual(services.serviceLookup('not-a-wallet', 'bitcoin'), []);
});

test('No findings and informational notes score zero; weighted findings retain their score', () => {
 const {scoreFromFlags}=load('src/lib/risk/scoring.ts',require);
 assert.equal(scoreFromFlags([]),0);
 assert.equal(scoreFromFlags([{severity:'info'}]),0);
 assert.equal(scoreFromFlags([{severity:'high'},{severity:'info'}]),90);
 assert.equal(scoreFromFlags([{severity:'medium'},{severity:'low'}]),47);
});

test('Personal blacklist replaces public advice while trusted labels retain it', () => {
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 function render(matches,error=false,anonymous=false){
  let index=0;const states=[matches,error,anonymous];
  const {PersonalMatches}=load('src/components/PersonalMatches.tsx',name=>{
   if(name==='react')return {...React,useEffect:()=>{},useState:()=>[states[index++],()=>{}]};
   if(name==='@/lib/storage/browser'||name==='@/lib/api/client')return {};
   return require(name);
  });
  return renderToStaticMarkup(React.createElement(PersonalMatches,{report:{},signature:'fixture',url:'fixture',publicKey:'fixture',lang:'en'},React.createElement('p',null,'PUBLIC_ADVICE')));
 }
 const blocked=render([{address:'fixture',category:'blacklist',scope:'address',label:'Test'}]);
 assert.match(blocked,/Review the reason before proceeding/);assert.ok(!blocked.includes('PUBLIC_ADVICE'));
 assert.ok(render([{address:'fixture',category:'trusted',scope:'address',label:'Test'}]).includes('PUBLIC_ADVICE'));
 assert.ok(render(null,false,true).includes('PUBLIC_ADVICE'));
 assert.ok(!render(null,true).includes('PUBLIC_ADVICE'));
 assert.ok(!render(null,false,false).includes('PUBLIC_ADVICE'));
});


test('activation date and earliest observed transfer stay distinct even when transfer precedes activation', async () => {
 const createTime=Date.parse('2021-03-05T00:00:00Z'), transferTime=Date.parse('2021-03-04T23:00:00Z');
 const r=await engine({createTime,transferTime}).buildReport('target');
 assert.equal(r.facts.activatedAt,createTime);
 assert.equal(r.facts.firstSeen,transferTime);
 assert.equal(r.facts.windowFrom,transferTime);
 assert.equal(r.facts.lastSeen,transferTime);
});
test('truncated transfer window is not used to infer young address age', async () => {
 const r=await engine({parties:10,truncated:true,noCreateTime:true}).buildReport('target');
 assert.equal(r.facts.windowTruncated,true);
 assert.ok(r.facts.firstSeen);
 assert.ok(!r.flags.some(f=>f.code==='NEW_ADDRESS'||f.code==='YOUNG_ADDRESS'));
});

test('source text keeps snapshot time on cached output and explains low-level warnings in RU/EN', () => {
 const ru=load('src/lib/i18n/ru.ts',require).ru;
 const en=load('src/lib/i18n/en.ts',require).en;
 const dict=lang=>lang==='ru'?ru:en;
 const text=load('src/lib/i18n/report.ts',name=>{
  if(name==='@/lib/i18n') return {getDict:dict};
  if(name==='@/lib/risk/evidence') return load('src/lib/risk/evidence.ts',require);
  if(name==='@/lib/risk/source-errors') return load('src/lib/risk/source-errors.ts',require);
  return require(name);
 });
 const snapshot='2026-10-11T16:00:00.000Z';
 for(const lang of ['ru','en']) {
  const first=text.sourceNoteText({id:'opensanctions',status:'checked',note:{kind:'opensanctions',matched:false}},lang,'tron',snapshot);
  assert.ok(first.includes(snapshot));
  assert.equal(first,text.sourceNoteText({id:'opensanctions',status:'checked',note:{kind:'opensanctions',matched:false}},lang,'tron',snapshot));
  assert.ok(!/just now|проверено сейчас/.test(first));
  assert.match(dict(lang).about.sourceLimits,/90/);
  assert.match(dict(lang).about.sourceLimits,/45/);
  assert.ok(dict(lang).home.levels[0].text.includes(lang==='ru'?'предупреждения':'warnings'));
 }
});

test('deep TRON history reads past the normal 400-transfer cap with a bounded window', async t => {
 const client = tronClient();
 let page = 0;
 t.mock.method(global, 'fetch', async url => {
  const cursor = new URL(url).searchParams.get('fingerprint');
  assert.equal(cursor, page ? `page-${page}` : null);
  const start = page++ * 200;
  return Response.json({
   success: true,
   data: Array.from({ length: 200 }, (_, index) => ({
    transaction_id: (start + index).toString(16).padStart(64, '0'),
    type: 'Transfer', from: 'party', to: 'target', value: '1000000', block_timestamp: 1000000 - start - index,
   })),
   meta: { fingerprint: `page-${page}` },
  });
 });
 const result = await client.getUsdtTransfers('target', 800);
 assert.equal(page, 4);
 assert.equal(result.transfers.length, 800);
 assert.equal(result.truncated, true);
});

test('TRON checkpoints verified transfers before advancing the history cursor', async t => {
 const client = tronClient();
 let pages = 0;
 t.mock.method(global, 'fetch', async () => {
  pages++;
  return Response.json({ success: true, data: [{ transaction_id: 'e'.repeat(64), event_index: 3,
   type: 'Transfer', from: 'party', to: 'target', value: '1000001', block_timestamp: 100000 }],
   meta: { fingerprint: 'more' } });
 });
 await assert.rejects(client.getUsdtTransfers('target', 800, undefined, async (step, rows) => {
  assert.equal(step, 1);
  assert.deepEqual(rows.map(row => [row.amountUnits, row.eventIndex]), [['1000001', 3]]);
  throw new Error('stopped');
 }), /stopped/);
 assert.equal(pages, 1);
});

test('resuming TRON history verifies the frozen window with renewed provider fingerprints', async t => {
 const client = tronClient(), cutoff = 10000;
 let cursor, attempt = 0, changed = false;
 const queries = [];
 t.mock.method(global, 'fetch', async url => {
  const q = new URL(url).searchParams;
  assert.equal(q.get('max_timestamp'), String(cutoff));
  assert.equal(q.get('order_by'), 'block_timestamp,desc');
  const next = q.get('fingerprint');
  if (!next) attempt++;
  else assert.equal(next, 'next-' + attempt);
  queries.push(next);
  return Response.json({ success: true, data: [{
   transaction_id: (next ? 'b' : 'a').repeat(64), type: 'Transfer', event_index: 0,
   from: 'peer', to: 'wallet', value: changed ? '2' : '1', block_timestamp: next ? 998 : 999,
  }], meta: next ? {} : { fingerprint: 'next-' + attempt } });
 });
 await assert.rejects(client.getUsdtTransfers('wallet', 800, undefined, async (step, rows, state) => {
  cursor = state;
  throw new Error('user stopped');
 }, { cutoff }), /user stopped/);
 const continued = await client.getUsdtTransfers('wallet', 800, undefined, async () => {}, { cutoff, cursor });
 assert.deepEqual(queries, [null, null, 'next-2']);
 assert.deepEqual(continued.transfers.map(row => row.txId), ['a'.repeat(64), 'b'.repeat(64)]);
 changed = true;
 await assert.rejects(client.getUsdtTransfers('wallet', 800, undefined, async () => {
  assert.fail('changed prefix must not be committed');
 }, { cutoff, cursor }), /history_changed/);
});

test('native TRX history retains direct confirmed payments, their exact units, and completed pages on interruption', async t => {
 const client = tronClient();
 const originalFetch = global.fetch;
 t.after(() => { global.fetch = originalFetch; });
 const root = '41' + 'ab'.repeat(20), peer = '41' + 'bc'.repeat(20);
 const wallet = client.hexToTron(root);
 function tx(n, owner, to, amount, type = 'TransferContract', contractRet = 'SUCCESS') {
  return { txID: n.toString(16).padStart(64, '0'), block_timestamp: 1000,
   raw_data: { contract: [{ type, parameter: { value: { owner_address: owner, to_address: to, amount } } }] },
   ret: [{ contractRet }] };
 }
 const incoming = tx(1, peer, root, 3);
 const first = { success: true, data: [incoming, tx(2, root, peer, 34000000), tx(3, root, root, 1),
  tx(4, peer, root, 9, 'TriggerSmartContract'), tx(5, root, peer, 7, 'TransferContract', 'REVERT'),
  tx(6, peer, peer, 2), tx(7, peer, root, 0)], meta: { fingerprint: 'next' } };
 let failSecond = false;
 global.fetch = async url => {
  const query = new URL(url).searchParams;
  assert.equal(query.get('only_confirmed'), 'true');
  if (!query.has('fingerprint')) return Response.json(first);
  assert.equal(query.get('fingerprint'), 'next');
  return failSecond ? Response.json({success:false}) : Response.json({success:true,data:[incoming],meta:{}});
 };
 const checked = await client.getNativeTrxHistory(wallet);
 assert.equal(checked.status, 'checked');
 assert.equal(checked.scanned, 7);
 assert.equal(checked.hasMore, false);
 assert.deepEqual(checked.transfers.map(item => [item.direction, item.units]), [['incoming','3'],['outgoing','34000000'],['self','1']]);
 failSecond = true;
 const interrupted = await client.getNativeTrxHistory(wallet);
 assert.equal(interrupted.status, 'partial');
 assert.deepEqual(interrupted.transfers, checked.transfers);
 global.fetch = async () => Response.json({success:false});
 assert.equal((await client.getNativeTrxHistory(wallet)).status, 'error');
 global.fetch = async () => Response.json({success:true,data:[]});
 assert.deepEqual(await client.getNativeTrxHistory(wallet), {status:'checked',scanned:0,hasMore:false,transfers:[]});
});

test('graph retries a provider outage once and accepts indexed or empty histories without another check', async () => {
 const { loadGraphHistory } = load('src/lib/cases/load-graph-history.ts', require);
 const wallet = {address:'test',chain:'tron'};
 const snapshot = (facts, fields={}) => Response.json({ id:'saved', report:{ ...wallet, ...fields, facts } });
 async function run(responses, signal) {
  let calls=0, retries=0;
  const result = await loadGraphHistory(wallet, async () => responses[calls++](), () => { retries++; }, signal);
  return { result, calls, retries };
 }
 const down = () => snapshot({historyStatus:'error'});
 const empty = () => snapshot({historyStatus:'checked'});
 const recovered = await run([down,empty]);
 assert.equal(recovered.calls,2); assert.equal(recovered.retries,1); assert.equal(recovered.result.snapshot.id,'saved');
 assert.equal((await run([empty])).calls,1);
 assert.equal((await run([()=>snapshot({historyStatus:'error',indexedHistory:{updatedAt:'test'}})])).calls,1);
 assert.equal((await run([()=>new Response(null,{status:429})])).result.response.status,429);
 await assert.rejects(run([down,down]),/graph_source/);
 await assert.rejects(run([()=>snapshot({historyStatus:'error'},{address:'another'})]),/graph_source/);
 const controller = new AbortController();
 let calls=0;
 await assert.rejects(loadGraphHistory(wallet,async()=>{calls++;return down();},()=>controller.abort(),controller.signal),{name:'AbortError'});
 assert.equal(calls,1);
});

test('unavailable graph history can use the matching saved wallet report and rejects a different wallet', async () => {
 const {loadGraphHistory} = load('src/lib/cases/load-graph-history.ts',require);
 const wallet = {address:'test',chain:'tron'};
 const down = async () => new Response(null,{status:503});
 const saved = async address => Response.json({id:'private-report',report:{...wallet,address,generatedAt:'2026-11-29T00:00:00Z'}});
 const result = await loadGraphHistory(wallet,down,()=>{},undefined,()=>saved(wallet.address));
 assert.equal(result.snapshot.id,'private-report');
 assert.equal(result.snapshot.fromSaved,true);
 assert.equal(result.snapshot.report.generatedAt,'2026-11-29T00:00:00Z');
 const mismatch = await loadGraphHistory(wallet,down,()=>{},undefined,()=>saved('other'));
 assert.equal(mismatch.ok,false);
 let calls=0;
 const forbidden = await loadGraphHistory(wallet,async()=>new Response(null,{status:403}),()=>{},undefined,()=>{calls++;return saved(wallet.address)});
 assert.equal(forbidden.response.status,403);
 assert.equal(calls,0);
});

test('TRON requests both UTC boundaries and refuses transfers outside the requested window', async t => {
 const client = tronClient();
 let times = [2000, 1000];
 t.mock.method(global, 'fetch', async url => {
  const query = new URL(url).searchParams;
  assert.equal(query.get('min_timestamp'), '1000');
  assert.equal(query.get('max_timestamp'), '2000');
  return Response.json({ success: true, data: times.map((time, index) => ({
   transaction_id: String(index + 1).repeat(64), type: 'Transfer', event_index: 0,
   from: 'peer', to: 'wallet', value: '1', block_timestamp: time,
  })) });
 });
 const collect = () => client.getUsdtTransfers('wallet', 800, undefined, undefined, { from: 1000, cutoff: 2000 });
 assert.equal((await collect()).transfers.length, 2);
 times = [999];
 await assert.rejects(collect(), /history_changed/);
});

test('scoped collection distinguishes provider throttling, unavailable history and a checked empty sample', async () => {
 const scope = { from: 1, cutoff: 2000 };
 const run = historyError => engine({ historyError, transfers: [] }).buildDeepReport('target', 'tron', () => {}, undefined, scope);
 await assert.rejects(run('Provider HTTP 429'), /history_rate_limit/);
 await assert.rejects(run('Provider HTTP 503'), /history_unavailable/);
 const report = await run();
 assert.equal(report.facts.historyStatus, 'checked');
 assert.equal(report.facts.transfersAnalyzed, 0);
});

test('monitoring deduplicates in-flight work but never reuses a completed TRON or BTC snapshot', async () => {
 const {buildReport} = engine({bitcoin:async()=>({facts:{historyStatus:'checked'}})});
 for (const address of ['target','bc1test']) {
  const run = () => buildReport(address, {monitoring:true, fresh:true});
  const pending = run();
  assert.equal(run(), pending);
  const snapshot = await pending;
  assert.notEqual(await run(), snapshot);
 }
});

test('source failures are classified by cause', () => {
 const { sourceErrorReason } = srcModule('lib/risk/source-errors');
 const fetchFailed = code => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('fixture'), { code }) });
 for (const [error, reason] of [
  [new DOMException('fixture', 'TimeoutError'), 'timeout'],
  [new DOMException('fixture', 'AbortError'), 'timeout'],
  [fetchFailed('UND_ERR_CONNECT_TIMEOUT'), 'timeout'],
  [fetchFailed('ENOTFOUND'), 'network'],
  [fetchFailed('ECONNRESET'), 'network'],
  [fetchFailed(undefined), 'network'],
  // The connection can also drop while the body is read: undici then rejects with "terminated".
  [Object.assign(new TypeError('terminated'), { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) }), 'network'],
  [Object.assign(new TypeError('terminated'), { cause: Object.assign(new Error('fixture'), { code: 'ECONNRESET' }) }), 'network'],
  [Object.assign(Error('fixture'), { cause: { code: 'ECONNREFUSED' } }), 'network'],
  [Object.assign(Error('fixture'), { cause: { code: 'EPIPE' } }), 'network'],
  [Object.assign(Error('fixture'), { cause: { code: 'EAI_AGAIN' } }), 'network'],
  [Object.assign(Error('fixture'), { cause: { code: 'ETIMEDOUT' } }), 'timeout'],
  [Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_BODY_TIMEOUT' } }), 'timeout'],
  [Object.assign(Error('fixture outage'), { cause: { code: 'ERR_FIXTURE' } }), 'unknown'],
  [Error('TronGrid 429 /wallet/triggerconstantcontract'), 'rate_limited'],
  [Error('Provider HTTP 429'), 'rate_limited'],
  [Error('Provider HTTP 402'), 'quota_exhausted'],
  [Error('Provider HTTP 401'), 'auth_or_blocked'],
  [Error('TronGrid 403 /v1/accounts/fixture'), 'auth_or_blocked'],
  [Error('Bitcoin API HTTP 503'), 'upstream_error'],
  [Error('TronGrid 500 /v1/accounts/fixture'), 'upstream_error'],
  [require('zod').z.string().safeParse(1).error, 'invalid_response'],
  [new SyntaxError('Unexpected token < in JSON at position 0'), 'invalid_response'],
  [Error('Invalid TronGrid account response'), 'invalid_response'],
  [Error('USDT balanceOf(address): invalid contract response'), 'invalid_response'],
  [Error('TronGrid 404 /v1/accounts/fixture'), 'unknown'],
  [Error('fixture outage'), 'unknown'],
  ['fixture outage', 'unknown'],
 ]) assert.equal(sourceErrorReason(error), reason, error?.message ?? String(error));
});

test('a report saved while OpenSanctions was used keeps its source line under a neutral name', async () => {
 const text = srcModule('lib/i18n/report');
 const fresh = await engine().buildReport('target');
 assert.equal(fresh.complete, true);
 for (const [source, complete, ru, en] of [
  [{ id: 'opensanctions', status: 'unavailable', note: { kind: 'error', reason: 'quota_exhausted' } }, true,
   'не проверено · у источника закончился лимит запросов', 'not checked · the source has run out of request credits'],
  [{ id: 'opensanctions', status: 'checked', note: { kind: 'opensanctions', matched: false } }, true,
   'проверено · совпадений нет, в этом снимке отчёта', 'checked · no matches, in this report snapshot'],
  [{ id: 'opensanctions', status: 'error', note: { kind: 'error', reason: 'rate_limited' } }, false,
   'ошибка · источник временно ограничил частоту запросов', 'error · the source temporarily limited the request rate'],
 ]) {
  const stored = JSON.parse(JSON.stringify({ ...fresh, complete, verdict: complete ? fresh.verdict : 'insufficient', sources: [...fresh.sources, source] }));
  for (const [lang, expected, name] of [['ru', ru, 'OpenSanctions (больше не используется)'], ['en', en, 'OpenSanctions (no longer used)']]) {
   const view = text.reportPresentation(stored, lang);
   assert.deepEqual(view.sources.filter(s => s.id === 'opensanctions').map(s => [s.label, s.status, s.text]), [[name, source.status, expected]]);
   if (source.status === 'unavailable') {
    assert.equal(view.partial, undefined);
    assert.equal(view.coverageStatus, lang === 'ru' ? `Проверка выполнена в рамках указанного охвата. Не проверено: ${name}.`
     : `Check completed within the stated scope. Not checked: ${name}.`);
   }
   if (source.status === 'error') assert.ok(view.partial.includes(name));
  }
 }
});

test('a failed USDT balance is named as the balance, and a failed history as the history', async () => {
 const text = srcModule('lib/i18n/report');
 const balance = await engine({ balanceError: 'TronGrid 429 /wallet/triggerconstantcontract' }).buildReport('target');
 assert.deepEqual(balance.sources.find(s => s.id === 'onchain'), { id: 'onchain', status: 'error', note: { kind: 'error', parts: [{ part: 'balance', reason: 'rate_limited' }] } });
 assert.equal(balance.facts.historyStatus, 'checked');
 assert.equal(balance.complete, false);
 const ru = text.reportPresentation(balance, 'ru');
 assert.equal(ru.sources.find(s => s.id === 'onchain').text, 'ошибка · история переводов получена, баланс USDT не получен (источник временно ограничил частоту запросов)');
 assert.equal(ru.partial, 'Неполная проверка. Ошибки источников: Данные блокчейна TRON (TronGrid).');
 assert.equal(text.reportPresentation(balance, 'en').sources.find(s => s.id === 'onchain').text,
  'error · transfer history received, USDT balance not received (the source temporarily limited the request rate)');
 assert.equal(text.usdtTotalsAvailable(balance), true);
 const history = await engine({ historyError: 'TronGrid 503 /v1/accounts/target/transactions/trc20' }).buildReport('target');
 assert.deepEqual(history.sources.find(s => s.id === 'onchain').note, { kind: 'error', parts: [{ part: 'history', reason: 'upstream_error' }] });
 assert.equal(text.reportPresentation(history, 'ru').sources.find(s => s.id === 'onchain').text, 'ошибка · история переводов не получена (сбой на стороне источника)');
 assert.equal(text.usdtTotalsAvailable(history), false);
 assert.equal(text.usdtTotalsAvailable({ ...history, sources: [{ id: 'onchain', status: 'error', note: { kind: 'error' } }] }), false);
});

test('stored error notes without a reason keep a neutral source text', () => {
 const text = srcModule('lib/i18n/report');
 assert.equal(text.sourceNoteText({ id: 'onchain', status: 'error', note: { kind: 'error' } }, 'ru'), 'источник не ответил');
 assert.equal(text.sourceNoteText({ id: 'opensanctions', status: 'error', note: { kind: 'error' } }, 'en'), 'source did not respond');
 assert.equal(text.sourceNoteText({ id: 'onchain', status: 'error', note: { kind: 'error' } }, 'en', 'bitcoin'), 'source did not respond');
});

test('the Tether line names why counterparty checks failed, preferring a reason that a retry can fix', async () => {
 const text = srcModule('lib/i18n/report');
 const refused = await engine({ partyError: 'TronGrid 403 /wallet/triggerconstantcontract' }).buildReport('target');
 const tether = refused.sources.find(s => s.id === 'tether_blacklist');
 assert.deepEqual(tether, { id: 'tether_blacklist', status: 'error', note: { kind: 'blacklist_coverage', addressChecked: true, checked: 0, attempted: 1, total: 1, reason: 'auth_or_blocked' } });
 assert.equal(text.reportPresentation(refused, 'ru').sources.find(s => s.id === 'tether_blacklist').text,
  'ошибка · Адрес: проверен. Контрагенты: проверено 0 из 1 выбранных (1 всего). Причина: источник отклонил доступ.');
 assert.equal(text.reportPresentation(refused, 'en').sources.find(s => s.id === 'tether_blacklist').text,
  'error · Address: checked. Counterparties: 0 of 1 selected checked (1 total). Reason: the source refused access.');
 const mixed = await engine({ tronClient: {
  USDT_CONTRACT: 'contract',
  getAccount: async () => ({ exists: true, createTime: Date.now() - 100 * 86400000, trxBalance: 1 }),
  getUsdtBalance: async () => 100,
  getUsdtTransfers: async () => ({ transfers: [{ txId: 'tx0', from: 'party0', to: 'target', amount: 100, timestamp: Date.now() }], truncated: false }),
  isUsdtBlacklisted: async a => { throw Error(a === 'target' ? 'TronGrid 403 /wallet/triggerconstantcontract' : 'TronGrid 429 /wallet/triggerconstantcontract'); },
 } }).buildReport('target');
 assert.equal(mixed.sources.find(s => s.id === 'tether_blacklist').note.reason, 'rate_limited');
 assert.ok(text.adviceFor(mixed, 'en').steps.includes('Retry the check in a minute.'));
});

test('a stale OFAC list says so next to its date', async () => {
 const text = srcModule('lib/i18n/report');
 const stale = await engine({ ofacStale: true }).buildReport('target');
 assert.equal(stale.complete, false);
 assert.match(text.reportPresentation(stale, 'ru').sources.find(s => s.id === 'ofac_sdn').text, /^ошибка · публикация от .+, TRON-адресов в базе: 341; список давно не обновлялся$/);
 assert.match(text.reportPresentation(stale, 'en').sources.find(s => s.id === 'ofac_sdn').text, /^error · published .+, TRON addresses in the database: 341; the list is out of date$/);
 const fresh = await engine().buildReport('target');
 assert.doesNotMatch(text.reportPresentation(fresh, 'en').sources.find(s => s.id === 'ofac_sdn').text, /out of date/);
});

test('each failed on-chain request keeps its own reason, and any transient one allows a quick retry', async () => {
 const text = srcModule('lib/i18n/report');
 const { transientFailure } = srcModule('lib/risk/source-errors');
 const r = await engine({ accountError: 'Invalid TronGrid account response', balanceError: 'TronGrid 429 /wallet/triggerconstantcontract' }).buildReport('target');
 assert.deepEqual(r.sources.find(s => s.id === 'onchain').note,
  { kind: 'error', parts: [{ part: 'account', reason: 'invalid_response' }, { part: 'balance', reason: 'rate_limited' }] });
 assert.equal(transientFailure(r.sources), true);
 assert.equal(text.reportPresentation(r, 'ru').sources.find(s => s.id === 'onchain').text,
  'ошибка · история переводов получена, данные аккаунта не получены (источник вернул некорректный ответ), баланс USDT не получен (источник временно ограничил частоту запросов)');
 assert.equal(text.reportPresentation(r, 'en').sources.find(s => s.id === 'onchain').text,
  'error · transfer history received, account data not received (the source returned an invalid response), USDT balance not received (the source temporarily limited the request rate)');
 const same = await engine({ accountError: 'TronGrid 503 /v1/accounts/target', balanceError: 'TronGrid 503 /wallet/triggerconstantcontract' }).buildReport('target');
 assert.equal(text.reportPresentation(same, 'ru').sources.find(s => s.id === 'onchain').text,
  'ошибка · история переводов получена, данные аккаунта не получены, баланс USDT не получен (сбой на стороне источника)');
});

test('incomplete reports suggest a quick retry only when a source failed for a transient reason', async () => {
 const text = srcModule('lib/i18n/report');
 const quick = { ru: 'Повторите проверку через минуту.', en: 'Retry the check in a minute.' };
 const later = { ru: 'Причина указана в разделе «Источники». Повторите проверку позже.', en: 'The reason is listed under “Sources”. Check again later.' };
 const transient = await engine({ balanceError: 'TronGrid 429 /wallet/triggerconstantcontract' }).buildReport('target');
 const lasting = await engine({ balanceError: 'TronGrid 403 /wallet/triggerconstantcontract' }).buildReport('target');
 const stored = { ...transient, sources: transient.sources.map(s => s.id === 'onchain' ? { ...s, note: { kind: 'error' } } : s) };
 for (const lang of ['ru', 'en']) {
  assert.ok(text.adviceFor(transient, lang).steps.includes(quick[lang]));
  for (const report of [lasting, stored]) {
   assert.equal(report.verdict, 'insufficient');
   assert.ok(!text.adviceFor(report, lang).steps.includes(quick[lang]));
   assert.ok(text.adviceFor(report, lang).steps.includes(later[lang]));
  }
 }
});

test('a report left incomplete by a transient failure is rebuilt instead of served from the cache', async () => {
 let failure = 'TronGrid 429 /wallet/triggerconstantcontract';
 let balanceCalls = 0;
 const client = {
  USDT_CONTRACT: 'contract',
  getAccount: async () => ({ exists: true, createTime: Date.now() - 100 * 86400000, trxBalance: 1 }),
  getUsdtBalance: async () => { balanceCalls++; if (failure) throw Error(failure); return 100; },
  getUsdtTransfers: async () => ({ transfers: [], truncated: false }),
  isUsdtBlacklisted: async () => false,
 };
 const transient = engine({ tronClient: client });
 assert.equal((await transient.buildReport('target')).complete, false);
 failure = undefined;
 assert.equal((await transient.buildReport('target')).complete, true);
 assert.equal(balanceCalls, 2);
 failure = 'TronGrid 403 /wallet/triggerconstantcontract';
 const lasting = engine({ tronClient: client });
 const kept = await lasting.buildReport('target');
 failure = undefined;
 assert.equal(await lasting.buildReport('target'), kept);
 assert.equal(balanceCalls, 3);
});

test('the tab title follows the verdict, so an incomplete sanctioned or frozen report keeps it', async () => {
 const { reportTabTitle } = srcModule('lib/i18n/report');
 const sanctioned = await engine({ sanctioned: true, outage: true }).buildReport('target');
 const frozen = await engine({ frozen: true, partyError: true }).buildReport('target');
 const insufficient = await engine({ outage: true }).buildReport('target');
 const clean = await engine().buildReport('target');
 assert.deepEqual([sanctioned, frozen, insufficient].map(r => [r.verdict, r.complete]), [['sanctioned', false], ['frozen', false], ['insufficient', false]]);
 assert.equal(reportTabTitle(sanctioned, 'ru'), 'Под санкциями США: target…rget — Wallet Checker');
 assert.equal(reportTabTitle(frozen, 'ru'), 'USDT заморожены: target…rget — Wallet Checker');
 assert.equal(reportTabTitle(insufficient, 'ru'), 'Недостаточно данных: target…rget — Wallet Checker');
 assert.equal(reportTabTitle(clean, 'ru'), 'Низкий риск: target…rget — Wallet Checker');
 assert.equal(reportTabTitle(sanctioned, 'en'), 'Under US sanctions: target…rget — Wallet Checker');
 assert.equal(reportTabTitle(frozen, 'en'), 'USDT frozen: target…rget — Wallet Checker');
});

/** Moves mocked time forward in small steps and lets pending promises settle before each step. */
async function advance(t, ms, step = 10) {
 const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)); };
 for (let elapsed = 0; elapsed < ms; elapsed += step) {
  await settle();
  t.mock.timers.tick(step);
 }
 await settle();
}

// The timer tests run on mocked time; the timeout makes a regression fail instead of hanging npm test.
test('TronGrid waits out the suspension a 429 names, holding the shared request queue, then retries', { timeout: 10_000 }, async t => {
 t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
 t.mock.method(Math, 'random', () => 0);
 const client = tronClient();
 const sent = [];
 let suspended = true;
 t.mock.method(global, 'fetch', async url => {
  sent.push([new URL(url).pathname, Date.now() - 1_000_000]);
  if (!suspended) return Response.json({ success: true });
  suspended = false;
  return new Response('request credit rate exceeded the allowed_credit(300 credits/s), and the query server is suspended for 4 s', { status: 429 });
 });
 const results = Promise.all([client.tronFetch('/first'), client.tronFetch('/second')]);
 await advance(t, 6_000);
 assert.deepEqual(await results, [{ success: true }, { success: true }]);
 assert.deepEqual(sent.slice(0, 2), [['/first', 0], ['/first', 4000]]);
 assert.equal(sent[2][0], '/second');
 assert.ok(sent[2][1] >= 4000, `second request sent during the suspension at ${sent[2][1]} ms`);
});

test('TronGrid gives up on long suspensions, retries a temporary 403 block once and caps waiting per request', { timeout: 10_000 }, async t => {
 t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
 t.mock.method(Math, 'random', () => 0);
 let replies = [];
 const sent = [];
 t.mock.method(global, 'fetch', async () => { sent.push(Date.now()); return replies.shift(); });
 async function run(...responses) {
  replies = responses;
  sent.length = 0;
  const result = tronClient().tronFetch('/fixture').then(() => 'ok', error => error.message);
  await advance(t, 30_000, 50);
  return [await result, sent.map(at => at - sent[0])];
 }
 const limited = (body, headers) => new Response(body, { status: 429, headers });
 const ok = () => Response.json({ success: true });
 const suspended = () => limited('request credit rate exceeded the allowed_credit(300 credits/s), and the query server is suspended for 4 s');
 const blocked = () => new Response('{"Error":"temporary block, try again later"}', { status: 403 });
 assert.deepEqual(await run(limited('request credit rate exceeded, and the query server is suspended for 60 s'), ok()), ['TronGrid 429 /fixture', [0]]);
 assert.deepEqual(await run(limited('{"Error":"The key exceeds the frequency limit"}', { 'Retry-After': '2' }), ok()), ['ok', [0, 2000]]);
 assert.deepEqual(await run(blocked(), blocked(), ok()), ['TronGrid 403 /fixture', [0, 1200]]);
 assert.deepEqual(await run(new Response('{"Error":"invalid API key"}', { status: 403 }), ok()), ['TronGrid 403 /fixture', [0]]);
 assert.deepEqual(await run(suspended(), suspended(), suspended(), ok()), ['TronGrid 429 /fixture', [0, 4000, 8000]]);
});

test('a suspension that is not waited out still holds the queue, for at most five minutes', { timeout: 10_000 }, async t => {
 t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
 t.mock.method(Math, 'random', () => 0);
 const client = tronClient();
 const sent = [];
 let reply = () => new Response('request credit rate exceeded, and the query server is suspended for 60 s', { status: 429 });
 t.mock.method(global, 'fetch', async url => { sent.push([new URL(url).pathname, Date.now() - 1_000_000]); return reply(); });
 const settled = promise => promise.then(() => 'ok', error => error.message);
 const both = Promise.all([settled(client.tronFetch('/first')), settled(client.tronFetch('/second'))]);
 await advance(t, 1_000);
 assert.deepEqual(await both, ['TronGrid 429 /first', 'TronGrid 429 /second']);
 assert.deepEqual(sent, [['/first', 0]]);
 // A suspension met on the last allowed retry holds the queue as well.
 await advance(t, 60_000, 1_000);
 sent.length = 0;
 reply = () => new Response('request credit rate exceeded, and the query server is suspended for 1 s', { status: 429 });
 const last = settled(client.tronFetch('/last'));
 await advance(t, 3_100, 50);
 assert.equal(await last, 'TronGrid 429 /last');
 reply = () => Response.json({ success: true });
 const behind = settled(client.tronFetch('/behind'));
 await advance(t, 2_000, 50);
 assert.equal(await behind, 'ok');
 assert.deepEqual(sent.map(([path, at]) => [path, at - sent[0][1]]), [['/last', 0], ['/last', 1000], ['/last', 2000], ['/last', 3000], ['/behind', 4000]]);
 // A bad header cannot block the instance for long: the hold is capped.
 sent.length = 0;
 reply = () => new Response('{"Error":"The key exceeds the frequency limit"}', { status: 429, headers: { 'Retry-After': '86400' } });
 assert.equal(await settled(client.tronFetch('/day')), 'TronGrid 429 /day');
 reply = () => Response.json({ success: true });
 const early = settled(client.tronFetch('/early'));
 await advance(t, 100);
 assert.equal(await early, 'TronGrid 429 /early');
 await advance(t, 5 * 60_000, 1_000);
 const later = settled(client.tronFetch('/later'));
 await advance(t, 1_000);
 assert.equal(await later, 'ok');
 assert.deepEqual(sent.map(([path]) => path), ['/day', '/later']);
});

// https://developers.tron.network/reference/rate-limits: without a key 300 credits a second; a TRC-20 history page costs 200.
test('without a TronGrid key, TRC-20 history pages start at least 667 ms apart; other requests keep the short gap', { timeout: 10_000 }, async t => {
 t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
 const sent = [];
 t.mock.method(global, 'fetch', async url => { sent.push([new URL(url).pathname, Date.now() - 1_000_000]); return Response.json({ success: true }); });
 const client = tronClient();
 const history = '/v1/accounts/TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3/transactions/trc20';
 const done = Promise.all([client.tronFetch(history), client.tronFetch(history), client.tronFetch('/wallet/getaccount'), client.tronFetch('/wallet/getnowblock')]);
 await advance(t, 2_000, 1);
 await done;
 assert.deepEqual(sent.map(([, at]) => at), [0, 667, 1334, 1674]);
});

test('public texts name the official OFAC list as the sanctions source; OpenSanctions appears only beside data saved while it was used', () => {
  // A sources table row is read as one line: its name and its note.
  const strings = (value, at = []) => typeof value === 'string' ? [[at.join('.'), value]]
    : value?.src && value.srcNote ? [[at.join('.'), value.src + value.srcNote]]
    : typeof value === 'function' ? strings(value(0, '', ''), at)
      : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => strings(item, [...at, key])) : [];
  const guides = load('src/lib/guides/index.ts', require);
  const texts = [['ru', load('src/lib/i18n/ru.ts', require).ru], ['en', load('src/lib/i18n/en.ts', require).en],
    ['guides', { ru: guides.getGuides('ru'), en: guides.getGuides('en') }]].flatMap(([name, dict]) => strings(dict, [name]));
  // Read only for reports saved while OpenSanctions was used: the owner profile and the source line of such a report.
  const beside = at => /^(ru|en)\.(entity\.|source(Label|Name|Note)\.opensanctions)/.test(at);
  assert.deepEqual(texts.filter(([at, text]) => /OpenSanctions/.test(text) && !beside(at)), []);
  assert.deepEqual(texts.filter(([, text]) => /OpenSanctions/.test(text) && /подключ|connected/i.test(text)), []);
  for (const lang of ['ru', 'en']) assert.ok(texts.some(([at, text]) => at === `${lang}.pdf.method` && /OFAC SDN/.test(text)), lang);
  assert.deepEqual(texts.filter(([at, text]) => /CC BY-NC/.test(text) && !/^(ru|en)\.entity\./.test(at)), []);
  for (const lang of ['ru', 'en']) assert.ok(texts.some(([at, text]) => at.startsWith(lang + '.entity.') && /CC BY-NC 4\.0/.test(text)), lang);
});

test('OpenSanctions is gone: no client, key or host, and a new report has no OpenSanctions line (BTC: bitcoin-storage.cjs)', async () => {
 const root = path.join(__dirname, '..');
 assert.equal(fs.existsSync(path.join(root, 'src/lib/sources/opensanctions.ts')), false);
 const files = ['next.config.ts', '.env.example', 'README.md'];
 const walk = dir => {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
   const file = path.join(dir, entry.name);
   if (entry.isDirectory()) walk(file);
   else if (/\.(ts|tsx|js|cjs|mjs|json|css|md)$/.test(entry.name)) files.push(file);
  }
 };
 walk('src'); walk('docs');
 const read = file => fs.readFileSync(path.join(root, file), 'utf8');
 assert.deepEqual(files.filter(file => /OPENSANCTIONS_API_KEY|api\.opensanctions\.org/i.test(read(file))), []);
 // Only the code that shows reports saved while OpenSanctions was used still names it.
 assert.deepEqual(files.filter(file => file.startsWith('src') && /opensanctions/i.test(read(file))).sort(), [
  'src/components/EntitySection.tsx', 'src/components/GraphNodeDetails.tsx', 'src/components/RelationGraph.tsx',
  'src/lib/i18n/en.ts', 'src/lib/i18n/report.ts', 'src/lib/i18n/ru.ts', 'src/lib/risk/types.ts',
 ]);
 const text = srcModule('lib/i18n/report');
 for (const report of [await engine().buildReport('target'), await engine().buildReport('target', { monitoring: true })]) {
  assert.equal(report.sources.some(s => s.id === 'opensanctions'), false);
  for (const lang of ['ru', 'en']) assert.equal(text.reportPresentation(report, lang).sources.some(s => s.id === 'opensanctions'), false);
 }
});
