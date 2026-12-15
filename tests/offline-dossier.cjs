/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash, webcrypto } = require('node:crypto');

function verifier() {
  const html = fs.readFileSync(path.join(__dirname, '../assets/verify-case.html'), 'utf8');
  const elements = new Map();
  const context = vm.createContext({
    matchTronReceipt: require("../src/lib/tron/receipt-proof.cjs").matchTronReceipt,
    fflate: require("fflate"), Blob, Uint8Array, crypto: webcrypto, URLSearchParams, location: { search: '?lang=en' }, navigator: { language: 'en' },
    document: { documentElement: {}, getElementById(id) {
      if (!elements.has(id)) elements.set(id, { textContent: '' });
      return elements.get(id);
    } },
  });
  const {verify,unpack} = vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1]+'\n({verify,unpack})',context);
  return async (files, hash, log) => {
    const entries=new Map();
    for(const f of files){
      if(entries.has(f.name))throw Error("duplicate");
      entries.set(f.name,new Uint8Array(await f.arrayBuffer()));
    }
    const bytes=require("fflate").zipSync(Object.fromEntries(entries));
    return verify(unpack(bytes),hash,log);
  };
}

const sha = data => createHash('sha256').update(data).digest('hex');
function file(name, body) {
  const f = new File([body],name);
  Object.defineProperty(f,'webkitRelativePath',{value:'case/'+name});
  return f;
}
function fixture({calc='case-history-units-v1', wrongSum=false, dangling=false, noHistory=false}={}) {
  const identity={caseId:'fixture',version:2,lang:'en'};
  const row={txId:'d'.repeat(64),direction:'incoming',amountUnits:'9007199254740993'};
  const run={id:'run',address:'A',chain:'tron',rows:noHistory?null:[row]};
  const files={
    'dossier.json':JSON.stringify({...identity,graph:{nodes:[{id:'A'}],edges:dangling?[{source:'A',target:'missing'}]:[]},
      paths:[], checks:[{...run,type:'deep_check'}]}),
    'dossier.pdf':'pdf','dossier.csv':'csv',
    'metrics.json':JSON.stringify({...identity,nodes:1,edges:0,paths:0,checks:[{id:'run',
      totals:noHistory?null:{count:1,incoming:wrongSum?'9007199254740992':row.amountUnits,outgoing:'0',self:'0'}}]}),
    'history.json':JSON.stringify({...identity,checks:[run]}),
  };
  const manifest=JSON.stringify({...identity,schema:1,scope:'saved-case',calculator:calc,
    files:Object.entries(files).map(([name,data])=>({name,size:Buffer.byteLength(data),sha256:sha(data)}))});
  return { files:[...Object.entries(files).map(([name,data])=>file(name,data)), file('manifest.json',manifest)], hash:sha(manifest) };
}

test('offline dossier verifies exact units, separates absent evidence and identifies unsupported methodology',async()=>{
  const verify=verifier();
  for(const options of [{},{noHistory:true},{calc:'future'}]) {
    const {files,hash}=fixture(options);
    const lines=[];
    await verify(files,hash,s=>lines.push(s));
    assert.match(lines[0],/Integrity matches/);
    if(options.calc) assert.deepEqual(lines.slice(1),['Unsupported format or methodology. Recalculation unavailable.']);
    else assert.match(lines.at(-1),options.noHistory?/without saved rows.*1$/:/recalculated totals.*1$/);
  }
});
test('offline verifier detects modified bytes, inconsistent sums, broken references, missing and extra files',async()=>{
  const verify=verifier();
  const {files,hash}=fixture();
  for(const input of [files.slice(1), [...files,file('extra','extra')], [...files,files[0]],
    files.map(f=>f.name==='dossier.pdf'?file('dossier.pdf','PDF'):f)]) {
    await assert.rejects(()=>verify(input,hash,()=>{}));
  }
  await assert.rejects(()=>verify(files,'f'.repeat(64),()=>{}),/checksum/);
  for(const options of [{wrongSum:true},{dangling:true}]) {
    const updated=fixture(options);
    await assert.rejects(()=>verify(updated.files,updated.hash,()=>{}));
  }
});

test('offline schema 2 replays the original TRON log even when modified amounts have a consistent new manifest',async()=>{
  const verify=verifier(), bytes=fixture().files;
  const originals={};
  for(const entry of bytes) originals[entry.name]=await entry.text();
  const manifest=JSON.parse(originals['manifest.json']);
  delete originals['manifest.json'];
  manifest.schema=2;
  const address='TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm', peer='TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
  const history=JSON.parse(originals['history.json']), dossier=JSON.parse(originals['dossier.json']);
  history.checks[0].address=address;
  dossier.checks[0].address=address;
  const [row]=history.checks[0].rows;
  Object.assign(row,{from:peer,to:address,timestamp:12345});
  const verified={runId:'run',txId:row.txId,block:40,savedAt:'2026-12-01T00:00:00Z',indexes:[1]};
  const sourceCaseId = '12f56601-23e1-4d58-a547-0c8aed625d87';
  dossier.importedFrom = { caseId: sourceCaseId, version: 5 };
  dossier.receiptReviews = [{ runId: 'run', version: 4, sourceCaseId, checkedAt: verified.savedAt,
    results: [{ txId: row.txId, status: 'matched' }] }];
  dossier.tronReceipts=[verified];
  originals['history.json']=JSON.stringify(history);
  originals['dossier.json']=JSON.stringify(dossier);
  const {default:bs58}=require('bs58');
  const topic=s=>Buffer.from(bs58.decode(s)).subarray(1,21).toString('hex').padStart(64,'0');
  for(const amount of [row.amountUnits,'9']){
    const raw=JSON.stringify({id:row.txId,receipt:{result:'SUCCESS'},blockNumber:40,blockTimeStamp:12345,log:[{},{
      address:'a614f803b6fd780986a42c78ec9c7f77e6ded13c',topics:['ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',topic(peer),topic(address)],
      data:BigInt(amount).toString(16).padStart(64,'0')}]});
    const name='receipt-'+sha(raw)+'.json';
    const files={...originals,[name]:raw,'receipts.json':JSON.stringify({caseId:dossier.caseId,version:dossier.version,lang:'en',
      source:'https://api.trongrid.io/walletsolidity/gettransactioninfobyid',decoder:'tron-usdt-log-v1',entries:[{...verified,file:name}]})};
    manifest.files=Object.entries(files).map(([name,data])=>({name,size:Buffer.byteLength(data),sha256:sha(data)}));
    files['manifest.json']=JSON.stringify(manifest);
    const lines=[];
    const run=()=>verify(Object.entries(files).map(([n,b])=>file(n,b)),sha(files['manifest.json']),s=>lines.push(s));
    if(amount===row.amountUnits){await run();assert.ok(lines.some(s=>s.includes('saved receipts · 1 / 1')));}
    else await assert.rejects(run,/does not match its TronGrid receipt/);
  }
});

test('offline schema 3 verifies disputed events against the original receipt and identifies legacy decisions', async () => {
  const verify=verifier(), base=fixture();
  const original={};
  for(const f of base.files) original[f.name]=await f.text();
  const manifest=JSON.parse(original['manifest.json']), dossier=JSON.parse(original['dossier.json']);
  delete original['manifest.json'];
  const txId='a'.repeat(64), from='TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm', to='TA9pkx4DFxrEw8JZzUtyDrh2uAat1LDuJL';
  const {default:bs58}=require('bs58');
  const topic=s=>Buffer.from(bs58.decode(s)).subarray(1,21).toString('hex').padStart(64,'0');
  const log={address:'a614f803b6fd780986a42c78ec9c7f77e6ded13c',topics:[
    'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',topic(from),topic(to)],data:'4'.padStart(64,'0')};
  const source=JSON.stringify({id:txId,receipt:{result:'SUCCESS'},blockNumber:4,blockTimeStamp:12345,log:[{},log]});
  const decision={mode:'verify',txId,eventIndex:1,match:{block:4,blockTime:12345,receiptHash:sha(source),
    observation:{from,to,amountUnits:'4'}}};
  async function check(row, sources, schema=3) {
    const files={...original,'dossier.json':JSON.stringify({...dossier,transferDecisions:[row]})};
    if(sources) files['event-receipts.json']=JSON.stringify({caseId:dossier.caseId,version:dossier.version,lang:'en',decoder:'tron-usdt-log-v1',sources});
    const m=JSON.stringify({...manifest,schema,files:Object.entries(files).map(([name,data])=>({name,size:Buffer.byteLength(data),sha256:sha(data)}))});
    files['manifest.json']=m;
    const lines=[];
    await verify(Object.entries(files).map(([name,body])=>file(name,body)),sha(m),line=>lines.push(line));
    return lines.join('\n');
  }
  assert.match(await check(decision,{[txId]:source}),/enclosed receipts · 1 \/ 1/);
  assert.match(await check({...decision,match:{...decision.match,receiptHash:undefined}},undefined,1),/enclosed receipts · 0 \/ 1/);
  for(const altered of [{...decision,eventIndex:0},{...decision,match:{...decision.match,blockTime:23456}},
    {...decision,match:{...decision.match,observation:{from,to,amountUnits:'6'}}}]) {
    await assert.rejects(()=>check(altered,{[txId]:source}));
  }
  await assert.rejects(()=>check(decision,{}));
  await assert.rejects(()=>check(decision,{[txId]:source,extra:source}));
  await assert.rejects(()=>check(decision,undefined,1));
});
