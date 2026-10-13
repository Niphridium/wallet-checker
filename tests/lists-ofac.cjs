/* eslint-disable @typescript-eslint/no-require-imports */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
function load(file,resolve=require){const fixture={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(resolve,fixture,fixture.exports);return fixture.exports;}
const btc=load('src/lib/chains/bitcoin.ts'),tron=load('src/lib/chains/tron.ts');
const address=load('src/lib/chains/address.ts',n=>n==='./bitcoin'?btc:n==='./tron'?tron:require(n));
const csv=load('src/lib/lists/csv.ts',n=>n==='@/lib/chains/address'?address:require(n));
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
const parse=load('src/lib/ofac/parse.ts',n=>n==='@/lib/chains/address'?address:require(n));
const xml=`<?xml version="1.0"?><sdnList><publshInformation><Publish_Date>10/09/2026</Publish_Date></publshInformation><sdnEntry><uid>42</uid><lastName>Fixture entity</lastName><programList><program>TEST</program></programList><idList><id><idType>Digital Currency Address - XBT</idType><idNumber>${valid}</idNumber></id><id><idType>Digital Currency Address - TRX</idType><idNumber>TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3</idNumber></id></idList></sdnEntry></sdnList>`;
test('OFAC extracts official crypto entries for both chains and rejects truncated/empty data',async()=>{
 const result=await parse.parseOfacXml(xml);assert.equal(result.publishDate,'2026-10-09');assert.equal(result.bitcoin[valid].uid,42);assert.equal(Object.keys(result.tron).length,1);
 await assert.rejects(parse.parseOfacXml(xml.slice(0,-20)));await assert.rejects(parse.parseOfacXml(xml.replace('Digital Currency Address - XBT','Other ID')));
});
test('Personal monitoring changes detect labels but ignore bookkeeping dates',()=>{
 const {reportChanges}=load('src/lib/storage/changes.ts');const p={flags:[],verdict:'clean',level:'low',evidence:[],personalMatches:[{address:valid,category:'blacklist',label:'One',reason:'Reason',source:'Source',updated_at:'old'}]};
 assert.deepEqual(reportChanges(p,{...p,personalMatches:[{...p.personalMatches[0],updated_at:'new'}]}),{});
 assert.ok(reportChanges(p,{...p,personalMatches:[{...p.personalMatches[0],label:'Two'}]}).personalLists);
});
test('Failed OFAC refresh retains the previous stored snapshot',async()=>{
 const previous=await parse.parseOfacXml(xml);let replaced=false,recorded=false;
 const db={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{payload:previous,fetched_at:previous.fetchedAt},error:null})})}),upsert:async()=>{replaced=true;return {error:null};},update:()=>({eq:async()=>{recorded=true;return {error:null};}})})};
 const runtime=load('src/lib/ofac/runtime.ts',n=>n==='server-only'?{}:n==='@/lib/storage/server'?{storageClient:()=>db,storageConfigured:()=>true}:n==='@/lib/sources/ofac'?{OFAC_META:{},ofacLookup:()=>undefined}:n==='@/lib/sources/ofac-bitcoin'?{BITCOIN_OFAC_META:{},bitcoinOfacLookup:()=>undefined}:n==='./parse'?parse:require(n));
 const real=global.fetch;global.fetch=async()=>new Response(xml.slice(0,-20));
 try{await assert.rejects(runtime.refreshOfac(true));assert.equal(replaced,false);assert.equal(recorded,true);assert.equal((await runtime.currentOfac('bitcoin')).lookup(valid).uid,42);}finally{global.fetch=real;}
});
