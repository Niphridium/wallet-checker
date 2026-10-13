/* eslint-disable @typescript-eslint/no-require-imports */
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const ts=require('typescript');
function load(file,resolve=require){const fixtureModule={exports:{}};const source=ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;new Function('require','module','exports',source)(resolve,fixtureModule,fixtureModule.exports);return fixtureModule.exports;}
const {isValidBitcoinAddress}=load('src/lib/chains/bitcoin.ts');
test('Bitcoin Base58, Bech32 and Bech32m mainnet checksums',async()=>{
 for(const address of ['1BoatSLRHtKNngkdXEeobR76b53LETtpyT','3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy','BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4','BC1SW50QGDZ25J','bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y'])assert.equal(await isValidBitcoinAddress(address),true,address);
 for(const address of ['1BoatSLRHtKNngkdXEeobR76b53LETtpyU','bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3tq','bc1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4','tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7','bc1sw50qa3jx3s'])assert.equal(await isValidBitcoinAddress(address),false,address);
});
const {bitcoinFacts}=load('src/lib/risk/bitcoin-facts.ts');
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
test('Signed snapshots reject edits and expiration',()=>{
 const old={...process.env};process.env.SUPABASE_URL='https://example.com';process.env.SUPABASE_SECRET_KEY='fixture-secret';process.env.SUPABASE_PUBLISHABLE_KEY='fixture-public';
 const storage=load('src/lib/storage/server.ts',n=>n==='server-only'?{}:require(n));const report={generatedAt:new Date().toISOString(),score:5};
 const signature=storage.signReport(report);assert.equal(storage.verifyReport(report,signature),true);assert.equal(storage.verifyReport({...report,score:90},signature),false);assert.equal(storage.verifyReport(report,'x'),false);
 const expired={...report,generatedAt:new Date(Date.now()-3600000).toISOString()};assert.equal(storage.verifyReport(expired,storage.signReport(expired)),false);
 for(const key of ['SUPABASE_URL','SUPABASE_SECRET_KEY','SUPABASE_PUBLISHABLE_KEY']){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}
});
test('Monitoring remains quiet for unchanged data and detects risk and new transactions',()=>{
 const {reportChanges}=load('src/lib/storage/changes.ts');const report={flags:[],verdict:'clean',level:'low',score:5,evidence:[{txId:'old'}]};assert.deepEqual(reportChanges(report,{...report,generatedAt:'later'}),{});
 const changed=reportChanges(report,{...report,level:'high',score:90,verdict:'service',flags:[{code:'SERVICE_MATCH',severity:'high',params:{name:'fixture'}}],evidence:[{txId:'new'},{txId:'old'}]});assert.equal(changed.risk.after,'high');assert.deepEqual(changed.transactions,['new']);
});
