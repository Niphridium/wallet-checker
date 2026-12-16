"use client";

import { useEffect, useState } from "react";
import type { Counterparty } from "@/lib/risk/types";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { hasRadarScore, radarComparison, radarTrend, type RadarPoint, type RadarWallet } from "@/lib/monitor/radar";
import { ReportInvestigationLinks } from "./ReportInvestigationLinks";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Select } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";

const signed = (value: number) => value > 0 ? "+" + value : String(value);
const short = (address: string) => address.slice(0, 5) + "…" + address.slice(-5);

/** Изменения риска по кошелькам владельца. Состояние входа и просьбу войти показывает MonitoredWallets ниже на той же странице. */
export function WalletRadar({url, publicKey, lang}: {url:string; publicKey:string; lang:Lang}) {
  const session = useBrowserSession(url, publicKey);
  if (!session) return null;
  return <section aria-labelledby="radar-changes" className="space-y-5">
    <h2 id="radar-changes" className="type-h2">{lang === "ru" ? "Изменение риска" : "Risk changes"}</h2>
    <RadarView key={session.user.id} token={session.access_token} lang={lang}/>
  </section>;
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
    ownerFetch("/api/monitoring/radar", token, { signal:controller.signal })
      .then(async res => { if (!res.ok) throw Error(); const data = await res.json(); if (!controller.signal.aborted) {setWallets(data.wallets);setFailed(false);} })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  },[token,attempt]);

  if (failed) return <Notice kind="error" live title={ru ? "Радар не загрузился" : "The radar did not load"}
    action={<Button size="sm" onClick={() => {setFailed(false);setAttempt(attempt+1);}}>{ru ? "Повторить" : "Retry"}</Button>}>
    {ru ? "Сохранённые отчёты и адреса не изменились. Повторите загрузку." : "Your saved reports and addresses are unchanged. Try loading again."}
  </Notice>;
  if (!wallets) return <p role="status" className="text-ink-soft">{ru ? "Загружаем историю…" : "Loading history…"}</p>;
  if (!wallets.length) return <EmptyState title={ru ? "Изменений пока нет" : "No changes yet"}
    text={ru ? "Здесь появятся кошельки из ваших сохранённых отчётов и адресов под наблюдением. Добавьте адрес — проверим его в ближайшее ежедневное окно."
      : "Wallets from your saved reports and watched addresses appear here. Add an address and we will check it in the next daily window."} />;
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
      <label className="grid gap-1 text-sm">{ru ? "Период сравнения" : "Comparison period"}<Select value={period} onChange={e=>setPeriod(e.target.value)}>
        <option value="1">{ru ? "24 часа" : "24 hours"}</option>{[3,7,14].map(n=><option key={n} value={n}>{n} {ru ? (n === 3 ? "дня" : "дней") : "days"}</option>)}<option value="all">{ru ? "Вся история" : "All history"}</option>
      </Select></label>
      <label className="grid gap-1 text-sm">{ru ? "Сеть" : "Network"}<Select value={chain} onChange={e=>setChain(e.target.value)}>
        <option value="">{ru ? "Все сети" : "All networks"}</option><option value="tron">TRON</option><option value="bitcoin">BTC</option>
      </Select></label>
      <label className="grid grow gap-1 text-sm">{ru ? "Имя или адрес" : "Name or address"}<Input type="search" value={text} onChange={e=>setText(e.target.value)}/></label>
      <label className="grid gap-1 text-sm">{ru ? "Источник" : "Source"}<Select value={source} onChange={e=>setSource(e.target.value)}>
        <option value="all">{ru ? "Все мои кошельки" : "All my wallets"}</option>
        <option value="saved">{ru ? "С сохранённым отчётом" : "With a saved report"}</option>
        <option value="monitor">{ru ? "Активный мониторинг" : "Active monitoring"}</option>
      </Select></label>
    </div>

    <ul role="status" className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-ink-soft tabular-nums">
      <li>{ru ? "Кошельков" : "Wallets"} · {rows.length}</li>
      <li>{ru ? "Риск вырос" : "Risk increased"} · {positive}</li>
      <li>{ru ? "Без сравнения" : "Without comparison"} · {rows.filter(row=>row.delta===undefined).length}</li>
    </ul>
    <DataTable caption={ru ? "Изменение риска по кошелькам" : "Risk changes by wallet"} rows={rows} rowKey={row => row.w.id}
      empty={<EmptyState title={ru ? "Нет совпадений" : "No matches"} text={ru ? "По этим фильтрам кошельков нет. Измените период, сеть или поиск." : "No wallets match these filters. Change the period, network or search."} />}
      columns={[
        { key: "wallet", header: ru ? "Кошелёк" : "Wallet", primary: true, render: row => <Button variant="quiet" size="sm" aria-pressed={row.w.id === selected?.w.id}
          className="-ml-3 max-w-full break-all text-left" onClick={() => chooseWallet(row.w.id)}>{row.w.label || short(row.w.address)}</Button> },
        { key: "chain", header: ru ? "Сеть" : "Network", render: row => chainLabel(row.w.chain) },
        { key: "score", header: ru ? "Балл" : "Score", align: "right", render: row => <span className="tabular-nums">{row.latest?.score ?? "—"}</span> },
        { key: "change", header: ru ? "Изменение" : "Change", align: "right", render: row => <span className="tabular-nums">{row.delta === undefined ? noHistory : signed(row.delta)}</span> },
      ]} />
    {selected && <>
      <RadarWalletCard key={selected.w.id} wallet={selected.w} days={days} token={token} lang={lang} />
      <Disclosure tone="panel" summary={ru ? "Карта" : "Map"}>
      <figure className="rounded-md border border-rule bg-surface p-4">
        <figcaption className="text-sm text-ink-soft">{ru ? "Длина луча показывает балл риска. Пунктир — оценка отсутствует." : "Ray length shows risk score. A dashed ray means no score."}</figcaption>
        {rows.length > mapRows.length && <p className="text-sm text-ink-soft">{ru ? "На карте" : "On map"} · {mapRows.length} / {rows.length}</p>}
        <svg viewBox="0 0 400 320" className="mx-auto w-full max-w-xl" role="group" aria-label={ru ? "Карта риска" : "Risk map"}>
          {[0,25,50,75,100].map(n=><circle key={n} cx={200} cy={160} r={22+n} stroke="currentColor" strokeOpacity=".14" fill="none"/>)}
          {[25,50,75,100].map(n=><text key={n} x={202+n+22} y={156} fill="currentColor" opacity=".6" fontSize={8}>{n}</text>)}
          {mapRows.map((row,i)=>{
            const angle = 2*Math.PI*i/mapRows.length - Math.PI/2;
            const r = 22+(row.latest?.score ?? 0), x=200+Math.cos(angle)*r, y=160+Math.sin(angle)*r;
            const color = row.latest ? row.w.level === "high" ? "var(--danger)" : row.w.level === "medium" ? "var(--warn)" : "var(--brand)" : "var(--ink-soft)";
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
      </Disclosure>
    </>}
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
      <section id="radar-selected" aria-label={ru ? "Выбранный кошелёк" : "Selected wallet"} className="scroll-mt-20 space-y-3 rounded-md border border-rule bg-surface p-5">
        <h3 className="type-h3 break-words">{wallet.label || short(wallet.address)}</h3><p className="break-all font-mono text-sm" translate="no">{chainLabel(wallet.chain)} · {wallet.address}</p>
        <p className="text-sm text-ink-soft">{wallet.active ? (ru ? "Мониторинг включён" : "Monitoring active") : wallet.monitored ? (ru ? "Мониторинг приостановлен" : "Monitoring paused") : (ru ? "Сохранённый кошелёк" : "Saved wallet")}</p>
        <p className="text-sm">{ru ? "Балл риска" : "Risk score"} · <strong className="tabular-nums">{selected.latest?.score ?? "—"}</strong></p>
        {points[index] && <p className="text-sm text-ink-soft">{date(points[index].generated_at)}</p>}
        <p className="tabular-nums">{selected.baseline ? <>{selected.baseline.score} → {selected.latest?.score} · <strong>{signed(selected.delta!)}</strong><br/><span className="text-sm text-ink-soft">{date(selected.baseline.generated_at)} — {date(selected.latest!.generated_at)}</span></> : noHistory}</p>
        {reportId && <div className="flex flex-wrap gap-2"><ReportInvestigationLinks lang={lang} source={{kind:"saved",id:reportId}}/></div>}
        <div className="flex flex-wrap gap-3">{selected.baseline && <a className="link text-sm" href={href("/account?report="+selected.baseline.id+"#saved-report",lang)}>{ru ? "Отчёт для сравнения" : "Comparison report"}</a>}
          {reportId && <a className="link text-sm" href={href("/account?report="+reportId+"#saved-report",lang)}>{index === points.length-1 ? (ru ? "Последний отчёт" : "Latest report") : (ru ? "Открыть этот отчёт" : "Open this report")}</a>}</div>
        {points.length > 1 && <div className="space-y-2 rounded-md border border-rule p-3">
          <label className="block text-sm">{ru ? "Сохранённый отчёт по дате" : "Saved report by date"}
            <input type="range" min={0} max={points.length-1} value={index} className="block min-h-8 w-full accent-brand"
              aria-valuetext={date(points[index].generated_at)} onChange={event => { setPlaying(false); setPointId(points[Number(event.target.value)].id); }} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <time dateTime={points[index].generated_at}>{date(points[index].generated_at)}</time>
            <Button size="sm" aria-pressed={playing} onClick={() => {
              if (!playing && index === points.length - 1) setPointId(points[0].id);
              setPlaying(!playing);
            }}>{playing ? (ru ? "Пауза" : "Pause") : (ru ? "Проиграть историю" : "Play history")}</Button>
          </div>
        </div>}
        {selected.latest && <ScoreTrend history={wallet.history} latest={selected.latest} lang={lang}/>}
        {!!wallet.history.length && <Disclosure summary={ru ? "История оценок" : "Score history"} count={wallet.history.length}>
          <ol className="max-h-52 space-y-2 overflow-auto text-sm">{wallet.history.map(point=><li key={point.id}>
            <a className="link text-sm" href={href("/account?report="+point.id+"#saved-report",lang)}>{date(point.generated_at)}</a> · {hasRadarScore(point) ? point.score : "—"}
          </li>)}</ol>
        </Disclosure>}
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
  const label = lang === "ru" ? "Балл за 30 дней до выбранного отчёта" : "Score in the 30 days ending at the selected report";
  const x = (time:number) => 28 + 264 * (time - (end - span)) / span;
  const y = (score:number) => 68 - .58 * score;
  const axisDate = (time:number) => new Intl.DateTimeFormat(lang, {day:"numeric",month:"short",timeZone:"UTC"}).format(time);
  return <figure className="rounded-md border border-rule p-3">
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
    ownerFetch("/api/risk-reports?id=" + reportId, token, { signal:controller.signal })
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
    <summary className="flex min-h-11 cursor-pointer items-center font-medium">{ru ? "Связи в этом отчёте" : "Connections in this report"}</summary>
    {open && (peers ? peers.length ? <div className="mt-2">
      <div className="rounded-md border border-rule bg-paper p-3">
        <p className="text-sm text-ink-soft">{ru ? "Прямые контрагенты по меткам" : "Direct counterparties by label"}</p>
        <Button size="sm" className="my-2 font-mono aria-pressed:border-accent" aria-pressed={category === "all"} onClick={()=>setCategory("all")}>{short(address)} · {peers.length}</Button>
        <div role="group" aria-label={ru ? "Группы контрагентов" : "Counterparty groups"} className="ml-3 grid gap-1 border-l border-rule pl-3">
          {Array.from(groups).sort((a,b)=>b[1].length-a[1].length || a[0].localeCompare(b[0])).map(([tag,members])=>
            <Button key={tag} variant="quiet" size="sm" aria-pressed={category===tag} onClick={()=>setCategory(category===tag?"all":tag)}
              className="justify-between text-ink aria-pressed:bg-brand-tint">
              <span>{tag}</span><span className="tabular-nums">{members.length}</span>
            </Button>)}
        </div>
      </div>
      {!visiblePeers.length && <p className="mt-2 text-sm">{ru ? "В отчёте нет контрагентов этой категории." : "No counterparties in this category in the report."}</p>}
      <ul className="mt-2 max-h-52 space-y-2 overflow-auto text-sm">{visiblePeers.map(party=><li key={party.address}>
      <span className="break-all font-mono" translate="no">{party.address}</span> · {ru ? "транзакций" : "transactions"} {party.txCount}
      {party.serviceLabels?.length ? " · "+party.serviceLabels.join(", ") : ""}
    </li>)}</ul></div> : <p className="text-sm">{ru ? "В этом отчёте нет сохранённых контрагентов." : "This report contains no saved counterparties."}</p>
      : <p role="status" className="text-sm">{failed ? (ru ? "Не удалось открыть отчёт. Сверните и откройте список ещё раз." : "Report unavailable. Close and reopen this list to retry.") : (ru ? "Открываем отчёт…" : "Opening report…")}</p>)}
  </details>;
}
