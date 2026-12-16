// Explicit fixture accounts: no emails sent, cleaned up by exact IDs created in this run.
import { createClient } from '@supabase/supabase-js';
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile, stat, unlink } from 'node:fs/promises';
import assert from 'node:assert/strict';
// Creates and deletes accounts in the configured Supabase project: the site must be named explicitly.
const origin = process.env.VERIFY_SITE_URL;
if (!origin) throw new Error('Set VERIFY_SITE_URL to the site that uses this Supabase project');
const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const clients = [], users = [];
try {
  for (let n=0;n<2;n++) {
    const email=`wallet-checker-fixture-${randomUUID()}@example.com`, password=randomBytes(24).toString('hex');
    const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{test_fixture:true}});
    if(error)throw new Error('Fixture creation failed: '+error.code);
    users.push(data.user.id);
    const client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false}});
    const login=await client.auth.signInWithPassword({email,password});if(login.error)throw new Error('Fixture login failed');
    clients.push({client,token:login.data.session.access_token,email,password});
  }
  // Signed-in actions take only the ID of a stored public check.
  const check=await fetch(origin+'/api/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address:'TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3'}),signal:AbortSignal.timeout(240000)});assert.equal(check.status,200);
  const {id:checkId,report}=await check.json();
  const request=(path,options={},index=0)=>fetch(origin+path,{...options,headers:{'Content-Type':'application/json',Authorization:`Bearer ${clients[index].token}`,...options.headers},signal:AbortSignal.timeout(60000)});
  const unauth=await fetch(origin+'/api/account');assert.equal(unauth.status,401);
  assert.equal((await fetch(origin+'/api/lists')).status,401);
  const csv=`address,chain,category,label,reason,source\n${report.address},tron,blacklist,QA personal label,QA reason,Synthetic test\n${report.address},tron,blacklist,Duplicate ignored,Test,Test`;
  const preview=await request('/api/lists',{method:'POST',body:JSON.stringify({action:'preview',csv})});assert.equal(preview.status,200);const parsed=await preview.json();assert.equal(parsed.rows.length,1);assert.equal(parsed.duplicates,1);
  const imported=await request('/api/lists',{method:'POST',body:JSON.stringify({action:'import',csv})});assert.equal(imported.status,200);
  const ownList=await request('/api/lists');const ownRows=(await ownList.json()).rows;assert.equal(ownRows.length,1);
  assert.equal((await (await request('/api/lists',{},1)).json()).rows.length,0);
  assert.equal((await clients[1].client.from('wallet_personal_addresses').select('id')).data?.length ?? 0,0);
  const foreignRemoval=await request('/api/lists',{method:'POST',body:JSON.stringify({action:'remove',id:ownRows[0].id})},1);assert.equal(foreignRemoval.status,200);
  assert.equal((await (await request('/api/lists')).json()).rows.length,1);
  const badImport=await request('/api/lists',{method:'POST',body:JSON.stringify({action:'import',csv:'address,label\ninvalid,Wrong'})});assert.equal(badImport.status,422);
  const matches=await request('/api/personal-matches',{method:'POST',body:JSON.stringify({checkId})});assert.equal(matches.status,200);assert.equal((await matches.json()).matches[0].label,'QA personal label');
  assert.equal((await (await request('/api/personal-matches',{method:'POST',body:JSON.stringify({checkId})},1)).json()).matches.length,0);

  const save=await request('/api/account',{method:'POST',body:JSON.stringify({action:'save',checkId})});assert.equal(save.status,200);const saved=await save.json();
  const own=await request('/api/account');assert.equal(own.status,200);const ownData=await own.json();assert.equal(ownData.reports.length,1);
  const opened=await (await request('/api/account?report='+saved.id)).json();assert.equal(opened.requestedReport.report.personalMatches[0].label,'QA personal label');
  const other=await request('/api/account',{},1);assert.equal((await other.json()).reports.length,0);
  // Browser roles have no direct read right after 20261216120000_revoke_browser_reads.sql; before it, only own rows.
  const directOther=await clients[1].client.from('wallet_reports').select('id').eq('id',saved.id);assert.equal(directOther.data?.length ?? 0,0);
  const anon=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false}});assert.ok((await anon.from('wallet_reports').select('id')).error);assert.ok((await anon.from('wallet_personal_addresses').select('id')).error);assert.ok((await clients[0].client.rpc('import_wallet_personal_addresses',{p_owner:users[1],p_rows:[]})).error);
  const submitted=await request('/api/account',{method:'POST',body:JSON.stringify({action:'save',report:{...report,score:90}})});assert.equal(submitted.status,400);
  const immutable=await admin.from('wallet_reports').update({report:{...report,score:90}}).eq('id',saved.id);assert.ok(immutable.error);
  const pdf=await request(`/api/saved-reports/${saved.id}/pdf?lang=ru`);assert.equal(pdf.status,200);const bytes=Buffer.from(await pdf.arrayBuffer());assert.equal(bytes.subarray(0,5).toString(),'%PDF-');await writeFile('/private/tmp/wallet-checker-saved-live.pdf',bytes);
  assert.equal((await request(`/api/saved-reports/${saved.id}/pdf`,{},1)).status,404);
  const monitor=await request('/api/account',{method:'POST',body:JSON.stringify({action:'monitor',checkId})});assert.equal(monitor.status,200);
  const list=await request('/api/account');const data=await list.json();assert.equal(data.monitors.length,1);assert.equal(data.monitors[0].active,true);
  const foreignStop=await request('/api/account',{method:'POST',body:JSON.stringify({action:'stop',monitorId:data.monitors[0].id})},1);assert.equal(foreignStop.status,200);
  assert.equal((await admin.from('wallet_monitors').select('active').eq('id',data.monitors[0].id).single()).data.active,true);
  const stop=await request('/api/account',{method:'POST',body:JSON.stringify({action:'stop',monitorId:data.monitors[0].id})});assert.equal(stop.status,200);
  const crondenied=await fetch(origin+'/api/cron/monitor');assert.equal(crondenied.status,401);
  const cron=await fetch(origin+'/api/cron/monitor',{headers:{Authorization:`Bearer ${process.env.CRON_SECRET}`},signal:AbortSignal.timeout(240000)});assert.equal(cron.status,200);const cronResult=await cron.json();assert.equal(cronResult.failed,0);console.log(JSON.stringify({ofac:cronResult.ofac}));
  if(process.env.VERIFY_UI==='1'){await writeFile('/private/tmp/wallet-checker-qa-session.json',JSON.stringify({...clients[0],client:undefined,users,origin,report,checkId}),{mode:0o600});console.log('UI fixture ready');const end=Date.now()+600000;while(Date.now()<end){try{await stat('/private/tmp/wallet-checker-qa-done');break;}catch{await new Promise(r=>setTimeout(r,1000));}}}
  const remove=await request('/api/lists',{method:'POST',body:JSON.stringify({action:'remove',id:ownRows[0].id})});assert.equal(remove.status,200);assert.equal((await (await request('/api/lists')).json()).rows.length,0);
  console.log(JSON.stringify({status:'passed',checks:['authenticated save','owner isolation API and RLS','anonymous deny','submitted report refused','immutable snapshot','stored PDF','monitor start and stop','foreign stop has no effect','protected cron'],pdfBytes:bytes.length}));
} finally {
  for (const id of users) { const {error}=await admin.auth.admin.deleteUser(id);if(error)throw new Error('Fixture cleanup failed'); }
  for(const file of ['/private/tmp/wallet-checker-qa-session.json','/private/tmp/wallet-checker-qa-done']){try{await unlink(file);}catch{}}
  console.log('Fixture accounts cleaned up');
}
