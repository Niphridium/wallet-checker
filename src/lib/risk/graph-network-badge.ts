import type { CounterpartyCategory } from "./graph";
import type { Chain } from "@/lib/risk/types";
import { chainLabel } from "@/lib/chains/chain";

// The same embedded artwork is used on the canvas and in standalone image exports.
function badge(text: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="28" viewBox="0 0 64 28"><rect width="64" height="28" rx="8" fill="#111b2b"/><text x="32" y="21" text-anchor="middle" fill="#ecf2ff" font-family="sans-serif" font-size="20" font-weight="bold">${text}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

export const graphNetworkBadges = {
  tron: badge("TRON"),
  bitcoin: badge("BTC"),
} satisfies Record<Chain, string>;

const categorySymbols = {
  ofac: '<path d="M12 2 21 6v6c0 5-4 9-9 11-5-2-9-6-9-11V6Z M12 7v7 M12 17v1" stroke="#ff9f98"/>',
  frozen: '<path d="M12 2v20 M3.35 7l17.3 10 M3.35 17l17.3-10 M9 4l3 3 3-3 M9 20l3-3 3 3 M4 10l4-1-1-4 M17 19l-1-4 4-1 M4 14l4 1-1 4 M17 5l-1 4 4 1" stroke="#9edfff"/>',
  service: '<path d="M3 9 12 3l9 6H3Zm2 12h14 M7 12v6 M12 12v6 M17 12v6" stroke="#c7c0ff"/>',
} satisfies Record<CounterpartyCategory, string>;

export const categoryPriority: readonly CounterpartyCategory[] = ["ofac", "frozen", "service"];

// All artwork comes from fixed, local symbols. The risk colour and outline remain visible.
export function graphCategoryBadge(category: CounterpartyCategory, chain?: Chain) {
  const symbol = chain ? "translate(19 6) scale(1.08)" : "translate(14 14) scale(1.5)";
  const ticker = chain ? `<rect x="11" y="35" width="42" height="17" rx="5" fill="#111b2b"/><text x="32" y="48" fill="#ecf2ff" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="bold">${chainLabel(chain)}</text>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><g transform="${symbol}" fill="#111b2b" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round">${categorySymbols[category]}</g>${ticker}</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
