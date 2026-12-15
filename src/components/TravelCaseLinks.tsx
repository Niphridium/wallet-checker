"use client";

import { useEffect, useState } from "react";
import { href, type Lang } from "@/lib/i18n";
import { caseVersionPath } from "@/lib/cases/assistant-location";
import type { CaseListItem } from "@/lib/cases/model";
import type { DemoState, DemoTransferId } from "@/lib/travel-rule/demo";
import type { DemoAction } from "@/lib/travel-rule/sync";

const button = "rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

export function TravelCasePicker({ token, lang, transfer, links, save }: {
  token: string; lang: Lang; transfer: DemoTransferId; links: DemoState["caseLinks"]; save: (action: DemoAction) => void;
}) {
  const ru = lang === "ru";
  const link = links?.[transfer];
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<CaseListItem[]>();
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch("/api/cases", { headers: { Authorization: "Bearer " + token }, signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data: { cases: CaseListItem[] } = await response.json();
        if (!controller.signal.aborted) setItems(data.cases.filter(item => !item.closed && !item.archived));
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [open,token]);
  const matches = items?.filter(item => (item.title + " " + item.id).toLowerCase().includes(search.trim().toLowerCase()));
  const target = matches?.find(item => item.id === selected);
  return <div className="space-y-2 text-sm">
    {link && <div className="flex flex-wrap items-center gap-3">
      <a className="break-all text-brand underline" href={href(caseVersionPath(link.caseId,link.version),lang)}>
        {ru ? "Связанный кейс" : "Linked case"} · {link.caseId.slice(0,8)} · v{link.version}
      </a>
      <button type="button" className="text-ink-soft underline" onClick={() => save({type:"unlink",transfer})}>
        {ru ? "Отвязать" : "Unlink"}
      </button>
    </div>}
    {!open ? <button type="button" className={button} onClick={() => {
      setItems(undefined); setFailed(false); setSearch(""); setSelected(""); setOpen(true);
    }}>{link ? (ru ? "Сменить кейс" : "Change case") : (ru ? "Связать с существующим кейсом" : "Link existing case")}</button>
      : <form className="space-y-3 rounded-xl border border-rule p-3" onSubmit={event => {
        event.preventDefault();
        if (!target) return;
        save({type:"link", transfer, target:{caseId:target.id,version:target.current_version}});
        setOpen(false);
      }}>
        <p className="text-ink-soft">{ru ? "Ссылка на версию сохранится в демо. Граф и досье кейса не изменятся." : "A version link is saved in the demo. The case graph and dossier stay unchanged."}</p>
        {failed ? <p role="alert">{ru ? "Не удалось загрузить кейсы." : "Could not load cases."}</p>
          : !items ? <p>{ru ? "Загружаем…" : "Loading…"}</p>
          : !items.length ? <p>{ru ? "Нет открытых кейсов. Можно создать отдельный демо-кейс." : "No open cases. You can create a separate demo case."}</p>
          : <>
            <input type="search" className={button + " w-full bg-paper"} aria-label={ru ? "Поиск кейсов" : "Search cases"}
              placeholder={ru ? "Название или ID" : "Title or ID"} value={search} onChange={event => { setSearch(event.target.value); setSelected(""); }} />
            <select className={button + " w-full min-w-0 bg-paper"} aria-label={ru ? "Выберите кейс" : "Choose case"}
              value={selected} onChange={event => setSelected(event.target.value)}>
              <option value="">{matches?.length ? (ru ? "Выберите кейс" : "Choose case") : (ru ? "Ничего не найдено" : "No matches")}</option>
              {matches?.map(item => <option key={item.id} value={item.id}>{item.title} · v{item.current_version} · {item.id.slice(0,8)}</option>)}
            </select>
          </>}
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={!target}>{ru ? "Сохранить ссылку" : "Save link"}</button>
          <button type="button" className={button} onClick={() => setOpen(false)}>{ru ? "Отмена" : "Cancel"}</button>
        </div>
      </form>}
  </div>;
}

export function TravelCaseBacklinks({token,lang,id,version}: {token:string;lang:Lang;id:string;version:number}) {
  const [links,setLinks] = useState<DemoState["caseLinks"]>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch("/api/travel-rule/workspace?links=1", {headers:{Authorization:"Bearer "+token},signal:controller.signal,cache:"no-store"});
      if (!response.ok) return;
      const state: Pick<DemoState, "caseLinks"> = await response.json();
      if (!controller.signal.aborted) setLinks(state.caseLinks);
    }
    const refresh = () => void load().catch(() => {});
    refresh();
    window.addEventListener("focus",refresh);
    return () => { controller.abort(); window.removeEventListener("focus",refresh); };
  },[token]);
  const rows = Object.entries(links ?? {}).filter(([,link]) => link.caseId === id && link.version === version);
  if (!rows.length) return null;
  return <div className="flex flex-wrap gap-3 text-sm text-ink-soft">
    {lang === "ru" ? "Ссылки из демо Travel Rule · вне досье" : "Travel Rule demo links · excluded from dossier"}
    {rows.map(([transfer]) => <a key={transfer} className="text-brand underline" href={href("/travel-rule?transfer="+transfer+"#transfer-details",lang)}>{transfer}</a>)}
  </div>;
}
