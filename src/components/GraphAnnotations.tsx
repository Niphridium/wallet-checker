import { useState, type KeyboardEvent } from "react";
import { CASE_ANNOTATION_TEXT, canDrawHypothesis, type GraphHypothesis, type CaseAnnotation } from "@/lib/cases/annotations";

const arrows = [
  { key: "ArrowLeft", x: -1, y: 0, mark: "←", ru: "Влево", en: "Left" },
  { key: "ArrowUp", x: 0, y: -1, mark: "↑", ru: "Вверх", en: "Up" },
  { key: "ArrowDown", x: 0, y: 1, mark: "↓", ru: "Вниз", en: "Down" },
  { key: "ArrowRight", x: 1, y: 0, mark: "→", ru: "Вправо", en: "Right" },
];
const control = "min-h-8 rounded-md border border-rule px-2.5 py-1.5 text-sm hover:border-brand";

function HypothesisFields({ addresses, ru }: { addresses: string[]; ru: boolean }) {
  const [source, setSource] = useState("");
  const targets = addresses.filter(a => canDrawHypothesis(source, a));
  const sources = addresses.filter(a => addresses.some(b => canDrawHypothesis(a, b)));
  if (!sources.length) return null;
  return <fieldset className="space-y-2">
    <legend className="text-sm">{ru ? "Предполагаемая связь" : "Suspected connection"}</legend>
    <label className="block text-sm">{ru ? "От адреса" : "From address"}
      <select name="source" className="block w-full rounded border border-rule bg-paper p-2" value={sources.includes(source) ? source : ""} onChange={e => setSource(e.target.value)}>
        <option value="">{ru ? "Обычная аннотация" : "Standalone note"}</option>
        {sources.map(a => <option key={a}>{a}</option>)}
      </select>
    </label>
    {source && sources.includes(source) && <label className="block text-sm">{ru ? "К адресу" : "To address"}
      <select key={source} name="target" required defaultValue="" className="block w-full rounded border border-rule bg-paper p-2">
        <option value="" disabled>{ru ? "Выберите адрес" : "Select an address"}</option>
        {targets.map(a => <option key={a}>{a}</option>)}
      </select>
    </label>}
  </fieldset>;
}

export function GraphArrowForm({ ru, from, targets, to, invalid, select, save, cancel }: {
  ru: boolean; from: string; targets: string[]; to: string; invalid?: boolean;
  select: (address: string) => void; save: (reason: string) => void; cancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const title = ru ? "Стрелка-гипотеза" : "Hypothesis arrow";
  return <form aria-label={title} className="mb-2 space-y-2 rounded-xl border border-warn/60 bg-paper p-3 text-sm"
    onSubmit={event => { event.preventDefault(); if (to && reason.trim()) save(reason.trim()); }}>
    <div className="flex justify-between gap-2"><strong>{title}</strong>
      <button type="button" onClick={cancel} className="text-ink-soft underline">{ru ? "Отмена" : "Cancel"}</button></div>
    <p className="break-all">{ru ? "От адреса" : "From address"} · <span className="font-mono">{from}</span></p>
    <label className="block">{ru ? "Нажмите второй адрес на графе или выберите из списка" : "Click the destination on the graph or select it below"}
      <select autoFocus required className="mt-1 block min-h-10 w-full rounded-md border border-rule bg-paper px-2" value={to}
        onChange={event => select(event.target.value)}>
        <option value="" disabled>{ru ? "Выберите адрес" : "Choose address"}</option>
        {targets.map(a => <option key={a}>{a}</option>)}
      </select>
    </label>
    {invalid && <p role="status" className="text-warn">{ru ? "Выберите другой адрес той же сети." : "Choose a different address on the same network."}</p>}
    {to && <><label className="block">{ru ? "Основание гипотезы" : "Reason for hypothesis"}
      <textarea autoFocus required maxLength={CASE_ANNOTATION_TEXT} rows={2} value={reason} onChange={e => setReason(e.target.value)}
        className="mt-1 block w-full rounded-md border border-rule bg-paper p-2" /></label>
      <button className={control + " bg-brand text-brand-ink disabled:opacity-50"} disabled={!reason.trim()}>{ru ? "Добавить стрелку" : "Add arrow"}</button></>}
  </form>;
}

export function GraphAnnotations({ ru, items, addresses, selected, adding, onSelect, onSave, onMove, onRemove, onCancel }: {
  ru: boolean; items: CaseAnnotation[]; addresses: string[]; selected?: CaseAnnotation; adding: boolean;
  onSelect: (id: string) => void; onSave?: (text: string, hypothesis?: GraphHypothesis) => void; onMove: (dx: number, dy: number) => void;
  onRemove: (id: string) => void; onCancel: () => void;
}) {
  function moveByKey(event: KeyboardEvent) {
    const arrow = arrows.find(item => item.key === event.key);
    if (!arrow || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const step = event.shiftKey ? 40 : 10;
    onMove(arrow.x * step, arrow.y * step);
  }

  return <section className="mt-4 space-y-2 border-t border-rule pt-3" aria-label={ru ? "Аннотации графа" : "Graph annotations"}>
    <h5 className="text-sm font-semibold">{ru ? "Аннотации" : "Annotations"}{items.length > 0 && ` · ${items.length}`}</h5>
    {items.length > 0 && <ul className="max-h-44 space-y-1 overflow-auto" aria-label={ru ? "Список аннотаций" : "Annotation list"}>
      {items.map(item => <li key={item.id}><button type="button" aria-pressed={item.id === selected?.id}
        className="block w-full truncate rounded-md border border-transparent px-2.5 py-1.5 text-left text-sm hover:bg-surface-2 aria-pressed:border-warn/70 aria-pressed:bg-warn/10"
        onClick={() => onSelect(item.id)}>{item.text}</button></li>)}
    </ul>}
    {selected?.usdQuote && selected.transfer && <p className="break-words text-sm">
      {ru ? "Курс аналитика" : "Analyst rate"} · 1 {selected.transfer.asset} = {selected.usdQuote.rate} USD · {selected.usdQuote.asOf} ·{" "}
      <a href={selected.usdQuote.source} className="break-all text-brand underline" target="_blank" rel="noreferrer">
        {ru ? "Источник курса" : "Rate source"}</a></p>}
    {selected?.hypothesis && <p className="break-all text-sm text-warn">{ru ? "Гипотеза" : "Hypothesis"} · {selected.hypothesis.from} → {selected.hypothesis.to}</p>}
    {!onSave && selected && <p className="whitespace-pre-wrap break-words rounded-md border border-rule p-2.5 text-sm">{selected.text}</p>}
    {onSave && (adding || selected) && <form key={adding ? "new" : JSON.stringify([selected?.id, selected?.text])}
      className="space-y-2" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const text = String(fields.get("text") ?? "").trim();
        const from = String(fields.get("source") ?? "");
        const to = String(fields.get("target") ?? "");
        if (text && (!from || to)) onSave(text, from && to ? { from, to } : undefined);
      }}>
      {adding && <HypothesisFields addresses={addresses} ru={ru} />}
      <label className="block text-sm">{ru ? "Текст аннотации" : "Annotation text"}
        <textarea name="text" required maxLength={CASE_ANNOTATION_TEXT} rows={3} autoFocus={adding}
          className="mt-1.5 block w-full rounded-md border border-rule bg-paper px-2.5 py-2"
          defaultValue={adding ? "" : selected?.text} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className={`${control} bg-brand font-medium text-brand-ink`}>{adding
          ? (ru ? "Добавить на граф" : "Add to graph") : (ru ? "Применить текст" : "Apply text")}</button>
        {adding ? <button type="button" className={control} onClick={onCancel}>{ru ? "Отмена" : "Cancel"}</button>
          : selected && <button type="button" className={`${control} text-danger`} onClick={() => onRemove(selected.id)}>
            {ru ? "Убрать аннотацию" : "Remove annotation"}</button>}
      </div>
    </form>}
    {onSave && selected && !adding && <div className="space-y-1.5">
      <p className="text-xs text-ink-soft">{ru ? "Перетащите аннотацию на графе или используйте стрелки." : "Drag the annotation on the graph or use the arrows."}</p>
      <div className="flex gap-1" role="group" aria-label={ru ? "Переместить аннотацию" : "Move annotation"} onKeyDown={moveByKey}>
        {arrows.map(arrow => <button type="button" key={arrow.key} className={control} aria-label={ru ? arrow.ru : arrow.en}
          onClick={() => onMove(arrow.x * 10, arrow.y * 10)}>{arrow.mark}</button>)}
      </div>
    </div>}
  </section>;
}
