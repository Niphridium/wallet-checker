import {NextResponse} from 'next/server';
import {resolveSubmittedReport} from '@/lib/storage/check-snapshots';
import {requestOwner} from '@/lib/storage/server';
import {personalMatches} from '@/lib/lists/server';
import {clientIp,rateLimit} from '@/lib/rate-limit';
export async function POST(request:Request){
 if(!rateLimit(`matches:${clientIp(request.headers)}`,30).ok)return NextResponse.json({error:'Too many requests'},{status:429});
 const owner=await requestOwner(request);if(!owner)return NextResponse.json({error:'Sign in required'},{status:401});
 const text=await request.text();if(text.length>300000)return NextResponse.json({error:'Report too large'},{status:413});
 try{const body=JSON.parse(text);const report=await resolveSubmittedReport(body);if(!report)return NextResponse.json({error:'Snapshot unavailable'},{status:'checkId' in body?404:400});return NextResponse.json({matches:await personalMatches(owner.id,report)},{headers:{'Cache-Control':'private, no-store'}});}catch{return NextResponse.json({error:'Personal list unavailable'},{status:503});}
}
