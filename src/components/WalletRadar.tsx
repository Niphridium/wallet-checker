"use client";

import { useEffect, useState } from "react";
import type { Counterparty } from "@/lib/risk/types";
import type { Session } from "@supabase/supabase-js";
import { browserStorage } from "@/lib/storage/browser";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { hasRadarScore, radarComparison, radarTrend, type RadarPoint, type RadarWallet } from "@/lib/monitor/radar";
import { ReportInvestigationLinks } from "./ReportInvestigationLinks";

const control = "min-h-10 rounded-lg border border-rule bg-paper px-3 py-2 text-sm";
const link = "text-sm text-brand underline";
const signed = (value: number) => value > 0 ? "+" + value : String(value);
const short = (address: string) => address.slice(0, 5) + "…" + address.slice(-5);

export function WalletRadar({url, publicKey, lang}: {url:string; publicKey:string; lang:Lang}) {
  const client = browserStorage(url, publicKey);
  const [session,setSession] = useState<Session | null>();
  useEffect(() => {
    const {data} = client.auth.onAuthStateChange((_event,current) => setSession(current));
    return () => data.subscription.unsubscribe();
  },[client]);
  if (session === undefined) return <p role="status">{lang === "ru" ? "Проверяем вход…" : "Checking session…"}</p>;
  if (!session) return <a className={link} href={href("/account",lang) + "?" + new URLSearchParams({next:href("/radar",lang)})}>{lang === "ru" ? "Войти через кабинет" : "Sign in through your account"}</a>;
  return <RadarView key={session.user.id} token={session.access_token} lang={lang}/>;
}

function RadarView({token,lang}: {token:string;lang:Lang}) {
  const ru = lang === "ru";
  const [wallets,setWallets] = useState<RadarWallet[]>();
  const [failed,setFailed] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const [period,setPeriod] = useState("1");
  const [chain,setChain] = useState("");
  const [text,setText] = useState("");
  const [source,setSource] = useState("all");
  const [chosen,setChosen] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/monitoring/radar",{headers:{Authorization:"Bearer " + token},cache:"no-store",signal:controller.signal})
      .then(async res => { if (!res.ok) throw Error(); const data = await res.json(); if (!controller.signal.aborted) {setWallets(data.wallets);setFailed(false);} })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  },[token,attempt]);

  if (failed) return <div role="status">{ru ? "Радар временно недоступен. " : "Radar is unavailable. "}<button className={link} onClick={() => {setFailed(false);setAttempt(attempt+1);}}>{ru ? "Повторить" : "Retry"}</button></div>;
  if (!wallets) return <p role="status">{ru ? "Загружаем историю…" : "Loading history…"}</p>;
  if (!wallets.length) return <p>{ru ? "Здесь появятся кошельки из ваших сохранённых отчётов и мониторинга. " : "Wallets from your saved reports and monitoring appear here. "}<a className={link} href={href("/monitoring",lang)}>{ru ? "Добавить адрес" : "Add address"}</a></p>;
  const needle = text.trim().toLowerCase();
  const days = period === "all" ? null : Number(period);
  const rows = wallets.filter(w => (source === "all" || (source === "monitor" ? w.active : Boolean(w.report_id))) && (!chain || chain === w.chain) &&
    (w.address.toLowerCase().includes(needle) || w.label?.toLowerCase().includes(needle)))
    .map(w => ({w,...radarComparison(w,days)}))
    .sort((a,b) => (b.delta ?? -Infinity) - (a.delta ?? -Infinity) || a.w.address.localeCompare(b.w.address));
  const selected = rows.find(row => row.w.id === chosen) ?? rows[0];
  const chooseWallet = (id: string) => {
    setChosen(id);
    if (window.matchMedia("(max-width: 767px)").matches) document.getElementById("radar-selected")?.scrollIntoView({block:"start"});
  };
  const noHistory = ru ? "Недостаточно истории" : "Insufficient history";
  const positive = rows.filter(row => (row.delta ?? 0) > 0).length;
  // Keep labelled rays distinct. The complete list remains available below the map.
  const mapRows = rows.slice(0, 8);
  if (selected && !mapRows.includes(selected)) mapRows[mapRows.length - 1] = selected;

  return <div className="space-y-5">
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm">{ru ? "Период сравнения" : "Comparison period"}<select className={control} value={period} onChange={e=>setPeriod(e.target.value)}>
        <option value="1">{ru ? "24 часа" : "24 hours"}</option>{[3,7,14].map(n=><option key={n} value={n}>{n} {ru ? (n === 3 ? "дня" : "дней") : "days"}</option>)}<option value="all">{ru ? "Вся история" : "All history"}</option>
      </select></label>
      <label className="grid gap-1 text-sm">{ru ? "Сеть" : "Network"}<select className={control} value={chain} onChange={e=>setChain(e.target.value)}>
        <option value="">{ru ? "Все сети" : "All networks"}</option><option value="tron">TRON</option><option value="bitcoin">BTC</option>
      </select></label>
      <label className="grid grow gap-1 text-sm">{ru ? "Имя или адрес" : "Name or address"}<input type="search" className={control} value={text} onChange={e=>setText(e.target.value)}/></label>
      <label className="grid gap-1 text-sm">{ru ? "Источник" : "Source"}<select className={control} value={source} onChange={e=>setSource(e.target.value)}>
        <option value="all">{ru ? "Все мои кошельки" : "All my wallets"}</option>
        <option value="saved">{ru ? "С сохранённым отчётом" : "With a saved report"}</option>
        <option value="monitor">{ru ? "Активный мониторинг" : "Active monitoring"}</option>
      </select></label>
    </div>

    <p role="status" className="text-sm text-ink-soft">{ru ? "Кошельков" : "Wallets"} · {rows.length}　 {ru ? "Риск вырос" : "Risk increased"} · {positive}　 {ru ? "Без сравнения" : "Without comparison"} · {rows.filter(row=>row.delta===undefined).length}</p>
    {!rows.length && <p>{ru ? "По этим фильтрам кошельков нет." : "No wallets match these filters."}</p>}
    {selected && <div className="grid gap-4 md:grid-cols-[1fr_minmax(17rem,0.8fr)]">
      <figure className="glass rounded-xl border border-rule p-4">
        <h2 className="mb-1 text-lg font-semibold">{ru ? "Карта кошельков" : "Wallet map"}</h2>
        <figcaption className="text-xs text-ink-soft">{ru ? "Длина луча показывает балл риска. Пунктир — оценка отсутствует." : "Ray length shows risk score. A dashed ray means no score."}</figcaption>
        {rows.length > mapRows.length && <p className="text-xs text-ink-soft">{ru ? "На карте" : "On map"} · {mapRows.length} / {rows.length}</p>}
        <svg viewBox="0 0 400 320" className="mx-auto w-full max-w-xl" role="group" aria-label={ru ? "Карта риска" : "Risk map"}>
          {[0,25,50,75,100].map(n=><circle key={n} cx={200} cy={160} r={22+n} stroke="currentColor" strokeOpacity=".14" fill="none"/>)}
          {[25,50,75,100].map(n=><text key={n} x={202+n+22} y={156} fill="currentColor" opacity=".6" fontSize={8}>{n}</text>)}
          {mapRows.map((row,i)=>{
            const angle = 2*Math.PI*i/mapRows.length - Math.PI/2;
            const r = 22+(row.latest?.score ?? 0), x=200+Math.cos(angle)*r, y=160+Math.sin(angle)*r;
            const color = row.latest ? row.w.level === "high" ? "var(--danger, #ff8177)" : row.w.level === "medium" ? "var(--warn, #e7b04d)" : "var(--brand)" : "var(--ink-soft)";
            return <g key={row.w.id} tabIndex={0} role="button" aria-label={row.w.label || row.w.address} aria-pressed={row.w.id===selected.w.id}
              onClick={()=>chooseWallet(row.w.id)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();chooseWallet(row.w.id);}}} className="cursor-pointer">
              <title>{row.w.label || row.w.address} · {row.latest?.score ?? "—"}</title>
              <line x1={200} y1={160} x2={x} y2={y} stroke={color} strokeWidth={row.w.id === selected.w.id ? 3 : 1.5} strokeDasharray={row.latest ? undefined : "3 3"}/>
              <circle cx={x} cy={y} r={12} fill="transparent"/><circle cx={x} cy={y} r={row.w.id===selected.w.id?6:4} fill={color}/>
              <text x={200+Math.cos(angle)*144} y={160+Math.sin(angle)*144+4} textAnchor="middle" fill="currentColor" fontSize={10}>{short(row.w.address)}</text>
            </g>;
          })}
        </svg>
      </figure>
      <RadarWalletCard key={selected.w.id} wallet={selected.w} days={days} token={token} lang={lang} />
    </div>}
    {rows.length>0 && <section><h2 className="mb-2 text-lg font-semibold">{ru ? "Изменение по кошелькам" : "Risk changes by wallet"}</h2>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-ink-soft">{(ru?["Кошелёк","Сеть","Балл","Изменение"]:["Wallet","Network","Score","Change"]).map(t=><th className="p-2" key={t}>{t}</th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={row.w.id} className="border-t border-rule"><td className="p-2"><button className={link} onClick={()=>chooseWallet(row.w.id)}>{row.w.label || short(row.w.address)}</button></td><td className="p-2">{row.w.chain==="tron"?"TRON":"BTC"}</td><td className="p-2">{row.latest?.score ?? "—"}</td><td className="p-2">{row.delta === undefined ? noHistory : signed(row.delta)}</td></tr>)}</tbody>
      </table></div></section>}
  </div>;
}

function RadarWalletCard({wallet, days, token, lang}: {wallet:RadarWallet; days:number | null; token:string; lang:Lang}) {
  const ru = lang === "ru";
  const points = [...wallet.history].reverse();
  const [pointId, setPointId] = useState(wallet.report_id);
  const [playing, setPlaying] = useState(false);
  const index = Math.max(0, points.findIndex(point => point.id === pointId));
  const reportId = points[index]?.id ?? wallet.report_id;
  const nextId = points[index + 1]?.id;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      if (nextId) setPointId(nextId);
      else setPlaying(false);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [nextId, playing]);
  const selected = radarComparison({...wallet, report_id:reportId}, days);
  const date = (value:string) => fmtDateTime(value,lang) + " UTC";
  const noHistory = ru ? "Недостаточно истории" : "Insufficient history";
  return (
      <section id="radar-selected" style={{scrollMarginTop:"5rem"}} aria-label={ru ? "Выбранный кошелёк" : "Selected wallet"} className="glass space-y-3 rounded-xl p-5">
        <h2 className="break-words text-xl font-semibold">{wallet.label || short(wallet.address)}</h2><p className="break-all font-mono text-sm">{wallet.chain==="tron"?"TRON":"BTC"} · {wallet.address}</p>
        <p className="text-xs text-ink-soft">{wallet.active ? (ru ? "Мониторинг включён" : "Monitoring active") : wallet.monitored ? (ru ? "Мониторинг приостановлен" : "Monitoring paused") : (ru ? "Сохранённый кошелёк" : "Saved wallet")}</p>
        <p className="text-sm">{ru ? "Балл риска" : "Risk score"}　<strong>{selected.latest?.score ?? "—"}</strong></p>
        {points[index] && <p className="text-xs text-ink-soft">{date(points[index].generated_at)}</p>}
        <p>{selected.baseline ? <>{selected.baseline.score} → {selected.latest?.score}　<strong>{signed(selected.delta!)}</strong><br/><span className="text-xs text-ink-soft">{date(selected.baseline.generated_at)} — {date(selected.latest!.generated_at)}</span></> : noHistory}</p>
        {reportId && <div className="flex flex-wrap gap-2"><ReportInvestigationLinks lang={lang} source={{kind:"saved",id:reportId}}/></div>}
        <div className="flex flex-wrap gap-3">{selected.baseline && <a className={link} href={href("/account?report="+selected.baseline.id+"#saved-report",lang)}>{ru ? "Предыдущий снимок" : "Comparison snapshot"}</a>}
          {reportId && <a className={link} href={href("/account?report="+reportId+"#saved-report",lang)}>{index === points.length-1 ? (ru ? "Последний снимок" : "Latest snapshot") : (ru ? "Открыть этот снимок" : "Open this snapshot")}</a>}</div>
        {points.length > 1 && <div className="space-y-2 rounded-lg border border-rule p-3">
          <label className="block text-sm">{ru ? "Снимок кошелька" : "Wallet snapshot"}
            <input type="range" min={0} max={points.length-1} value={index} className="block min-h-8 w-full accent-brand"
              aria-valuetext={date(points[index].generated_at)} onChange={event => { setPlaying(false); setPointId(points[Number(event.target.value)].id); }} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <time dateTime={points[index].generated_at}>{date(points[index].generated_at)}</time>
            <button type="button" className={control} aria-pressed={playing} onClick={() => {
              if (!playing && index === points.length - 1) setPointId(points[0].id);
              setPlaying(!playing);
            }}>{playing ? (ru ? "Пауза" : "Pause") : (ru ? "Проиграть историю" : "Play history")}</button>
          </div>
        </div>}
        {selected.latest && <ScoreTrend history={wallet.history} latest={selected.latest} lang={lang}/>}
        {!!wallet.history.length && <details><summary className="cursor-pointer text-sm">{ru ? "История оценок" : "Score history"} · {wallet.history.length}</summary>
          <ol className="mt-2 max-h-52 space-y-2 overflow-auto text-sm">{wallet.history.map(point=><li key={point.id}>
            <a className={link} href={href("/account?report="+point.id+"#saved-report",lang)}>{date(point.generated_at)}</a> · {hasRadarScore(point) ? point.score : "—"}
          </li>)}</ol>
        </details>}
        {reportId && <RadarPeers key={reportId} address={wallet.address} reportId={reportId} token={token} lang={lang}/>}

      </section>
  );
}

function ScoreTrend({history,latest,lang}: {history:RadarPoint[];latest:RadarPoint;lang:Lang}) {
  const days = 30;
  const end = Date.parse(latest.generated_at);
  const span = days * 86_400_000;
  const points = radarTrend(history,latest,days);
  if (points.filter(point => point.score !== null).length < 2) return null;
  const label = lang === "ru" ? "Балл за 30 дней до выбранного снимка" : "Score in the 30 days ending at the selected snapshot";
  const x = (time:number) => 28 + 264 * (time - (end - span)) / span;
  const y = (score:number) => 68 - .58 * score;
  const axisDate = (time:number) => new Intl.DateTimeFormat(lang, {day:"numeric",month:"short",timeZone:"UTC"}).format(time);
  return <figure className="rounded-lg border border-rule p-3">
    <figcaption className="mb-2 text-sm">{label}</figcaption>
    <svg viewBox="0 0 304 88" role="img" aria-label={label} className="w-full">
      {[0,50,100].map(tick=><g key={tick}>
        <line x1="26" x2="292" y1={y(tick)} y2={y(tick)} stroke="currentColor" opacity=".15"/>
        <text x="20" y={y(tick)+3} fill="currentColor" textAnchor="end" fontSize="8">{tick}</text>
      </g>)}
      {points.map((point,index)=>{
        if (point.score === null) return null;
        const previous = points[index-1];
        return <g key={point.id}>
          {previous && previous.score !== null && <line x1={x(previous.time)} y1={y(previous.score)} x2={x(point.time)} y2={y(point.score)} stroke="var(--brand)" strokeWidth="1.6"/>}
          <circle cx={x(point.time)} cy={y(point.score)} r="2.6" fill="var(--brand)"><title>{axisDate(point.time)} · {point.score}</title></circle>
        </g>;
      })}
      <text x="28" y="84" fontSize="9" fill="currentColor">{axisDate(end-span)}</text>
      <text x="292" y="84" fontSize="9" fill="currentColor" textAnchor="end">{axisDate(end)}</text>
    </svg>
  </figure>;
}

function RadarPeers({address,reportId,token,lang}: {address:string;reportId:string;token:string;lang:Lang}) {
  const [open,setOpen] = useState(false);
  const [peers,setPeers] = useState<Counterparty[]>();
  const [failed,setFailed] = useState(false);
  const [category, setCategory] = useState("all");
  const ru = lang === "ru";
  useEffect(() => {
    if (!open || peers) return;
    const controller = new AbortController();
    fetch("/api/risk-reports?id=" + reportId,{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:controller.signal})
      .then(async res => {
        if (!res.ok) throw Error();
        const {snapshot} = await res.json();
        if (!controller.signal.aborted) {
          setPeers(snapshot.report.counterparties ?? []);
          setFailed(false);
        }
      }).catch(() => {if (!controller.signal.aborted) setFailed(true);});
    return () => controller.abort();
  },[open,peers,reportId,token]);
  const groups = new Map<string, Counterparty[]>();
  for (const party of peers ?? []) {
    const tags = new Set(party.serviceLabels ?? []);
    if (party.flags?.includes("OFAC_SDN")) tags.add("OFAC SDN");
    if (party.flags?.includes("USDT_FROZEN")) tags.add(ru ? "Заморозка USDT" : "USDT freeze");
    if (!tags.size) tags.add(ru ? "Без метки" : "Unlabelled");
    for (const tag of tags) {
      const members = groups.get(tag) ?? [];
      members.push(party);
      groups.set(tag, members);
    }
  }
  const visiblePeers = category === "all" ? peers ?? [] : groups.get(category) ?? [];
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm">{ru ? "Связи выбранного снимка" : "Connections in this snapshot"}</summary>
    {open && (peers ? peers.length ? <div className="mt-2">
      <div className="rounded-lg border border-rule bg-paper p-3">
        <p className="text-xs text-ink-soft">{ru ? "Прямые контрагенты по меткам" : "Direct counterparties by label"}</p>
        <button type="button" className="my-2 rounded-lg border border-brand px-2 py-1 font-mono text-sm" aria-pressed={category === "all"} onClick={()=>setCategory("all")}>{short(address)} · {peers.length}</button>
        <div role="group" aria-label={ru ? "Группы контрагентов" : "Counterparty groups"} className="ml-3 grid gap-1 border-l border-rule pl-3">
          {Array.from(groups).sort((a,b)=>b[1].length-a[1].length || a[0].localeCompare(b[0])).map(([tag,members])=>
            <button key={tag} type="button" aria-pressed={category===tag} onClick={()=>setCategory(category===tag?"all":tag)}
              className="flex min-h-9 items-center justify-between gap-2 rounded-md px-2 text-left text-sm hover:bg-surface aria-pressed:bg-surface aria-pressed:text-brand">
              <span>{tag}</span><span>{members.length}</span>
            </button>)}
        </div>
      </div>
      {!visiblePeers.length && <p className="mt-2 text-sm">{ru ? "В снимке нет контрагентов этой категории." : "No counterparties in this category in the snapshot."}</p>}
      <ul className="mt-2 max-h-52 space-y-2 overflow-auto text-sm">{visiblePeers.map(party=><li key={party.address}>
      <span className="break-all font-mono">{party.address}</span> · {ru ? "транзакций" : "transactions"} {party.txCount}
      {party.serviceLabels?.length ? " · "+party.serviceLabels.join(", ") : ""}
    </li>)}</ul></div> : <p className="text-sm">{ru ? "В этом снимке нет сохранённых контрагентов." : "This snapshot contains no saved counterparties."}</p>
      : <p role="status" className="text-sm">{failed ? (ru ? "Не удалось открыть снимок. Сверните и откройте список ещё раз." : "Snapshot unavailable. Close and reopen this list to retry.") : (ru ? "Открываем снимок…" : "Opening snapshot…")}</p>)}
  </details>;
}
