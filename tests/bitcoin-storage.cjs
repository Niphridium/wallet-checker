/* eslint-disable @typescript-eslint/no-require-imports */
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const ts=require('typescript');
function load(file,resolve=require){const fixtureModule={exports:{}};const source=ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;new Function('require','module','exports',source)(resolve,fixtureModule,fixtureModule.exports);return fixtureModule.exports;}
const {isValidBitcoinAddress}=load('src/lib/chains/bitcoin.ts');
test('Bitcoin Base58, Bech32 and Bech32m mainnet checksums',async()=>{
 for(const address of ['1BoatSLRHtKNngkdXEeobR76b53LETtpyT','3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy','BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4','BC1SW50QGDZ25J','bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y'])assert.equal(await isValidBitcoinAddress(address),true,address);
 for(const address of ['1BoatSLRHtKNngkdXEeobR76b53LETtpyU','bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3tq','bc1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4','tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7','bc1sw50qa3jx3s'])assert.equal(await isValidBitcoinAddress(address),false,address);
});
const {bitcoinFacts}=load('src/lib/risk/bitcoin-facts.ts', n => n === '../bitcoin/output-pattern' ? load('src/lib/bitcoin/output-pattern.ts') : require(n));
const tx=(vin,vout)=>({txid:'a'.repeat(64),vin:vin.map(([address,value])=>({prevout:{scriptpubkey_address:address,value}})),vout:vout.map(([address,value])=>({scriptpubkey_address:address,value})),status:{confirmed:true,block_time:1000}});
test('Bitcoin change output is excluded and repeated outputs count as one transaction',()=>{
 const facts=bitcoinFacts('self',[tx([['self',100000000]],[['self',59999000],['party',20000000],['party',20000000]])]);
 assert.equal(facts.sent,0.40001);assert.equal(facts.counterparties.length,1);assert.equal(facts.counterparties[0].btcOut,0.4);assert.equal(facts.counterparties[0].txCount,1);assert.equal(facts.evidence[0].asset,'BTC');
});
test('Bitcoin multi-input co-occurrence and missing prevout are not attributed',()=>{
 const multi=tx([['party',90000000],['other',10000000]],[['self',99999000]]);
 const missing=tx([['party',100000000]],[['self',99999000]]);missing.vin.push({prevout:null});
 const facts=bitcoinFacts('self',[multi,missing]);assert.equal(facts.counterparties.length,0);assert.equal(facts.evidence.length,2);
});
test('Bitcoin malformed responses are errors rather than empty successful checks',async()=>{
 const client=load('src/lib/bitcoin/client.ts',n=>n==='server-only'?{}:require(n));const real=global.fetch;
 global.fetch=async()=>new Response(JSON.stringify({}));try{await assert.rejects(client.getBitcoinTransactions('fixture'));await assert.rejects(client.getBitcoinAccount('fixture'));}finally{global.fetch=real;}
});
test('Bitcoin history stops after a short page and is bounded to two pages', async t => {
 const client = load('src/lib/bitcoin/client.ts', name => name === 'server-only' ? {} : require(name));
 const requestedPaths = [];
 let responses = [];
 t.mock.method(global, 'fetch', async url => {
  requestedPaths.push(new URL(url).pathname);
  return Response.json(responses.shift());
 });
 const transactions = Array.from({ length: 50 }, (_, index) => ({
  ...tx([['party', 5]], [['fixture', 4]]),
  txid: (index + 1).toString(16).padStart(64, '0'),
 }));
 responses = [[]];
 assert.deepEqual(await client.getBitcoinTransactions('fixture'), []);
 assert.equal(requestedPaths.length, 1);
 requestedPaths.length = 0;
 responses = [transactions.slice(0, 24)];
 assert.equal((await client.getBitcoinTransactions('fixture')).length, 24);
 assert.equal(requestedPaths.length, 1);
 requestedPaths.length = 0;
 responses = [transactions.slice(0, 25), transactions.slice(25)];
 assert.deepEqual(await client.getBitcoinTransactions('fixture'), transactions);
 assert.equal(requestedPaths.length, 2);
 assert.ok(requestedPaths[1].endsWith(`/txs/chain/${transactions[24].txid}`));
});
test('Bitcoin history rejects a failed or unconfirmed second page', async t => {
 const client = load('src/lib/bitcoin/client.ts', name => name === 'server-only' ? {} : require(name));
 const transaction = tx([['party', 5]], [['fixture', 4]]);
 const firstPage = Array.from({ length: 25 }, (_, index) => ({
  ...transaction, txid: index.toString(16).padStart(64, '0'),
 }));
 let responses = [];
 t.mock.method(global, 'fetch', async () => responses.shift());
 responses = [Response.json(firstPage), new Response(null, { status: 503 })];
 await assert.rejects(client.getBitcoinTransactions('fixture'), /Bitcoin API HTTP 503/);
 responses = [Response.json(firstPage), Response.json([{ ...transaction, status: { confirmed: false } }])];
 await assert.rejects(client.getBitcoinTransactions('fixture'), /Invalid Bitcoin transaction response/);
});

function bitcoinEngine({ historyError, transactions = [], labels = {}, sanctions = {}, watchlist = null, screeningError = false, ofacAvailable = true }) {
 const stats = { tx_count: transactions.length, funded_txo_sum: 0, spent_txo_sum: 0 };
 return load('src/lib/risk/bitcoin-engine.ts', name => {
  if (name === 'server-only') return {};
  if (name === './bitcoin-facts') return { bitcoinFacts };
  if (name === './scoring') return load('src/lib/risk/scoring.ts');
  if (name === './evidence') return load('src/lib/risk/evidence.ts');
  if (name === './source-errors') return load('src/lib/risk/source-errors.ts');
  if (name === '@/lib/bitcoin/client') return { getBitcoinAccount: async () => ({ chain_stats: stats, mempool_stats: { tx_count: 0 } }), getBitcoinTransactions: async () => { if (historyError) throw Error(historyError); return transactions; } };
  if (name === '@/lib/sources/services') return { serviceLookup: address => labels[address] ?? [], serviceMeta: () => ({ count: Object.keys(labels).length, importedAt: '2026-10-11' }) };
  if (name === '@/lib/sources/opensanctions') return { screenWallet: () => screeningError ? Promise.reject(Error(screeningError === true ? "fixture outage" : screeningError)) : watchlist && Promise.resolve(watchlist) };
  if (name === '@/lib/ofac/runtime') return { currentOfac: async () => ({ available: ofacAvailable, publishDate: '2026-10-09', count: Object.keys(sanctions).length, lookup: address => sanctions[address] }) };
  throw new Error(name);
 });
}

test('Bitcoin direct and counterparty service labels contribute zero and retain evidence', async () => {
 const deposits = [tx([['party', 100_000]], [['self', 90_000]])];
 const { buildBitcoinReport } = bitcoinEngine({ transactions: deposits, labels: { self: ['Fixture service'], party: ['Fixture counterparty'] } });
 const report = await buildBitcoinReport('self');
 assert.equal(report.methodologyVersion, 'btc-v2');
 assert.equal(report.verdict, 'service');
 assert.equal(report.score, 0);
 const direct = report.flags.find(f => f.code === 'SERVICE_MATCH');
 assert.deepEqual(direct.evidence, [{ kind: 'service', address: 'self', labels: ['Fixture service'], importedAt: '2026-10-11' }]);
 const counterparty = report.flags.find(f => f.code === 'SERVICE_COUNTERPARTY');
 assert.deepEqual(counterparty.evidence, [
  { kind: 'transactions', indexes: [0] },
  { kind: 'service', address: 'party', labels: ['Fixture counterparty'], importedAt: '2026-10-11' },
 ]);
});

test('Bitcoin OFAC evidence follows attributed flows and excludes ambiguous inputs', async () => {
 const ambiguous = tx([['party', 100_000], ['stranger', 100_000]], [['self', 190_000]]);
 const attributed = { ...tx([['party', 100_000]], [['self', 90_000]]), txid: 'b'.repeat(64) };
 const sanctions = { party: { uid: 73, name: 'Party', programs: [] } };
 const opts = { transactions: [ambiguous, attributed], sanctions, labels: { self: ['Fixture service'] } };
 const report = await bitcoinEngine(opts).buildBitcoinReport('self');
 assert.equal(report.verdict, 'high');
 assert.equal(report.score, 90);
 const flag = report.flags.find(f => f.code === 'OFAC_COUNTERPARTY');
 assert.deepEqual(flag.evidence, [
  { kind: 'transactions', indexes: [1] },
  { kind: 'ofac', uid: 73, address: 'party', publishDate: '2026-10-09' },
 ]);
 assert.equal(report.evidence[flag.evidence[0].indexes[0]].txId, attributed.txid);
 const direct = await bitcoinEngine({ ...opts, sanctions: { self: { uid: 11, name: 'Self', programs: [] } } }).buildBitcoinReport('self');
 assert.equal(direct.verdict, 'sanctioned');
 assert.equal(direct.score, 90);
 assert.deepEqual(direct.flags.find(f => f.code === 'OFAC_SDN_MATCH').evidence,
  [{ kind: 'ofac', uid: 11, address: 'self', publishDate: '2026-10-09' }]);
});
test('Monitoring remains quiet for unchanged data and detects risk and new transactions',()=>{
 const {reportChanges}=load('src/lib/storage/changes.ts');const report={flags:[],verdict:'clean',level:'low',score:5,evidence:[{txId:'old'}]};assert.deepEqual(reportChanges(report,{...report,generatedAt:'later'}),{});
 const changed=reportChanges(report,{...report,level:'high',score:90,verdict:'service',flags:[{code:'SERVICE_MATCH',severity:'high',params:{name:'fixture'}}],evidence:[{txId:'new'},{txId:'old'}]});assert.equal(changed.risk.after,'high');assert.deepEqual(changed.transactions,['new']);
});

test('deep Bitcoin history reads four pages and rejects a repeated cursor page', async t => {
 const client = load('src/lib/bitcoin/client.ts', name => name === 'server-only' ? {} : require(name));
 const transactions = Array.from({ length: 100 }, (_, index) => ({
  ...tx([['party', 5]], [['fixture', 4]]),
  txid: (index + 1).toString(16).padStart(64, '0'),
 }));
 let page = 0;
 let repeat = false;
 t.mock.method(global, 'fetch', async url => {
  if (page > 0) assert.ok(new URL(url).pathname.endsWith(transactions[page * 25 - 1].txid));
  const start = repeat ? 0 : page * 25;
  page++;
  return Response.json(transactions.slice(start, start + 25));
 });
 assert.deepEqual(await client.getBitcoinTransactions('fixture', 4), transactions);
 assert.equal(page, 4);
 page = 0;
 repeat = true;
 await assert.rejects(client.getBitcoinTransactions('fixture', 4), /Invalid Bitcoin transaction pagination/);
});


test('BTC monitoring requires OFAC and blockchain data without calling OpenSanctions', async () => {
 const {buildBitcoinReport} = bitcoinEngine({screeningError:true});
 const full = await buildBitcoinReport('self');
 const monitor = await buildBitcoinReport('self', undefined, undefined, true);
 assert.equal(full.complete, false);
 assert.equal(full.sources.find(s=>s.id==='opensanctions').status,'error');
 assert.equal(monitor.complete, true);
 assert.equal(monitor.coverage, 'monitoring_ofac_onchain');
 assert.deepEqual(monitor.sources.map(s=>s.id).sort(), ['ofac_sdn','onchain']);
});

test('BTC stays complete when OpenSanctions has no credits and records why other sources failed', async () => {
 const quota = await bitcoinEngine({ screeningError: 'OpenSanctions 402' }).buildBitcoinReport('self');
 assert.deepEqual(quota.sources.find(s => s.id === 'opensanctions'), { id: 'opensanctions', status: 'unavailable', note: { kind: 'error', reason: 'quota_exhausted' } });
 assert.equal(quota.complete, true);
 assert.equal(quota.verdict, 'unused');
 const transient = await bitcoinEngine({ screeningError: 'OpenSanctions 429' }).buildBitcoinReport('self');
 assert.deepEqual(transient.sources.find(s => s.id === 'opensanctions'), { id: 'opensanctions', status: 'error', note: { kind: 'error', reason: 'rate_limited' } });
 assert.equal(transient.verdict, 'insufficient');
 const history = await bitcoinEngine({ historyError: 'Bitcoin API HTTP 503' }).buildBitcoinReport('self');
 assert.deepEqual(history.sources.find(s => s.id === 'onchain'), { id: 'onchain', status: 'error', note: { kind: 'error', reason: 'upstream_error' } });
 const stale = await bitcoinEngine({ ofacAvailable: false }).buildBitcoinReport('self');
 assert.deepEqual(stale.sources.find(s => s.id === 'ofac_sdn'), { id: 'ofac_sdn', status: 'error', note: { kind: 'ofac', publishDate: '2026-10-09', count: 0 } });
 assert.equal(stale.complete, false);
});

test('Bitcoin checkpoints a validated page before requesting another cursor', async t => {
 const client = load('src/lib/bitcoin/client.ts', name => name === 'server-only' ? {} : require(name));
 const page = Array.from({ length: 25 }, (_, i) => ({
  ...tx([['party', 100001]], [['self', 100000]]), txid: i.toString(16).padStart(64, '0'),
 }));
 let requests = 0;
 t.mock.method(global, 'fetch', async () => { requests++; return Response.json(page); });
 await assert.rejects(client.getBitcoinTransactions('self', 4, async (step, rows) => {
  assert.equal(step, 1);
  assert.deepEqual(rows, page);
  throw new Error('stopped');
 }), /stopped/);
 assert.equal(requests, 1);
});

test('resumed Bitcoin history checks block identity and continues after the retained last transaction', async t => {
 const client = load('src/lib/bitcoin/client.ts', name => name === 'server-only' ? {} : require(name));
 const page = Array.from({ length: 25 }, (_, id) => ({ ...tx([['peer', 2]], [['wallet', 1]]),
  txid: id.toString(16).padStart(64, '0'), status: { confirmed: true, block_time: 123, block_hash: 'a'.repeat(64) } }));
 const last = page.at(-1).txid;
 const paths = [];
 let cursor, reorg = false;
 t.mock.method(global, 'fetch', async url => {
  const path = new URL(url).pathname.replace('/api', '');
  paths.push(path);
  if (path.endsWith('/status')) return Response.json({ ...page[0].status, ...(reorg && { block_hash: 'b'.repeat(64) }) });
  if (path === '/address/wallet/txs/chain') return Response.json(page);
  assert.equal(path, '/address/wallet/txs/chain/' + last);
  return Response.json([{ ...page[0], txid: 'c'.repeat(64) }]);
 });
 await assert.rejects(client.getBitcoinTransactions('wallet', 4, async (step, rows, state) => {
  cursor = state;
  throw new Error('user stopped');
 }), /user stopped/);
 paths.length = 0;
 const result = await client.getBitcoinTransactions('wallet', 4, async () => {}, cursor);
 assert.deepEqual(paths, ['/tx/'+page[0].txid+'/status', '/tx/'+last+'/status', '/address/wallet/txs/chain/'+last]);
 assert.equal(result.length, 26);
 assert.equal(new Set(result.map(row => row.txid)).size, 26);
 paths.length = 0;
 reorg = true;
 await assert.rejects(client.getBitcoinTransactions('wallet', 4, async () => assert.fail('changed anchor'), cursor), /history_changed/);
 assert.equal(paths.length, 1);
});

test('resuming before the first BTC page excludes activity newer than the original cutoff', async t => {
 const client = load('src/lib/bitcoin/client.ts', name => name === 'server-only' ? {} : require(name));
 const rows = [200, 100].map((time, i) => ({ ...tx([['peer', 3]], [['wallet', 1]]),
  txid: String(i).repeat(64), status: { confirmed: true, block_time: time } }));
 t.mock.method(global, 'fetch', async () => Response.json(rows));
 const history = await client.getBitcoinTransactions('wallet', 4, async (step, evidence) => {
  assert.equal(step, 1);
  assert.deepEqual(evidence, [rows[1]]);
 }, undefined, 150000);
 assert.deepEqual(history, [rows[1]]);
});

test('BTC period includes both endpoints and resumes using the full page cursor', async t => {
 const client = load('src/lib/bitcoin/client.ts', name => name === 'server-only' ? {} : require(name));
 const page = [2001, 2000, 1000, 999].map((time, index) => ({
  ...tx([['peer', 5]], [['wallet', 4]]),
  txid: String(index + 1).repeat(64), status: { confirmed: true, block_time: time },
 }));
 t.mock.method(global, 'fetch', async url => {
  const id = new URL(url).pathname.match(/tx\/([a-f0-9]+)\/status$/)?.[1];
  return Response.json(id ? page.find(row => row.txid === id).status : page);
 });
 let cursor;
 const expected = page.slice(1, 3).map(row => row.txid);
 const snapshot = await client.getBitcoinTransactions('wallet', 4, async (_step, selected, state) => {
  assert.deepEqual(selected.map(row => row.txid), expected);
  cursor = state;
 }, undefined, 2000000, 1000000);
 assert.deepEqual(snapshot.map(row => row.txid), expected);
 assert.equal(cursor.transactions.length, 4);
 const resumed = await client.getBitcoinTransactions('wallet', 4, undefined, cursor, 2000000, 1000000);
 assert.deepEqual(resumed.map(row => row.txid), expected);
});

test('scoped collection distinguishes provider throttling, unavailable history and a checked empty sample', async () => {
 const scope = { from: 1, cutoff: 2000 };
 const run = historyError => bitcoinEngine({ historyError }).buildBitcoinReport('fixture', 4, () => {}, false, undefined, scope);
 await assert.rejects(run('Provider HTTP 429'), /history_rate_limit/);
 await assert.rejects(run('Provider HTTP 503'), /history_unavailable/);
 const report = await run();
 assert.equal(report.facts.historyStatus, 'checked');
 assert.equal(report.facts.transfersAnalyzed, 0);
});

test('radar compares saved observations as of the latest report, including zero and exact cutoffs',()=>{
 const {radarComparison}=load('src/lib/monitor/radar.ts');
 const point=(id,day,score,extra={})=>({id,generated_at:new Date(Date.UTC(2026,10,day)).toISOString(),score,method:'v1',coverage:'monitoring_ofac_onchain',complete:true,verdict:'clean',...extra});
 const latest=point('now',20,19);
 const history=[latest,point('future',21,97),point('recent',19,20),point('wrong',13,45,{method:'v2'}),point('baseline',12,10),point('missing',10,null),point('old',4,0)];
 for(const chain of ['tron','bitcoin']){
   const wallet={chain,report_id:'now',history};
   assert.equal(radarComparison(wallet,1).delta,-1);
   assert.equal(radarComparison(wallet,7).baseline.id,'baseline');
   assert.equal(radarComparison(wallet,null).delta,19);
   assert.equal(radarComparison(wallet,30).baseline,undefined);
   assert.equal(radarComparison({...wallet,history:[latest,point('partial',10,0,{complete:false}),point('other',9,4,{coverage:'other'})]},1).delta,undefined);
   assert.equal(radarComparison({...wallet,history:[{...latest,verdict:'insufficient'}]},1).latest,undefined);
 }
});
test('monitor retains score changes in the same risk band only across comparable complete reports',()=>{
 const {reportChanges}=load('src/lib/storage/changes.ts');
 const report={flags:[],verdict:'clean',level:'low',score:5,complete:true,coverage:'monitoring_ofac_onchain',methodologyVersion:'v1'};
 assert.deepEqual(reportChanges(report,{...report,score:8}).risk,{before:'low',after:'low',previousScore:5,score:8});
 for(const patch of [{complete:false},{methodologyVersion:'v2'},{coverage:'other'}])assert.equal(reportChanges(report,{...report,score:8,...patch}).risk,undefined);
});
test('30-day radar timeline keeps missing and incompatible observations as gaps',()=>{
 const {radarTrend}=load('src/lib/monitor/radar.ts');
 const p=(day,score,extra={})=>({id:String(day),generated_at:new Date(Date.UTC(2026,10,day)).toISOString(),complete:true,verdict:'clean',method:'v1',coverage:'monitoring_ofac_onchain',score,...extra});
 const latest=p(30,40);
 const data=[p(-1,7),p(0,0),p(2,22,{method:'v2'}),p(7,28,{complete:false}),p(8,30),latest,p(31,90)];
 assert.deepEqual(radarTrend(data,latest,30).map(p=>p.score),[0,null,null,30,40]);
});
