import { useState } from "react";
import { emptyTransferFilter, parseTransferFilter, type GraphAsset, type TransferFilter, type TransferFilterInput } from "@/lib/risk/graph-transfer-filter";

const field = "mt-1 block w-full min-w-0 rounded-md border border-rule bg-paper px-2 py-1.5 text-sm disabled:opacity-60";
const button = "rounded-md border border-rule px-3 py-2 text-sm enabled:hover:border-brand disabled:opacity-60";

export function GraphTransferFilters({ ru, assets, applied, initialInput, suspended, hasExports, apply }: {
  ru: boolean; assets: GraphAsset[]; applied?: TransferFilter; initialInput?: TransferFilterInput;
  suspended: boolean; hasExports: boolean; apply: (filters?: TransferFilter) => void;
}) {
  const [input, setInput] = useState(initialInput ?? emptyTransferFilter);
  const [error, setError] = useState<"dates" | "minimum">();
  const onlyAsset = assets.length === 1 ? assets[0] : undefined;
  const amountAsset = input.asset || onlyAsset;

  function change(patch: Partial<TransferFilterInput>) {
    setInput(previous => ({ ...previous, ...patch }));
    setError(undefined);
  }

  return <>
    {assets.length > 1 && applied?.minimum === undefined && <div role="group" aria-label={ru ? "Актив на графе" : "Graph asset"}
      className="mb-2 flex flex-wrap items-center gap-1 text-sm">
      <span className="mr-2 text-ink-soft">{ru ? "Актив" : "Asset"}</span>
      {(["", ...assets] as const).map(asset => <button type="button" disabled={suspended} key={asset}
        aria-pressed={(applied?.asset ?? "") === asset}
        className={button + " aria-pressed:border-brand aria-pressed:text-brand"}
        onClick={() => {
          change({ asset, minimum: "" });
          const next = { ...applied, asset: asset || undefined };
          apply(asset || next.from !== undefined || next.until !== undefined ? next : undefined);
        }}>{asset || (ru ? "Все" : "All")}</button>)}
    </div>}
    <details className="mb-3 rounded-lg border border-rule px-3 py-2.5 text-sm">
    <summary className="cursor-pointer font-medium">
      {ru ? "Фильтры переводов" : "Transfer filters"}
      {applied && <span className="ml-2 font-normal text-brand">{suspended ? (ru ? "На паузе" : "Paused") : (ru ? "Применены" : "Applied")}</span>}
    </summary>
    <form className="mt-3 space-y-2" onSubmit={event => {
      event.preventDefault();
      const parsed = parseTransferFilter(input, onlyAsset);
      if ("error" in parsed) { setError(parsed.error); return; }
      setError(undefined);
      const { filter } = parsed;
      apply(filter.asset || filter.from !== undefined || filter.until !== undefined || filter.minimum !== undefined ? filter : undefined);
    }}>
      <fieldset className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" disabled={suspended}>
        <label>{ru ? "Актив" : "Asset"}
          <select className={field} value={input.asset} onChange={event => change({ asset: event.target.value as TransferFilterInput["asset"], minimum: "" })}>
            <option value="">{ru ? "Все активы" : "All assets"}</option>
            {input.asset && !assets.includes(input.asset) && <option>{input.asset}</option>}
            {assets.map(asset => <option key={asset}>{asset}</option>)}
          </select>
        </label>
        <label>{ru ? "С даты (UTC)" : "From date (UTC)"}
          <input className={field} type="date" value={input.from} onChange={event => change({ from: event.target.value })} />
        </label>
        <label>{ru ? "По дату (UTC)" : "Through date (UTC)"}
          <input className={field} type="date" value={input.through} onChange={event => change({ through: event.target.value })} />
        </label>
        <label>
          {ru ? "От суммы за транзакцию" : "Min. per transaction"}{amountAsset && ` (${amountAsset})`}
          <input className={field} inputMode="decimal" maxLength={40} placeholder="0" value={input.minimum}
            disabled={!amountAsset} onChange={event => change({ minimum: event.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-4">
          <button className={`${button} bg-brand text-brand-ink font-medium`}>{ru ? "Применить" : "Apply filters"}</button>
          <button className={button} type="button" onClick={() => {
            setInput(emptyTransferFilter);
            setError(undefined);
            apply();
          }}>{ru ? "Сбросить фильтры" : "Reset filters"}</button>
        </div>
      </fieldset>
      {!amountAsset && <p className="text-ink-soft">{ru ? "Выберите актив, чтобы задать сумму." : "Choose an asset to filter by amount."}</p>}
      {suspended && <p className="text-ink-soft">{ru ? "Снимите подсветку пути, чтобы изменить фильтры." : "Clear the path highlight to change filters."}</p>}
      {error && <p role="alert" className="text-warn">{error === "dates"
        ? (ru ? "Проверьте даты и их порядок." : "Check the dates and their order.")
        : (ru ? `Укажите неотрицательную сумму. Разрядов после запятой: до ${amountAsset === "BTC" ? 8 : 6}.`
          : `Enter a nonnegative amount with up to ${amountAsset === "BTC" ? 8 : 6} decimal places.`)}</p>}
      <p className="text-xs text-ink-soft">
        {ru ? "Сумма за транзакцию считается по выбранной связи." : "The amount per transaction is specific to the connection."}
        {hasExports && (ru ? " PNG сохраняет вид графа с фильтрами. Досье и Excel используют полный снимок."
          : " PNG keeps the filtered view. The dossier and Excel use the full snapshot.")}
      </p>
    </form>
  </details></>;
}
