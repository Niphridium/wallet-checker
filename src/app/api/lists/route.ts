import {NextResponse} from 'next/server';
import {requestOwner,storageClient,storageConfigured} from '@/lib/storage/server';
import {parsePersonalCsv} from '@/lib/lists/csv';
import {clientIp,rateLimit} from '@/lib/rate-limit';
export async function GET(request:Request){
 if(!storageConfigured())return NextResponse.json({error:'Storage unavailable'},{status:503});
 const owner=await requestOwner(request);if(!owner)return NextResponse.json({error:'Sign in required'},{status:401});
 const {data,error}=await storageClient().from('wallet_personal_addresses').select('id,chain,address,category,label,reason,source,updated_at').eq('owner_id',owner.id).eq('active',true).order('updated_at',{ascending:false}).limit(5000);
 return error?NextResponse.json({error:'List unavailable'},{status:503}):NextResponse.json({rows:data},{headers:{'Cache-Control':'private, no-store'}});
}
export async function POST(request:Request){
 if(!storageConfigured())return NextResponse.json({error:'Storage unavailable'},{status:503});
 if(!rateLimit(`lists:${clientIp(request.headers)}`,15).ok)return NextResponse.json({error:'Too many requests'},{status:429});
 const owner=await requestOwner(request);if(!owner)return NextResponse.json({error:'Sign in required'},{status:401});
 if(Number(request.headers.get('content-length'))>600000)return NextResponse.json({error:'CSV too large'},{status:413});
 const text=await request.text();if(text.length>600000)return NextResponse.json({error:'CSV too large'},{status:413});
 try{
  const body=JSON.parse(text);const db=storageClient();
  if(body.action==='remove'&&typeof body.id==='string'){
   const {error}=await db.from('wallet_personal_addresses').update({active:false}).eq('id',body.id).eq('owner_id',owner.id);
   if(error)throw error;return NextResponse.json({ok:true});
  }
  if(!['preview','import'].includes(body.action)||typeof body.csv!=='string')return NextResponse.json({error:'Invalid request'},{status:400});
  const parsed=await parsePersonalCsv(body.csv);
  if(body.action==='preview')return NextResponse.json(parsed,{headers:{'Cache-Control':'private, no-store'}});
  if(parsed.errors.length||!parsed.rows.length)return NextResponse.json({error:'Correct CSV errors before import',...parsed},{status:422});
  const {data,error}=await db.rpc('import_wallet_personal_addresses',{p_owner:owner.id,p_rows:parsed.rows});
  if(error)return NextResponse.json({error:'Import failed. Maximum 5000 active addresses.'},{status:503});
  return NextResponse.json({imported:data,duplicates:parsed.duplicates});
 }catch(e){return NextResponse.json({error:e instanceof Error?e.message:'Invalid CSV'},{status:400});}
}
