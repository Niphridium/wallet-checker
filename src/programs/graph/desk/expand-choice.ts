import { CASE_LIMITS } from "@/lib/cases/model";

/*
 * «Раскрыть контрагентов» from the node panel (wave G1, CA-5): the analyst ticks counterparties and adds them to the graph,
 * at most 10 per press. Each address then loads its own check one by one through the source limit, and the loading stops
 * at the first refusal (CasesWorkspace, loadGraphHistory).
 */
export const EXPAND_LIMIT = 10;

export function pickPeer(picked: readonly string[], address: string, checked: boolean, limit = EXPAND_LIMIT) {
  if (!checked) return { picked: picked.filter(item => item !== address) };
  if (picked.includes(address)) return { picked: [...picked] };
  if (picked.length >= limit) return { error: "expand_limit" } as const;
  return { picked: [...picked, address] };
}

/** `addresses` — addresses of the graph now; `slots` — reports the graph can still hold (12 in all). */
export function expansionBatch(picked: readonly string[], { addresses, slots }: { addresses: number; slots: number }) {
  const batch = [...new Set(picked)];
  if (!batch.length) return { error: "empty" } as const;
  if (batch.length > EXPAND_LIMIT) return { error: "expand_limit" } as const;
  if (addresses + batch.length > CASE_LIMITS.addresses) return { error: "case_limit" } as const;
  if (batch.length > slots) return { error: "no_slots" } as const;
  return { batch };
}
