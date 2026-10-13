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
const heuristics = load('src/lib/risk/heuristics.ts', require);
function engine(opts = {}) {
 const reject = async () => { throw Error('fixture outage'); };
 return load('src/lib/risk/engine.ts', name => {
  if (name === 'server-only') return {};
  if (name === './scoring') return load('src/lib/risk/scoring.ts',require);
  if (name === './bitcoin-engine') return {buildBitcoinReport:async()=>{throw Error('Unexpected Bitcoin fixture');}};
  if (name === '@/lib/sources/services') return { SERVICE_META: {count: 1, importedAt:'2026-10-11'}, serviceLookup: a => (opts.service && a === 'target') || (opts.serviceParty && a === 'party0') ? ['Fixture service'] : [] };
  if (name === '@/lib/risk/heuristics') return heuristics;
  if (name === '@/lib/sources/opensanctions') return { screenWallet: () => opts.screeningError ? reject() : null };
  if (name === '@/lib/ofac/runtime') return { currentOfac: async () => ({ available:true, publishDate:'2026-10-09', count:341, lookup:a => opts.sanctioned && a === 'target' ? {name:'Fixture',uid:1,programs:[]} : undefined }) };
  if (name === '@/lib/sources/ofac') return { OFAC_META: { publishDate: '2026-10-09', tronAddressCount: 341 }, ofacLookup: a => opts.sanctioned && a === 'target' ? { name: 'Fixture', uid: 1, programs: [] } : undefined };
  if (name === '@/lib/tron/client') return {
   USDT_CONTRACT: 'contract',
   getAccount: opts.outage ? reject : async () => ({ exists: true, createTime: opts.createTime ?? Date.now() - 100 * 86400000, trxBalance: 1 }),
   getUsdtBalance: opts.outage || opts.balanceError ? reject : async () => 100,
   getUsdtTransfers: opts.outage ? reject : async () => Array.from({ length: opts.parties ?? 1 }, (_, i) => ({ txId: `tx${i}`, from: `party${i}`, to: 'target', amount: opts.amount ?? 100, timestamp: opts.transferTime ?? Date.now() })),
   isUsdtBlacklisted: opts.outage ? reject : async a => { if (opts.partyError && a !== 'target') return reject(); return opts.frozen && a === 'target'; },
  };
  throw Error(name);
 });
}
test('provider outage is insufficient, activation unknown', async () => {
 const r = await engine({ outage: true }).buildReport('target');
 assert.equal(r.complete, false); assert.equal(r.verdict, 'insufficient'); assert.equal(r.facts.activated, undefined);
});
test('counterparty errors are visible and invalidate clean verdict', async () => {
 const r = await engine({ partyError: true }).buildReport('target');
 assert.equal(r.verdict, 'insufficient'); assert.equal(r.counterparties[0].blacklistStatus, 'error');
 assert.equal(r.sources.find(s => s.id === 'tether_blacklist').status, 'error');
});
test('balance failure and optional enabled screening failure are incomplete', async () => {
 for (const opts of [{balanceError: true}, {screeningError: true}]) {
  const r = await engine(opts).buildReport('target'); assert.equal(r.verdict, 'insufficient');
 }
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
 for (const lang of ['ru', 'en']) {
  const document = ReportDocument({ report:r, lang, meta:{ reportHash:'fixture', onlineUrl:'https://example.com/report/fixture' }});
  const text = JSON.stringify(document);
  assert.ok(text.includes(lang === 'ru' ? 'Недостаточно данных' : 'Insufficient data'));
  assert.ok(text.includes(lang === 'ru' ? 'Tether: ошибка проверки' : 'Tether: check failed'));
  const buffer = await renderer.renderToBuffer(document);
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-'); assert.ok(buffer.length > 5000);
  fs.writeFileSync(path.join(require('node:os').tmpdir(), `wallet-checker-incomplete-${lang}.pdf`), buffer);
 }
});
test('TronGrid Approval events are not counted as USDT transfers', async () => {
 const client = load('src/lib/tron/client.ts', name => name === 'server-only' ? {} : require(name));
 const realFetch = global.fetch;
 const row = (type, value) => ({ transaction_id: type, type, from: 'party', to: 'target', value, block_timestamp: 1 });
 global.fetch = async () => new Response(JSON.stringify({ data: [row('Transfer', '5000000'), row('Approval', (2n ** 256n - 1n).toString())], meta: {} }));
 try {
  const txs = await client.getUsdtTransfers('target');
  assert.deepEqual(txs.map(t => [t.txId, t.amount]), [['Transfer', 5]]);
 } finally { global.fetch = realFetch; }
});


test('service matches use integrated score without claiming sanctions', async () => {
 const r = await engine({service: true}).buildReport('target');
 assert.equal(r.verdict, 'service'); assert.equal(r.level, 'high');
 const graph = load('src/lib/risk/graph.ts', require).buildGraph(r);
 assert.equal(graph.nodes[0].label, 'Fixture service');
 assert.equal(r.flags.find(f => f.code === 'SERVICE_MATCH').params.name, 'Fixture service');
 assert.ok(!r.flags.some(f => f.code === 'OFAC_SDN_MATCH'));
 const linked = await engine({serviceParty: true}).buildReport('target');
 assert.equal(linked.verdict, 'medium'); assert.deepEqual(linked.counterparties[0].serviceLabels, ['Fixture service']);
 const dust = await engine({serviceParty: true, amount:0}).buildReport('target');
 assert.ok(!dust.flags.some(f => f.code === 'SERVICE_COUNTERPARTY'));
});
test('actual TRON service index resolves imported addresses exactly', () => {
 const db = require('../data/services-tron.json');
 const services = load('src/lib/sources/services.ts', name => name === 'server-only' ? {} : db);
 // The real lists are not in the repository; CI runs on the synthetic sample.
 assert.equal(services.SERVICE_META.count, db.sample ? Object.keys(db.addresses).length : 24181);
 for (const a of Object.keys(db.addresses).filter((a,i) => i % 997 === 0)) {
  assert.deepEqual(services.serviceLookup(a), [...new Set(db.addresses[a].map(e => e.label))]);
 }
 const first = Object.keys(db.addresses)[0];
 assert.deepEqual(services.serviceLookup(first.toLowerCase()), []);
 assert.deepEqual(services.serviceLookup('bc1-fixture'), []);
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
   if(name==='@/lib/storage/browser')return {};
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
 const r=await engine({parties:400,createTime:Date.now()-100*86400000}).buildReport('target');
 assert.equal(r.facts.windowTruncated,true);
 assert.ok(r.facts.firstSeen);
 assert.ok(!r.flags.some(f=>f.code==='NEW_ADDRESS'||f.code==='YOUNG_ADDRESS'));
});

test('source text keeps snapshot time on cached output and explains low-level warnings in RU/EN', () => {
 const ru=load('src/lib/i18n/ru.ts',require).ru;
 const en=load('src/lib/i18n/en.ts',require).en;
 const dict=lang=>lang==='ru'?ru:en;
 const text=load('src/lib/i18n/report.ts',name=>name==='@/lib/i18n'?{getDict:dict}:require(name));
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
