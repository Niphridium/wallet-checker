import 'server-only';
import {storageClient} from '@/lib/storage/server';
import type {RiskReport} from '@/lib/risk/types';
import type {PersonalRow} from './csv';
export type PersonalMatch=PersonalRow & {scope:'address'|'counterparty';updated_at:string};
export async function personalMatches(owner:string,report:RiskReport):Promise<PersonalMatch[]> {
 const addresses=[report.address,...report.counterparties.map(p=>p.address)];
 const {data,error}=await storageClient().from('wallet_personal_addresses').select('chain,address,category,label,reason,source,updated_at').eq('owner_id',owner).eq('chain',report.chain).eq('active',true).in('address',addresses);
 if(error)throw new Error('Personal list unavailable');return (data??[]).map(r=>({...r,scope:r.address===report.address?'address':'counterparty'})) as PersonalMatch[];
}
export async function withPersonalMatches(owner:string,report:RiskReport):Promise<RiskReport>{return {...report,personalMatches:await personalMatches(owner,report)};}
