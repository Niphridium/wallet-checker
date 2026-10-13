"use client";
import { useState } from "react";
import { browserStorage } from "@/lib/storage/browser";
import { href, type Lang } from "@/lib/i18n";
import type { RiskReport } from "@/lib/risk/types";
export function SaveReport({ report, signature, url, publicKey, lang }: { report: RiskReport; signature: string; url: string; publicKey: string; lang: Lang }) {
  const [message,setMessage]=useState(''); const [busy,setBusy]=useState(false); const ru=lang==='ru';
  async function save(action: 'save'|'monitor') {
    setBusy(true);setMessage('');
    const {data}=await browserStorage(url,publicKey).auth.getSession();
    if(!data.session){window.location.assign(href('/account',lang));return;}
    try {
      const response=await fetch('/api/account',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${data.session.access_token}`},body:JSON.stringify({action,report,signature})});
      if(!response.ok)throw new Error();
      setMessage(action==='save'?(ru?'Отчёт сохранён в кабинете.':'Report saved to your account.'):(ru?'Мониторинг включён. Изменения появятся в кабинете.':'Monitoring enabled. Changes will appear in your account.'));
    }catch{setMessage(ru?'Не удалось сохранить. Повтори проверку; максимум 5 адресов в мониторинге.':'Could not save. Recheck the address; monitoring is limited to 5 addresses.');}
    finally{setBusy(false);}
  }
  return <div className="mt-4"><div className="flex flex-wrap gap-2"><button disabled={busy} onClick={()=>void save('save')} className="rounded-lg border border-rule px-4 py-3 text-sm hover:border-brand disabled:opacity-50">{ru?'Сохранить отчёт':'Save report'}</button><button disabled={busy||!report.complete} onClick={()=>void save('monitor')} className="rounded-lg border border-rule px-4 py-3 text-sm hover:border-brand disabled:opacity-50">{ru?'Следить за адресом':'Monitor address'}</button><a className="px-3 py-3 text-sm text-ink-soft underline" href={href('/account',lang)}>{ru?'Мои отчёты':'My reports'}</a></div>{message&&<p className="mt-2 text-sm text-warn" role="status">{message}</p>}</div>;
}
