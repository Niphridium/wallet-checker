import type { Counterparty, RiskFlag } from "@/lib/risk/types";
import type { UsdtTransfer } from "@/lib/tron/client";
import { usdtFromUnits, usdtUnits } from "./usdt";

/**
 * Собственные эвристики риск-скоринга (v0). Чистые функции без сети —
 * их легко тестировать и дорабатывать. Это ключевой актив продукта.
 * Возвращают коды и параметры; текст — из словаря интерфейса.
 */

const DAY = 86_400_000;
const DUST = 1; // переводы < 1 USDT считаем «пылью»

/** Порог, выше которого адрес похож на кошелёк биржи или крупного сервиса. */
export const SERVICE_VOLUME = 1_000_000;

/** Агрегирует переводы в контрагентов (1 хоп), сортировка по объёму. */
export function aggregateCounterparties(address: string, transfers: UsdtTransfer[]): Counterparty[] {
  const map = new Map<string, { party: Counterparty; received: bigint; sent: bigint }>();
  for (const t of transfers) {
    if ((t.from !== address && t.to !== address) || !Number.isFinite(t.amount) || t.amount <= 0) continue;
    const incoming = t.to === address;
    const other = incoming ? t.from : t.to;
    if (other === address) continue;
    let totals = map.get(other);
    if (!totals) {
      const party = { address: other, inUsdt: 0, outUsdt: 0, txCount: 0, firstSeen: t.timestamp, lastSeen: t.timestamp, flags: [] };
      totals = { party, received: BigInt(0), sent: BigInt(0) };
      map.set(other, totals);
    }
    if (incoming) totals.received += usdtUnits(t);
    else totals.sent += usdtUnits(t);
    const c = totals.party;
    c.txCount++;
    c.firstSeen = Math.min(c.firstSeen, t.timestamp);
    c.lastSeen = Math.max(c.lastSeen, t.timestamp);
  }
  return [...map.values()].map(({ party, received, sent }) => ({
    ...party, inUsdt: usdtFromUnits(received), outUsdt: usdtFromUnits(sent),
  })).sort((a, b) => b.inUsdt + b.outUsdt - (a.inUsdt + a.outUsdt));
}

/** Возраст адреса. */
export function ageFlag(firstSeen: number | undefined, now = Date.now()): RiskFlag | null {
  if (!firstSeen) return null;
  const days = Math.floor((now - firstSeen) / DAY);
  if (days < 7) return { code: "NEW_ADDRESS", source: "heuristics", severity: "medium", params: { days } };
  if (days < 30) return { code: "YOUNG_ADDRESS", source: "heuristics", severity: "low", params: { days } };
  return null;
}

/** Очень большой оборот — наблюдение: похоже на биржу/сервис, а не частное лицо. */
export function serviceVolumeFlag(usdtIn: number, usdtOut: number): RiskFlag | null {
  if (Math.max(usdtIn, usdtOut) < SERVICE_VOLUME) return null;
  return { code: "SERVICE_SCALE_VOLUME", source: "heuristics", severity: "info", params: { threshold: SERVICE_VOLUME } };
}

/**
 * «Транзитный» кошелёк: почти всё входящее уходит дальше, остаток мал.
 * Не применяется к адресам масштаба сервиса — у бирж так устроены адреса пополнения.
 */
export function passThroughFlag(usdtIn: number, usdtOut: number, usdtBalance: number | undefined): RiskFlag | null {
  if (usdtIn < 1000 || usdtBalance === undefined) return null;
  if (Math.max(usdtIn, usdtOut) >= SERVICE_VOLUME) return null;
  const ratio = usdtOut / usdtIn;
  if (ratio < 0.9 || ratio > 1.1 || usdtBalance > usdtIn * 0.05) return null;
  return { code: "PASS_THROUGH", source: "heuristics", severity: "medium", params: { usdtIn, usdtOut } };
}

/** Похожи ли адреса как при address poisoning: совпадают первые и последние 4 символа. */
export function looksAlike(a: string, b: string): boolean {
  return a !== b && a.slice(0, 4) === b.slice(0, 4) && a.slice(-4) === b.slice(-4);
}

/**
 * Address poisoning: «пыль» или нулевые переводы с адресов, которые подделаны
 * под реальных контрагентов (совпадают начало и конец). Это не риск самого адреса,
 * а предупреждение его владельцу и тем, кто копирует адреса из истории.
 */
export function poisoningFlag(transfers: UsdtTransfer[], counterparties: Counterparty[]): RiskFlag | null {
  const real = counterparties.filter((c) => c.inUsdt + c.outUsdt >= DUST * 10).map((c) => c.address);
  const lookalikes = new Set<string>();
  const indexes: number[] = [];
  transfers.forEach((t, index) => {
    if (t.amount >= DUST) return;
    for (const party of [t.from, t.to]) {
      if (real.some((r) => looksAlike(party, r))) {
        lookalikes.add(party);
        indexes.push(index);
      }
    }
  });
  if (!lookalikes.size) return null;
  return { code: "ADDRESS_POISONING_SEEN", source: "heuristics", severity: "info", params: { count: lookalikes.size }, evidence: [{ kind: "transactions", indexes: [...new Set(indexes)] }] };
}
