'use client';
import {useEffect,useState} from 'react';
import {fmtDate,type Lang} from '@/lib/i18n';
export function OfacStatus({lang,fallback}:{lang:Lang;fallback:string}){
 const [data,setData]=useState<{publishDate:string;tron:number;bitcoin:number;available:boolean}>();
 useEffect(()=>{let current=true;fetch('/api/ofac-status').then(async r=>{if(r.ok){const d=await r.json();if(current)setData(d);}}).catch(()=>{});return()=>{current=false;};},[]);
 if(!data)return <>{fallback}</>;return <>{lang==='ru'?'OFAC:':'OFAC:'} {data.tron} TRON · {data.bitcoin} Bitcoin · {fmtDate(Date.parse(data.publishDate),lang,'long')}{!data.available&&(lang==='ru'?' · требуется обновление':' · refresh required')}</>;
}
