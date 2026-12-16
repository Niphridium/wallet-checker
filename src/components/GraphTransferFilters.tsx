import { useState } from "react";
import { emptyTransferFilter, parseTransferFilter, type GraphAsset, type TransferFilter, type TransferFilterInput } from "@/lib/risk/graph-transfer-filter";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";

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
      {(["", ...assets] as const).map(asset => <Button size="sm" disabled={suspended} key={asset}
        aria-pressed={(applied?.asset ?? "") === asset}
        className="aria-pressed:border-brand aria-pressed:text-brand"
        onClick={() => {
          change({ asset, minimum: "" });
          const next = { ...applied, asset: asset || undefined };
          apply(asset || next.from !== undefined || next.until !== undefined ? next : undefined);
        }}>{asset || (ru ? "Все" : "All")}</Button>)}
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
          <Select className="mt-1 block w-full min-w-0" value={input.asset} onChange={event => change({ asset: event.target.value as TransferFilterInput["asset"], minimum: "" })}>
            <option value="">{ru ? "Все активы" : "All assets"}</option>
            {input.asset && !assets.includes(input.asset) && <option>{input.asset}</option>}
            {assets.map(asset => <option key={asset}>{asset}</option>)}
          </Select>
        </label>
        <label>{ru ? "С даты (UTC)" : "From date (UTC)"}
          <Input className="mt-1 block w-full min-w-0" type="date" value={input.from} onChange={event => change({ from: event.target.value })} />
        </label>
        <label>{ru ? "По дату (UTC)" : "Through date (UTC)"}
          <Input className="mt-1 block w-full min-w-0" type="date" value={input.through} onChange={event => change({ through: event.target.value })} />
        </label>
        <label>
          {ru ? "От суммы за транзакцию" : "Min. per transaction"}{amountAsset && ` (${amountAsset})`}
          <Input className="mt-1 block w-full min-w-0" inputMode="decimal" maxLength={40} placeholder="0" value={input.minimum}
            disabled={!amountAsset} onChange={event => change({ minimum: event.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-4">
          <Button type="submit" variant="primary" size="sm">{ru ? "Применить" : "Apply filters"}</Button>
          <Button size="sm" onClick={() => {
            setInput(emptyTransferFilter);
            setError(undefined);
            apply();
          }}>{ru ? "Сбросить фильтры" : "Reset filters"}</Button>
        </div>
      </fieldset>
      {!amountAsset && <p className="text-ink-soft">{ru ? "Выберите актив, чтобы задать сумму." : "Choose an asset to filter by amount."}</p>}
      {suspended && <p className="text-ink-soft">{ru ? "Снимите подсветку пути, чтобы изменить фильтры." : "Clear the path highlight to change filters."}</p>}
      {error && <p role="alert" className="text-warn-text">{error === "dates"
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
