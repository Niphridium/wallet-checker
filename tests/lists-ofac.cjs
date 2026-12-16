/* eslint-disable @typescript-eslint/no-require-imports */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
function load(file,resolve=require){const fixture={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(resolve,fixture,fixture.exports);return fixture.exports;}
const btc=load('src/lib/chains/bitcoin.ts'),tron=load('src/lib/chains/tron.ts');
const address=load('src/lib/chains/address.ts',n=>n==='./bitcoin'?btc:n==='./tron'?tron:require(n));
const listModel=load('src/lib/lists/model.ts');
const csv=load('src/lib/lists/csv.ts',n=>n==='@/lib/chains/address'?address:n==='./model'?listModel:require(n));
const valid='1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
test('CSV quoted separators, newline, escaped quotes and BOM',async()=>{
 const result=await csv.parsePersonalCsv(`\uFEFFaddress,label,reason,source,category\r\n${valid},"Test, label","line1\nline2","said ""hello""",trusted\r\n`);
 assert.equal(result.errors.length,0);assert.equal(result.rows[0].reason,'line1\nline2');assert.equal(result.rows[0].source,'said "hello"');assert.equal(result.rows[0].category,'trusted');
 assert.equal((await csv.parsePersonalCsv(`address;label\n${valid};Example`)).rows.length,1);
});
test('CSV checksum, duplicate and chain validation cannot be bypassed',async()=>{
 const r=await csv.parsePersonalCsv(`address,label,chain\n${valid},One,bitcoin\n${valid},Two,bitcoin\n${valid},Wrong,tron\n${valid.slice(0,-1)}U,Bad,bitcoin`);
 assert.equal(r.rows.length,1);assert.equal(r.duplicates,1);assert.equal(r.errors.length,2);
 await assert.rejects(csv.parsePersonalCsv(`address,label\n${valid},"unfinished`));
 await assert.rejects(csv.parsePersonalCsv('address,label\n'+Array(1001).fill(`${valid},x`).join('\n')));
});
test('Manual list mutations authenticate, normalize TRON and BTC, and preserve conflict and duplicate outcomes', async () => {
 const calls=[];
 const resolveFixture=name=>{
  if(name==='@/lib/chains/address')return address;
  if(name==='@/lib/chains/chain')return load('src/lib/chains/chain.ts',require);
  if(name==='@/lib/lists/csv')return csv;
  if(name==='@/lib/lists/model')return listModel;
  if(name==='@/lib/api/owner-route')return load('src/app/../lib/api/owner-route.ts',n=>n==='server-only'?{}:resolveFixture(n));
  if(name==='@/app/routes.manifest')return load('src/app/routes.manifest.ts',require);
  if(name==='@/lib/storage/server')return {
   storageConfigured:()=>true,
   requestOwner:async request=>request.headers.get('authorization') ? {id:request.headers.get('authorization')} : {refusal:'sign_in'},
   storageClient:()=>({rpc(name,args){
    calls.push({name,...args});
    return {single:async()=>({data:{outcome: args.p_owner==='foreign'?'not_found':args.p_action==='edit'?'conflict':args.p_row?.label==='Duplicate'?'already_exists':'saved',entry_id:entry}})};
   }}),
  };
  return require(name);
 };
 const route=load('src/app/api/lists/route.ts',resolveFixture);
 const entry='80100000-0000-4000-8000-000000000061';
 const tronAddress='TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm';
 const fields={category:'trusted',label:' Test label ',reason:' Source note ',source:'https://example.org/record'};
 const post=(body,owner='owner')=>route.POST(new Request('http://app.test/api/lists',{
  method:'POST',headers:owner?{Authorization:owner}:{},body:JSON.stringify(body),
 }));
 assert.equal((await post({action:'add',address:valid,fields},'')).status,401);
 assert.equal((await post({action:'add',address:'Tinvalid',fields})).status,400);
 assert.equal((await post({action:'add',address:valid,fields:{...fields,label:' '.repeat(3)}})).status,400);
 assert.deepEqual(calls,[]);
 for(const [source,chain,normalized] of [[`tron:${tronAddress}`,'tron',tronAddress],[`bitcoin:${valid}`,'bitcoin',valid]]) {
  const result=await post({action:'add',address:source,fields,owner:'foreign'});
  assert.equal(result.status,200);
  assert.deepEqual(calls.at(-1),{name:'mutate_wallet_personal_address',p_owner:'owner',p_action:'add',p_entry:null,p_updated_at:null,
   p_row:{...fields,chain,address:normalized,label:'Test label',reason:'Source note'}});
 }
 const duplicate=await post({action:'add',address:valid,fields:{...fields,label:'Duplicate'}});
 assert.equal(duplicate.status,409);
 assert.deepEqual(await duplicate.json(),{error:'already_exists',id:entry});
 const timestamp='2026-12-01T00:00:00.000001+00:00';
 const update={action:'edit',id:entry,updatedAt:timestamp,fields};
 assert.equal((await post(update,'foreign')).status,404);
 const conflict=await post(update);
 assert.equal(conflict.status,409);
 assert.equal((await conflict.json()).error,'conflict');
 assert.equal(calls.at(-1).p_updated_at,timestamp);
});
const parse=load('src/lib/ofac/parse.ts',n=>n==='@/lib/chains/address'?address:require(n));
const outbound=load('src/lib/outbound.ts',n=>n==='server-only'?{}:require(n));
const xml=`<?xml version="1.0"?><sdnList><publshInformation><Publish_Date>10/09/2026</Publish_Date></publshInformation><sdnEntry><uid>42</uid><lastName>Fixture entity</lastName><programList><program>TEST</program></programList><idList><id><idType>Digital Currency Address - XBT</idType><idNumber>${valid}</idNumber></id><id><idType>Digital Currency Address - TRX</idType><idNumber>TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3</idNumber></id></idList></sdnEntry></sdnList>`;
test('OFAC extracts official crypto entries for both chains and rejects truncated/empty data',async()=>{
 const result=await parse.parseOfacXml(xml);assert.equal(result.publishDate,'2026-10-09');assert.equal(result.bitcoin[valid].uid,42);assert.equal(Object.keys(result.tron).length,1);
 const aliasXml=xml.replace('<idList>', '<akaList><aka><firstName>First</firstName><lastName>Alias</lastName></aka><aka><lastName>First Alias</lastName></aka><aka><lastName>Fixture entity</lastName></aka></akaList><idList>');
 const withAliases=await parse.parseOfacXml(aliasXml);
 for(const chain of ['tron','bitcoin'])assert.deepEqual(Object.values(withAliases[chain])[0].aliases,['First Alias']);
 await assert.rejects(parse.parseOfacXml(xml.slice(0,-20)));await assert.rejects(parse.parseOfacXml(xml.replace('Digital Currency Address - XBT','Other ID')));
});
test('OFAC keeps a TRON address whatever currency it is listed under, and a Bitcoin address only as XBT or BTC',async()=>{
 const second='TUCsTq7TofTCJRRoHk6RvhMoS2mJLm5Yzq'; // public OFAC entry 45404, published as XBT
 const more=xml.replace('<idList>',`<idList><id><idType>Digital Currency Address - XBT</idType><idNumber>${second}</idNumber></id><id><idType>Digital Currency Address - BCH</idType><idNumber>1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2</idNumber></id>`);
 const result=await parse.parseOfacXml(more);
 assert.equal(result.tron[second].uid,42);
 assert.deepEqual(Object.keys(result.bitcoin),[valid]);
});
test('Personal monitoring changes detect labels but ignore bookkeeping dates',()=>{
 const {reportChanges}=load('src/programs/graph/radar/changes.ts',n=>n==='./rise'?load('src/programs/graph/radar/rise.ts'):require(n));const p={flags:[],verdict:'clean',level:'low',evidence:[],personalMatches:[{address:valid,category:'blacklist',label:'One',reason:'Reason',source:'Source',updated_at:'old'}]};
 assert.deepEqual(reportChanges(p,{...p,personalMatches:[{...p.personalMatches[0],updated_at:'new'}]}),{});
 assert.ok(reportChanges(p,{...p,personalMatches:[{...p.personalMatches[0],label:'Two'}]}).personalLists);
});
test('Failed OFAC refresh retains the previous stored snapshot',async()=>{
 const previous=await parse.parseOfacXml(xml);let replaced=false,recorded=false;
 const db={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{payload:previous,fetched_at:previous.fetchedAt},error:null})})}),upsert:async()=>{replaced=true;return {error:null};},update:()=>({eq:async()=>{recorded=true;return {error:null};}})})};
 const runtime=load('src/lib/ofac/runtime.ts',n=>n==='server-only'?{}:n==='@/lib/storage/server'?{storageClient:()=>db,storageConfigured:()=>true}:n==='@/lib/sources/ofac'?{OFAC_META:{},ofacLookup:()=>undefined}:n==='@/lib/sources/ofac-bitcoin'?{BITCOIN_OFAC_META:{},bitcoinOfacLookup:()=>undefined}:n==='./parse'?parse:n==='@/lib/outbound'?outbound:require(n));
 const real=global.fetch;global.fetch=async()=>new Response(xml.slice(0,-20));
 try{await assert.rejects(runtime.refreshOfac(true));assert.equal(replaced,false);assert.equal(recorded,true);assert.equal((await runtime.currentOfac('bitcoin')).lookup(valid).uid,42);}finally{global.fetch=real;}
});
test('OFAC refresh checks the official ZIP and falls back to XML when the archive is older',async()=>{
 const {zipSync,strToU8}=require('fflate');
 const prior=await parse.parseOfacXml(xml);
 for(const older of [false,true]){
  const zipped=zipSync({'SDN.XML':strToU8(older?xml.replace('10/09/2026','10/08/2026'):xml)});
  let saved;
  const db={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{payload:prior},error:null})})}),
    upsert:async row=>{saved=row.payload;return {error:null};}})};
  const runtime=load('src/lib/ofac/runtime.ts',n=>n==='server-only'?{}:n==='@/lib/storage/server'?{storageClient:()=>db}:
    n==='./parse'?parse:n==='@/lib/outbound'?outbound:n.startsWith('@/lib/sources/')?{}:require(n));
  const requested=[],real=global.fetch;
  try{
   global.fetch=async url=>{requested.push(url);return new Response(url.endsWith('ZIP')?zipped:xml)};
   await runtime.refreshOfac(true);
   assert.equal(requested.length,older?2:1);
   assert.equal(saved.publishDate,prior.publishDate);
   assert.equal(saved.sourceUrl,requested.at(-1));
   assert.deepEqual(saved.bitcoin,prior.bitcoin);
  }finally{global.fetch=real}
 }
});
test('CSV expiry distinguishes unchanged, cleared, valid and invalid calendar dates', async () => {
 const parse = (value) => csv.parsePersonalCsv(`address,label,valid_until\n${valid},Demo,${value}`);
 assert.equal((await parse('2028-02-29')).rows[0].valid_until, '2028-02-29');
 assert.equal((await parse('2027-02-29')).errors.length, 1);
 assert.equal((await parse('')).rows[0].valid_until, null);
 assert.equal(Object.hasOwn((await csv.parsePersonalCsv(`address,label\n${valid},Demo`)).rows[0], 'valid_until'), false);
});

const namedModel = load('src/lib/lists/named.ts');
const named = load('src/lib/lists/named-input.ts', key => {
 if (key === '@/lib/chains/address') return address;
 if (key === './csv') return csv;
 if (key === './named') return namedModel;
 return require(key);
});
test('named lists accept wallet addresses only and reject the removed entry kinds', async () => {
 const entry = raw => named.normalizeEntry(raw);
 assert.deepEqual(await entry({value: valid, reason: 'Demo', network: 'BTC'}),
  {kind: 'wallet_address', value: valid, chain: 'bitcoin', reason: 'Demo', valid_until: null});
 assert.equal((await entry({value: 'TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm'})).chain, 'tron');
 assert.equal(await entry({value: 'bad'}), undefined);
 assert.equal(await entry({value: valid, network: 'TRON'}), undefined);
 for (const [kind, value] of [['email','demo@example.com'],['phone','+12025550101'],['document_number','DEMO-ID-101'],
  ['ip','203.0.113.0/24'],['country','KZ'],['application','DEMO-KYC-101']]) {
  assert.equal(await entry({kind, value}), undefined, kind);
 }
 assert.equal(Object.hasOwn(namedModel, 'entryKinds'), false);
});
test('address CSV supports an optional header and rejects wrong networks, impossible dates and old kind rows', async () => {
 const parsed = await named.parseNamedCsv('address,reason,network,valid_until\n'+valid+',Demo,BTC,2028-02-29\n'+valid+',Demo,TRON,\n'+valid+',,,2027-02-29');
 assert.equal(parsed.rows.length, 1);
 assert.equal(parsed.rows[0].valid_until, '2028-02-29');
 assert.deepEqual(parsed.invalid,[2,3]);
 assert.equal((await named.parseNamedCsv(valid)).rows.length, 1);
 const legacy = await named.parseNamedCsv('kind,value,reason,network,valid_until\nwallet_address,'+valid+',Demo,BTC,\napplication,DEMO-KYC-101');
 assert.equal(legacy.rows.length, 0);
 assert.deepEqual(legacy.invalid,[1,2,3]);
});

/** The signed-in wrapper as a fixture: the owner is signed in, and a body without an action is the reply of `parse`. */
const ownerStub={
 ownerRoute:(_,__,fn)=>fn('owner'),
 ownerActionRoute:async(request,_path,_max,parse,handler)=>{const input=parse(await request.text());return input?.action===undefined?input:handler('owner',input);},
 parseJsonText:text=>{try{return JSON.parse(text);}catch{return null;}},
 privateJson:(data,status=200)=>({data,status}),
};
test('stored named list rows of removed kinds are ignored in search and exact wallet links', async () => {
 const list='c4bd34cd-cd40-4507-973c-4f21adaf888a';
 const stamp='2026-12-01T00:00:00Z';
 const wallet={id:'c4bd34cd-cd40-4507-973c-4f21adaf8881',kind:'wallet_address',value:valid,chain:'bitcoin',reason:'Kept',valid_until:null,created_at:stamp,total:3};
 const stored=[wallet,
  {id:'c4bd34cd-cd40-4507-973c-4f21adaf8882',kind:'email',value:'demo@example.com',chain:null,reason:'',valid_until:null,created_at:stamp,total:3},
  {id:'c4bd34cd-cd40-4507-973c-4f21adaf8883',kind:'document_number',value:null,chain:null,reason:'',valid_until:null,created_at:stamp,total:3}];
 const calls=[];
 let single=stored[1];
 const db={
  rpc(name,args){calls.push({name,args});return {data:stored}},
  from(){return {select(){return this},eq(){return this},maybeSingle(){return {data:single}}}},
 };
 const route=load('src/app/api/lists/named/route.ts',name=>{
  if(name==='@/lib/chains/address')return address;
  if(name==='@/lib/lists/model')return listModel;
  if(name==='@/lib/lists/named')return namedModel;
  if(name==='@/lib/lists/named-input')return named;
  if(name==='@/lib/storage/server')return {storageClient:()=>db};
  if(name==='@/lib/api/owner-route')return ownerStub;
  return require(name);
 });
 const post=body=>route.POST(new Request('https://example.org',{method:'POST',body:JSON.stringify(body)}));
 const found=await post({action:'search',list,query:'demo'});
 assert.equal(found.status,200);
 assert.deepEqual(found.data.rows,[{id:wallet.id,value:valid,chain:'bitcoin',reason:'Kept',created_at:stamp,valid_until:null}]);
 assert.ok(!JSON.stringify(found.data).includes('demo@example.com'));
 assert.deepEqual(calls.splice(0),[{name:'wallet_named_search_v2',args:{p_owner:'owner',p_list:list,p_kind:'wallet_address',p_search:'demo',p_hash:null,p_offset:0}}]);
 assert.equal((await post({action:'search',list,kind:'email'})).status,200);
 assert.equal(calls.splice(0)[0].args.p_kind,'wallet_address');
 assert.deepEqual((await post({action:'walletEntry',list,address:valid})).data,{rows:[],total:0});
 single=wallet;
 assert.equal((await post({action:'walletEntry',list,address:valid})).data.total,1);
 assert.equal((await post({action:'add',list,entry:{kind:'email',value:'demo@example.com'}})).status,400);
 assert.equal(calls.length,0);
});

test('Graph list status limits both sources to the owner and selected wallet, and fails closed', async () => {
 const calls=[];
 const named=load('src/lib/lists/named.ts');
 const db={
  from(table){
   const filters={table};calls.push(filters);
   return {select(){return this},eq(k,v){filters[k]=v;return this},
    maybeSingle(){return {data:null}},
    or(filter){filters.filter=filter;return {data:[{category:'trusted',label:'Personal'}]}}};
  },
  rpc(name,args){calls.push({name,args});return {data:[{category:'blacklist',label:'List'}]}}
 };
 const route=load('src/app/api/lists/named/route.ts',name=>{
  if(name==='@/lib/chains/address')return address;
  if(name==='@/lib/lists/model')return listModel;
  if(name==='@/lib/lists/named')return named;
  if(name==='@/lib/lists/named-input')return {namedInput:require('zod').z.object({})};
  if(name==='@/lib/storage/server')return {storageClient:()=>db};
  if(name==='@/lib/api/owner-route')return ownerStub;
  return require(name);
 });
 const read=value=>route.POST(new Request('https://example.org',{method:'POST',body:JSON.stringify({action:'walletStatus',address:value})}));
 assert.equal((await read('invalid')).status,400);assert.equal(calls.length,0);
 for(const [chain,wallet] of [['bitcoin',valid],['tron','TA4Wt1DUCqz6YegbnsmqsWC5uUfbdBqPxm']]){
  const res=await read(wallet);
  assert.deepEqual(res.data.matches.map(m=>m.category),['trusted','blacklist']);
  assert.deepEqual(calls.splice(0),[
   {table:'wallet_personal_addresses',owner_id:'owner',active:true,chain,address:wallet,filter:listModel.currentPersonalLabelFilter()},
   {name:'wallet_named_matches',args:{p_owner:'owner',p_chain:chain,p_addresses:[wallet]}}
  ]);
 }
 const list='c4bd34cd-cd40-4507-973c-4f21adaf888a',record='c4bd34cd-cd40-4507-973c-4f21adaf888b';
 const path=new URL(named.namedWalletPath(list,valid,record),'https://example.org');
 assert.deepEqual(Object.fromEntries(path.searchParams),{list,wallet:valid,record});
 const exact=await route.POST(new Request('https://example.org',{method:'POST',body:JSON.stringify({action:'walletEntry',address:valid,list,record})}));
 assert.deepEqual(exact.data,{rows:[],total:0});
 assert.deepEqual(calls.splice(0),[{table:'wallet_named_entries',owner_id:'owner',list_id:list,id:record,chain:'bitcoin',kind:'wallet_address',value:valid}]);
 db.rpc=()=>({error:{code:'unavailable'}});
 await assert.rejects(read(valid),/Wallet status unavailable/);
 assert.equal(listModel.currentPersonalLabelFilter(new Date('2026-12-03T23:59:59Z')),'valid_until.is.null,valid_until.gte.2026-12-03');
 assert.equal(listModel.currentPersonalLabelFilter(new Date('2026-12-04T00:00:00Z')),'valid_until.is.null,valid_until.gte.2026-12-04');
});
