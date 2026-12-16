"use client";

import { useEffect, useRef, useState } from "react";

import { CASE_ANNOTATION_TEXT } from "@/lib/cases/annotations";
import { Button } from "@/components/ui/Button";

export function GraphAddressCopy({ address, ru, showField = false }: { address: string; ru: boolean; showField?: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<"copied" | "manual">();
  useEffect(() => {
    if (status === "manual") {
      field.current?.focus({ preventScroll: true });
      field.current?.select();
    }
  }, [status]);
  return <div className="grid min-w-0 gap-1">
    {(showField || status === "manual") && <input ref={field} value={address} readOnly aria-label={ru ? "Полный адрес" : "Full address"}
      onFocus={event => event.currentTarget.select()} className="min-w-0 rounded-md border border-rule bg-surface-2 px-2 py-1.5 font-mono text-xs" />}
    <button type="button" className="min-h-11 justify-self-start rounded-md px-2 text-left text-sm text-brand underline hover:bg-surface-2"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(address);
          setStatus("copied");
        } catch {
          setStatus("manual");
          field.current?.focus({ preventScroll: true });
          field.current?.select();
        }
      }}>{ru ? "Скопировать адрес" : "Copy address"}</button>
    {status && <span role="status" className="px-2 text-xs text-brand">{status === "copied"
      ? (ru ? "Адрес скопирован" : "Address copied")
      : (ru ? "Адрес выделен. Скопируйте его из поля." : "Address selected. Copy it from the field.")}</span>}
  </div>;
}

export function GraphAddressCommands({ address, ru, pin, arrange, annotate }: {
  address: string; ru: boolean;
  pin?: { pinned: boolean; disabled: boolean; run: () => void };
  annotate?: { disabled: boolean; run: (text: string) => void };
  arrange?: { disabled: boolean; run: () => void };
}) {
  const [writing, setWriting] = useState(false);
  const item = "justify-start text-left";

  return <>
    <GraphAddressCopy address={address} ru={ru} showField />
    {annotate && (writing ? <form className="grid gap-1 px-2 py-1 text-sm" onSubmit={event => {
      event.preventDefault();
      const text = String(new FormData(event.currentTarget).get("text") ?? "").trim();
      if (text && !annotate.disabled) annotate.run(text);
    }}>
      <label>{ru ? "Текст аннотации" : "Annotation text"}
        <textarea name="text" rows={2} maxLength={CASE_ANNOTATION_TEXT} required autoFocus
          className="block w-full rounded border border-rule bg-paper p-1.5" />
      </label>
      <Button type="submit" variant="quiet" size="sm" className={item} disabled={annotate.disabled}>{ru ? "Добавить на граф" : "Add to graph"}</Button>
    </form> : <Button variant="quiet" size="sm" className={item} disabled={annotate.disabled} onClick={() => setWriting(true)}>
      {ru ? "Аннотация рядом с узлом" : "Annotate beside node"}
    </Button>)}
    {pin && <Button variant="quiet" size="sm" className={item} disabled={pin.disabled} aria-pressed={pin.pinned} onClick={pin.run}>
      {pin.pinned ? (ru ? "Открепить узел" : "Unpin node") : (ru ? "Закрепить узел" : "Pin node")}
    </Button>}
    {arrange && <Button variant="quiet" size="sm" className={item} disabled={arrange.disabled} onClick={arrange.run}>
      {ru ? "Разложить контрагентов вокруг адреса" : "Arrange counterparties around address"}
    </Button>}
  </>;
}
