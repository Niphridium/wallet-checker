/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, imports = {}, transport, env = {}) {
  const target = path.join(__dirname, '..', file);
  const { outputText } = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', 'fetch', 'process', outputText)(specifier =>
    Object.hasOwn(imports, specifier) ? imports[specifier] : require(specifier), fixture, fixture.exports, transport, { env });
  return fixture.exports;
}

const digest = load('src/lib/monitor/digest-text.ts');
const env = { WALLET_ALERT_EMAIL_ENABLED:'true', WALLET_RESEND_KEY:'fixture', WALLET_ALERT_FROM:'alerts@example.org', CRON_SECRET:'fixture' };
const user = {email:'reader@example.org', email_confirmed_at:'2026-12-01'};
const mail = (transport,config=env)=>load('src/lib/integrations/alert-email.ts',{'server-only':{}, '../monitor/digest-text':digest},transport,config);
const generation='10000000-0000-4000-8000-000000000001';
test('email consent requires a verified account and refuses supplied destinations',async()=>{
 const api=mail();
 assert.equal(mail(null,{}).emailConfig(),null);
 assert.equal(mail(null,{...env,WALLET_ALERT_EMAIL_ENABLED:'false'}).emailConfig(),null);
 assert.equal(api.confirmedRecipient({email:user.email}),null);
 let current=user, entry;
 const route=load('src/app/api/integrations/alert-email/route.ts',{
  '@/lib/cases/server':{caseRequest:(_,fn)=>fn('owner',current), caseBody:body=>body,caseResponse: (body,status=200)=>({body,status})},
  '@/lib/integrations/alert-email':api,
  '@/lib/storage/server':{storageClient:()=>({from:()=>({insert:async data=>{entry=data;return {};}})})},
 });
 const body={action:'enable',locale:'ru',confirm:true};
 assert.equal((await route.POST({...body,to:'other@example.org'})).status,400);
 assert.equal((await route.POST({...body,confirm:false})).status,400);
 current={email:user.email};
 assert.equal((await route.POST(body)).status,403);
 assert.equal(entry,undefined);
 current=user;
 assert.equal((await route.POST(body)).status,201);
 assert.deepEqual(entry,{owner_id:'owner',email_hash:api.confirmedRecipient(user).hash,locale:'ru'});
});
test('digest worker checks consent, owner, cursor, recipient and provider acknowledgement',async()=>{
 for (const mode of ['disabled','changed','cancelled','empty','rejected','timeout','accepted']) {
  const calls=[], writes=[];
  const api=mail(async(url,init)=>{
   calls.push({url,init});
   if(mode==='timeout')throw Error('offline');
   return Response.json(mode==='rejected'?{}:{id:generation});
  },mode==='disabled'?{}:env);
  const claim={owner_id:'owner',lease:'lease',generation,cutoff:'2026-12-03T06:00:00Z'};
  const db={
   rpc:async()=>({data:[claim]}),
   auth:{admin:{getUserById:async()=>({data:{user}})}},
   from:table=>({
    select(){return this;},match(m){assert.deepEqual(m,{owner_id:'owner',generation,lease:'lease'});return this;},
    eq(k,v){assert.equal(table,'wallet_monitor_events');assert.equal(v,k==='owner_id'?'owner':'new');return this;},
    gte(k,v){assert.equal(v,'start');return this;},lt(k,v){assert.equal(v,claim.cutoff);return {count:mode==='empty'?0:2};},
    gt(){this.final=true;return this;},
    maybeSingle(){return {data:this.final&&mode==='cancelled'?null:{since_at:'start',locale:'ru',email_hash:mode==='changed'?'other':api.confirmedRecipient(user).hash}};},
    update(patch){writes.push(patch);return this;},
   }),
  };
  const worker=load('src/app/api/cron/alert-email/route.ts',{
   '@/lib/integrations/alert-email':api,'@/lib/storage/server':{storageClient:()=>db},
  },null,env);
  assert.equal((await worker.GET(new Request('https://local.test'))).status,401);
  const result=await worker.GET(new Request('https://local.test',{headers:{authorization:'Bearer fixture'}}));
  if(['disabled','changed','cancelled','empty'].includes(mode)){
   assert.deepEqual(calls,[]);assert.deepEqual(writes,[]);continue;
  }
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.resend.com/emails');
  const {headers,body,redirect}=calls[0].init;
  assert.equal(redirect,'error');
  assert.equal(headers['Idempotency-Key'],'wallet-alert/'+generation+'/2026-12-03');
  assert.deepEqual(JSON.parse(body),{from:env.WALLET_ALERT_FROM,to:[user.email],...digest.digestText(true,2)});
  assert.match(JSON.parse(body).text,/мониторинга: 2/);
  assert.equal(result.status,mode==='accepted'?200:503);
  if(mode==='accepted')assert.equal(writes[0].since_at,claim.cutoff);
  else assert.deepEqual(writes,[{last_failed:true}]);
 }
});
