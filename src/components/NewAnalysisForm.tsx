"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { requestDeepChecks, type DeepCheckRun } from "@/lib/cases/deep-check-jobs";
import { validateAddress } from "@/lib/chains/address";
import { href, type Lang } from "@/lib/i18n";
import { fundSourcePath } from "@/lib/reports/fund-source-location";
import { addressErrorText } from "@/lib/i18n/report";
import { useBrowserSession } from "@/lib/storage/use-session";
import { chainLabel } from "@/lib/chains/chain";
import { ownerFetch } from "@/lib/api/client";
import { Input, Select, Textarea, Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";

export function NewAnalysisForm({ mode, lang, url, publicKey, initialAddress }: {
  mode: "wallet" | "trace"; lang: Lang; url?: string; publicKey?: string; initialAddress?: string;
}) {
  const router = useRouter();
  const ru = lang === "ru";
  const trace = mode === "trace";
  const [depth, setDepth] = useState("standard");
  const [first, setFirst] = useState(initialAddress ?? "");
  const [second, setSecond] = useState("");
  const [notes, setNotes] = useState("");
  const session = useBrowserSession(url, publicKey);
  const [error, setError] = useState("");
  const [caseUrl, setCaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const pending = useRef<{ key: string; id: string; runs: DeepCheckRun[] } | null>(null);
  const needsCase = trace || depth === "deep";
  const savedFlow = depth === "sources" || depth === "destinations" || depth === "coinjoin";
  const storageReady = Boolean(url && publicKey);
  const available = !needsCase || Boolean(session);

  async function start() {
    if (running.current || !available) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const source = await validateAddress(first);
      if (!source.ok) {
        setError(addressErrorText(source, lang));
        return;
      }
      if (!trace && savedFlow) {
        if (depth === "coinjoin" && source.chain !== "bitcoin") {
          setError(ru ? "Для разбора признаков CoinJoin введите адрес Bitcoin." : "Enter a Bitcoin address to review CoinJoin patterns.");
          return;
        }
        const mode = depth === "coinjoin" ? "coinjoin" : depth === "destinations" ? "fund-destinations" : "fund-sources";
        router.push(href(fundSourcePath({ chain: source.chain, address: source.address, page: 0, mode }), lang));
        return;
      }
      const addresses = [source.address];
      if (trace) {
        const target = await validateAddress(second);
        if (!target.ok) {
          setError(addressErrorText(target, lang));
          return;
        }
        if (target.chain !== source.chain || target.address === source.address) {
          setError(ru ? "Введите два разных адреса одной сети." : "Enter two different addresses on the same network.");
          return;
        }
        addresses.push(target.address);
      }
      if (!needsCase) {
        router.push(href(`/report/${encodeURIComponent(source.address)}`, lang));
        return;
      }
      if (!session) return;
      const key = JSON.stringify([session.user.id, addresses, notes.trim()]);
      if (pending.current?.key !== key) {
        pending.current = { key, id: crypto.randomUUID(), runs: addresses.map(address => ({ address, runId: crypto.randomUUID() })) };
        setCaseUrl("");
      }
      const { id, runs } = pending.current;
      const network = chainLabel(source.chain);
      const title = trace ? (ru ? "Трассировка" : "Transfer tracing") : (ru ? "Глубокая проверка" : "Deep check");
      const response = await ownerFetch("/api/cases", session.access_token, { method: "POST", json: { id, addresses, notes: notes.trim(), title: `${title} · ${network} · ${source.address.slice(0, 10)}…` } });
      if (!response.ok) throw new Error("case_unavailable");
      const path = href(`/cases/${id}`, lang);
      setCaseUrl(path);
      await requestDeepChecks(`/api/cases/${id}/deep-check/jobs`, session.access_token, runs);
      router.push(trace ? `${path}?trace=1#deep-check` : `${path}#deep-check`);
      pending.current = null;
    } catch (failure) {
      setError(failure instanceof Error && failure.message === "rate_limit"
        ? (ru ? "Дневной лимит проверок исчерпан. Новые проверки — после 00:00\u00a0UTC." : "The daily check limit is used up. New checks start after 00:00\u00a0UTC.")
        : (ru ? "Анализ не завершился. Можно повторить запуск или открыть созданный кейс, если он уже доступен."
          : "The analysis did not finish. Retry, or open the case if one was created."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <form className="rounded-md border border-rule bg-surface p-5 sm:p-6" onSubmit={event => { event.preventDefault(); void start(); }}>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className={`grid gap-4 ${trace ? "sm:grid-cols-2" : ""}`}>
        <div className="min-w-0"><Field label={trace ? (ru ? "Отправитель" : "Sender") : (ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address")} required>
          <Input mono className="w-full" value={first} onChange={event => setFirst(event.target.value)}
            autoComplete="off" spellCheck={false} maxLength={100} />
        </Field></div>
        {trace && <div className="min-w-0"><Field label={ru ? "Получатель" : "Recipient"} required>
          <Input mono className="w-full" value={second} onChange={event => setSecond(event.target.value)}
            autoComplete="off" spellCheck={false} maxLength={100} />
        </Field></div>}
      </div>
      {!trace && <Field label={ru ? "Режим проверки" : "Check depth"}
        hint={depth === "standard" ? (ru ? "Обычная — риск-балл и находки в отчёте. Глубокая — подробный разбор переводов в новом кейсе." : "Standard gives a risk score and findings. Deep analyses transfers in detail in a new case.") : undefined}>
        <Select className="w-full" value={depth} onChange={event => setDepth(event.target.value)}>
          <option value="standard">{ru ? "Обычная" : "Standard"}</option>
          <option value="sources">{ru ? "Источники средств из сохранённого отчёта" : "Sources of funds from a saved report"}</option>
          <option value="destinations">{ru ? "Куда ушли средства из сохранённого отчёта" : "Fund destinations from a saved report"}</option>
          <option value="coinjoin">{ru ? "Признаки CoinJoin в сохранённом отчёте Bitcoin" : "CoinJoin patterns in a saved Bitcoin report"}</option>
          <option value="deep">{ru ? "Глубокая" : "Deep"}</option>
        </Select>
      </Field>}
      {needsCase && <Field label={ru ? "Заметка для кейса" : "Case note"} optionalLabel={ru ? "необязательно" : "optional"}>
        <Textarea className="w-full" value={notes} onChange={event => setNotes(event.target.value)} maxLength={2000} rows={2} />
      </Field>}
      <div className="space-y-2 border-t border-rule pt-4 text-sm">
        <p><span className="font-medium">{ru ? "Источники" : "Sources"}</span> · {trace
          ? (ru ? "Транзакции блокчейна для поиска пути" : "Blockchain transactions for finding a path")
          : savedFlow ? (ru ? "Ваши сохранённые отчёты" : "Your saved reports")
          : (ru ? "OFAC SDN, блокчейн (TronGrid / Blockstream), метки сервисов, ваши списки. Для TRON также проверяется заморозка USDT."
            : "OFAC SDN, the blockchain (TronGrid / Blockstream), service labels, your lists. TRON checks also cover USDT freezes.")}</p>
        {needsCase && <p className="text-ink-soft">{ru
          ? "Результат сохраняется в новом приватном кейсе. На адрес — до 800 переводов USDT-TRC20 или 100 транзакций Bitcoin."
          : "Results are saved in a new private case. Each address is checked for up to 800 USDT-TRC20 transfers or 100 Bitcoin transactions."}</p>}
      </div>
      {needsCase && !session && <p className="text-sm text-ink-soft">{!storageReady
        ? (ru ? "Хранилище кейсов не подключено." : "Case storage is not connected.")
        : session === undefined ? (ru ? "Проверяем вход…" : "Checking your session…")
          : <a className="link" href={href("/account", lang)}>{ru ? "Войдите, чтобы сохранить результат в кейсе" : "Sign in to save the result in a case"}</a>}</p>}
      <Button type="submit" variant="primary" disabled={!available}>
        {trace ? (ru ? "Найти связь" : "Find link") : savedFlow ? (ru ? "Выбрать отчёт" : "Choose report") : (ru ? "Проверить" : "Check")}
      </Button>
    </fieldset>
    {error && <div className="mt-3"><Notice kind="error" live>{error}</Notice></div>}
    {caseUrl && <a className="link mt-3 inline-flex min-h-11 items-center text-sm" href={caseUrl}>{ru ? "Открыть кейс" : "Open case"}</a>}
  </form>;
}

