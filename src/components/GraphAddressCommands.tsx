"use client";

import { useEffect, useRef, useState } from "react";

import { CASE_ANNOTATION_TEXT } from "@/lib/cases/annotations";
import { Button } from "@/components/ui/Button";
import { Field, Input, Textarea } from "@/components/ui/Field";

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
    {(showField || status === "manual") && <Input ref={field} value={address} readOnly aria-label={ru ? "Полный адрес" : "Full address"}
      onFocus={event => event.currentTarget.select()} mono className="min-w-0" />}
    <Button variant="quiet" size="sm" className="justify-self-start"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(address);
          setStatus("copied");
        } catch {
          setStatus("manual");
          field.current?.focus({ preventScroll: true });
          field.current?.select();
        }
      }}>{ru ? "Скопировать адрес" : "Copy address"}</Button>
    {status && <span role="status" className="px-3 text-xs text-brand">{status === "copied"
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

  return <>
    <GraphAddressCopy address={address} ru={ru} showField />
    {annotate && (writing ? <form className="grid gap-1 px-2 py-1 text-sm" onSubmit={event => {
      event.preventDefault();
      const text = String(new FormData(event.currentTarget).get("text") ?? "").trim();
      if (text && !annotate.disabled) annotate.run(text);
    }}>
      <Field label={ru ? "Текст аннотации" : "Annotation text"}>
        <Textarea name="text" rows={2} maxLength={CASE_ANNOTATION_TEXT} required autoFocus className="w-full" />
      </Field>
      <Button type="submit" variant="quiet" size="sm" fullWidth disabled={annotate.disabled}>
        <span className="block w-full min-w-0 text-left">{ru ? "Добавить на граф" : "Add to graph"}</span></Button>
    </form> : <Button variant="quiet" size="sm" fullWidth disabled={annotate.disabled} onClick={() => setWriting(true)}>
      <span className="block w-full min-w-0 text-left">{ru ? "Аннотация рядом с узлом" : "Annotate beside node"}</span>
    </Button>)}
    {pin && <Button variant="quiet" size="sm" fullWidth disabled={pin.disabled} aria-pressed={pin.pinned} onClick={pin.run}>
      <span className="block w-full min-w-0 text-left">{pin.pinned ? (ru ? "Открепить узел" : "Unpin node") : (ru ? "Закрепить узел" : "Pin node")}</span>
    </Button>}
    {arrange && <Button variant="quiet" size="sm" fullWidth disabled={arrange.disabled} onClick={arrange.run}>
      <span className="block w-full min-w-0 text-left">{ru ? "Разложить контрагентов вокруг адреса" : "Arrange counterparties around address"}</span>
    </Button>}
  </>;
}
