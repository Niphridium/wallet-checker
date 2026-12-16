/** Networks of the product. */
export const CHAINS = ["tron", "bitcoin"] as const;
export type Chain = typeof CHAINS[number];

/** Short network names. Record<Chain, ...> makes a new network without a name a type error. */
const labels: Record<Chain, string> = { tron: "TRON", bitcoin: "BTC" };
export const chainLabel = (chain: Chain) => labels[chain];
