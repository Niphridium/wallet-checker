import { useState } from "react";
import { transferUsdLabel, transferUsdQuote, type AnnotationTransfer, type TransferUsdQuote } from "@/lib/cases/annotations";
import { Input } from "@/components/ui/Field";

export function TransferUsdEstimate({ asset, units, transferAt, quote, apply, ru }: {
  asset: AnnotationTransfer["asset"]; units: string; transferAt: string; ru: boolean;
  quote?: TransferUsdQuote; apply?: (value: TransferUsdQuote) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [invalid, setInvalid] = useState(false);
  if (!quote && !apply) return null;
  const date = transferAt.slice(0, 10);
  return <div className="col-span-full basis-full text-xs">
    {quote && <p className="flex flex-wrap items-baseline gap-x-2">
      <strong>{transferUsdLabel(asset, quote, ru)}</strong>
      <span>{ru ? "Курс аналитика" : "Analyst rate"} · 1 {asset} = {quote.rate} USD · {quote.asOf.replace("T", " ").replace(/(?:\.000)?Z$/, " UTC")}</span>
      <a className="break-all text-brand underline" href={quote.source} target="_blank" rel="noreferrer">{new URL(quote.source).hostname}</a>
    </p>}
    {apply && <button type="button" className="min-h-8 text-brand underline" aria-expanded={editing}
      onClick={() => { setEditing(!editing); setInvalid(false); }}>{quote ? (ru ? "Изменить курс" : "Edit rate") : (ru ? "Оценить в USD" : "Estimate in USD")}</button>}
    {editing && apply && <form className="grid gap-2 rounded-md border border-rule p-3 text-sm" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const timestamp = Date.parse(String(data.get("asOf")) + "Z");
      const result = transferUsdQuote.safeParse({ units, transferAt, rate: String(data.get("rate")).trim().replace(",", "."),
        source: String(data.get("source")).trim(), asOf: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "" });
      setInvalid(!result.success);
      if (result.success) { apply(result.data); setEditing(false); }
    }}>
      <label>{ru ? "Курс в USD за 1 " : "USD rate per 1 "}{asset}
        <Input autoFocus name="rate" required inputMode="decimal" maxLength={23} defaultValue={quote?.rate} className="mt-1 block w-full min-w-0" /></label>
      <label>{ru ? "Время курса (UTC)" : "Rate time (UTC)"}
        <Input name="asOf" type="datetime-local" step="any" min={date + "T00:00"} max={transferAt.slice(0,-1)} required
          defaultValue={(quote?.asOf ?? transferAt).replace(/Z$/, "")} className="mt-1 block w-full min-w-0" /></label>
      <label>{ru ? "Ссылка на источник курса" : "Rate source URL"}
        <Input name="source" required type="url" placeholder="https://" maxLength={1500} defaultValue={quote?.source} className="mt-1 block w-full min-w-0" /></label>
      {invalid && <p role="alert">{ru ? "Укажите положительный курс (до 10 знаков после запятой), HTTPS-ссылку и время в день перевода до его совершения включительно." : "Enter a positive rate (up to 10 decimals), an HTTPS link and a time on the transfer date at or before the payment."}</p>}
      <button type="submit" className="justify-self-start rounded border border-rule px-3 py-2">{ru ? "Применить оценку" : "Apply estimate"}</button>
    </form>}
  </div>;
}
