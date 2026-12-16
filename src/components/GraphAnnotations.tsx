import { useState, type KeyboardEvent } from "react";
import { CASE_ANNOTATION_TEXT, canDrawHypothesis, type GraphHypothesis, type CaseAnnotation } from "@/lib/cases/annotations";
import { Button } from "@/components/ui/Button";
import { Field, Select, Textarea } from "@/components/ui/Field";

const arrows = [
  { key: "ArrowLeft", x: -1, y: 0, mark: "←", ru: "Влево", en: "Left" },
  { key: "ArrowUp", x: 0, y: -1, mark: "↑", ru: "Вверх", en: "Up" },
  { key: "ArrowDown", x: 0, y: 1, mark: "↓", ru: "Вниз", en: "Down" },
  { key: "ArrowRight", x: 1, y: 0, mark: "→", ru: "Вправо", en: "Right" },
];

function HypothesisFields({ addresses, ru }: { addresses: string[]; ru: boolean }) {
  const [source, setSource] = useState("");
  const targets = addresses.filter(a => canDrawHypothesis(source, a));
  const sources = addresses.filter(a => addresses.some(b => canDrawHypothesis(a, b)));
  if (!sources.length) return null;
  return <fieldset className="space-y-2">
    <legend className="text-sm">{ru ? "Предполагаемая связь" : "Suspected connection"}</legend>
    <Field label={ru ? "От адреса" : "From address"}>
      <Select name="source" className="w-full min-w-0" value={sources.includes(source) ? source : ""} onChange={e => setSource(e.target.value)}>
        <option value="">{ru ? "Обычная аннотация" : "Standalone note"}</option>
        {sources.map(a => <option key={a}>{a}</option>)}
      </Select>
    </Field>
    {source && sources.includes(source) && <Field label={ru ? "К адресу" : "To address"}>
      <Select key={source} name="target" required defaultValue="" className="w-full min-w-0">
        <option value="" disabled>{ru ? "Выберите адрес" : "Select an address"}</option>
        {targets.map(a => <option key={a}>{a}</option>)}
      </Select>
    </Field>}
  </fieldset>;
}

export function GraphArrowForm({ ru, from, targets, to, invalid, select, save, cancel }: {
  ru: boolean; from: string; targets: string[]; to: string; invalid?: boolean;
  select: (address: string) => void; save: (reason: string) => void; cancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const title = ru ? "Стрелка-гипотеза" : "Hypothesis arrow";
  return <form aria-label={title} className="mb-2 space-y-2 rounded-md border border-warn bg-paper p-3 text-sm"
    onSubmit={event => { event.preventDefault(); if (to && reason.trim()) save(reason.trim()); }}>
    <div className="flex items-center justify-between gap-2"><strong>{title}</strong>
      <Button variant="quiet" size="sm" onClick={cancel}>{ru ? "Отмена" : "Cancel"}</Button></div>
    <p className="break-all">{ru ? "От адреса" : "From address"} · <span translate="no" className="font-mono">{from}</span></p>
    <Field label={ru ? "Нажмите второй адрес на графе или выберите из списка" : "Click the destination on the graph or select it below"}>
      <Select autoFocus required className="w-full min-w-0" value={to}
        onChange={event => select(event.target.value)}>
        <option value="" disabled>{ru ? "Выберите адрес" : "Choose address"}</option>
        {targets.map(a => <option key={a}>{a}</option>)}
      </Select>
    </Field>
    {invalid && <p role="status" className="text-warn-text">{ru ? "Выберите другой адрес той же сети." : "Choose a different address on the same network."}</p>}
    {to && <><Field label={ru ? "Основание гипотезы" : "Reason for hypothesis"}>
      <Textarea autoFocus required maxLength={CASE_ANNOTATION_TEXT} rows={2} value={reason} onChange={e => setReason(e.target.value)}
        className="w-full" /></Field>
      <Button type="submit" variant="primary" size="sm" disabled={!reason.trim()}>{ru ? "Добавить стрелку" : "Add arrow"}</Button></>}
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
      {items.map(item => <li key={item.id}><Button variant="quiet" size="sm" aria-pressed={item.id === selected?.id}
        fullWidth className="aria-pressed:border-warn aria-pressed:bg-warn-tint"
        onClick={() => onSelect(item.id)}><span className="block w-full min-w-0 truncate text-left font-normal text-ink">{item.text}</span></Button></li>)}
    </ul>}
    {selected?.usdQuote && selected.transfer && <p className="break-words text-sm">
      {ru ? "Курс аналитика" : "Analyst rate"} · 1 {selected.transfer.asset} = {selected.usdQuote.rate} USD · {selected.usdQuote.asOf} ·{" "}
      <a href={selected.usdQuote.source} className="break-all text-brand underline" target="_blank" rel="noreferrer">
        {ru ? "Источник курса" : "Rate source"}</a></p>}
    {selected?.hypothesis && <p className="break-all text-sm text-warn-text">{ru ? "Гипотеза" : "Hypothesis"} · {selected.hypothesis.from} → {selected.hypothesis.to}</p>}
    {!onSave && selected && <p className="whitespace-pre-wrap break-words rounded-md border border-rule p-3 text-sm">{selected.text}</p>}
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
      <Field label={ru ? "Текст аннотации" : "Annotation text"}>
        <Textarea name="text" required maxLength={CASE_ANNOTATION_TEXT} rows={3} autoFocus={adding}
          className="w-full" defaultValue={adding ? "" : selected?.text} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm">{adding
          ? (ru ? "Добавить на граф" : "Add to graph") : (ru ? "Применить текст" : "Apply text")}</Button>
        {adding ? <Button size="sm" onClick={onCancel}>{ru ? "Отмена" : "Cancel"}</Button>
          : selected && <Button size="sm" onClick={() => onRemove(selected.id)}>
            {ru ? "Убрать аннотацию" : "Remove annotation"}</Button>}
      </div>
    </form>}
    {onSave && selected && !adding && <div className="space-y-2">
      <p className="text-xs text-ink-soft">{ru ? "Перетащите аннотацию на графе или используйте стрелки." : "Drag the annotation on the graph or use the arrows."}</p>
      <div className="flex gap-1" role="group" aria-label={ru ? "Переместить аннотацию" : "Move annotation"} onKeyDown={moveByKey}>
        {arrows.map(arrow => <Button key={arrow.key} size="sm" aria-label={ru ? arrow.ru : arrow.en} title={ru ? arrow.ru : arrow.en}
          className="min-w-11" onClick={() => onMove(arrow.x * 10, arrow.y * 10)}>{arrow.mark}</Button>)}
      </div>
    </div>}
  </section>;
}
