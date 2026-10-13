import 'server-only';
import {storageClient,storageConfigured} from '@/lib/storage/server';
import {OFAC_META,ofacLookup} from '@/lib/sources/ofac';
import {BITCOIN_OFAC_META,bitcoinOfacLookup} from '@/lib/sources/ofac-bitcoin';
import {OFAC_URL,parseOfacXml,type OfacSnapshot} from './parse';
import type {Chain} from '@/lib/risk/types';
import type {OfacEntry} from '@/lib/sources/ofac';
let cache:{at:number;data:OfacSnapshot|null}|undefined;
export async function currentOfac(chain:Chain){
 if(!cache||Date.now()-cache.at>60000){
  let data:OfacSnapshot|null=null;
  if(storageConfigured())try{const result=await storageClient().from('wallet_source_snapshots').select('payload').eq('id','ofac').maybeSingle();if(result.error)throw result.error;data=result.data?.payload??null;}catch{/* Bundled snapshot remains available when storage is down. */}
  cache={at:Date.now(),data};
 }
 const snapshot=cache.data;
 if(snapshot){const entries=snapshot[chain];return {available:Date.now()-Date.parse(snapshot.fetchedAt)<7*86400000,publishDate:snapshot.publishDate,count:Object.keys(entries).length,lookup:(address:string):OfacEntry|undefined=>entries[address]};}
 const meta=chain==='tron'?{available:true,publishDate:OFAC_META.publishDate,count:OFAC_META.tronAddressCount}:BITCOIN_OFAC_META;
 // The fallback file's publication date cannot establish a recent successful refresh.
 return {...meta,available:meta.available&&!!meta.publishDate&&Date.now()-Date.parse(meta.publishDate)<7*86400000,lookup:chain==='tron'?ofacLookup:bitcoinOfacLookup};
}
export async function refreshOfac(force=false){
 const db=storageClient();const {data,error}=await db.from('wallet_source_snapshots').select('payload,fetched_at').eq('id','ofac').maybeSingle();if(error)throw new Error('OFAC storage unavailable');
 if(!force&&data&&Date.now()-Date.parse(data.fetched_at)<20*3600000)return {updated:false,publishDate:data.payload.publishDate};
 try{
  const response=await fetch(OFAC_URL,{cache:'no-store',signal:AbortSignal.timeout(180000)});if(!response.ok)throw new Error(`OFAC HTTP ${response.status}`);
  if(Number(response.headers.get('content-length'))>50000000)throw new Error('OFAC file too large');
  const snapshot=await parseOfacXml(await response.text());
  if(data){if(snapshot.publishDate<data.payload.publishDate)throw new Error('OFAC publication moved backwards');for(const chain of ['tron','bitcoin'] as const)if(Object.keys(snapshot[chain]).length<Object.keys(data.payload[chain]).length/2)throw new Error('OFAC address count dropped unexpectedly');}
  const {error}=await db.from('wallet_source_snapshots').upsert({id:'ofac',payload:snapshot,fetched_at:snapshot.fetchedAt,last_attempt_at:snapshot.fetchedAt,last_error:null});if(error)throw new Error('OFAC save failed');
  cache={at:Date.now(),data:snapshot};return {updated:true,publishDate:snapshot.publishDate,tron:Object.keys(snapshot.tron).length,bitcoin:Object.keys(snapshot.bitcoin).length};
 }catch(e){await db.from('wallet_source_snapshots').update({last_attempt_at:new Date().toISOString(),last_error:'Refresh failed; previous snapshot retained'}).eq('id','ofac');throw e;}
}
