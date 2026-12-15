// A single confirmed USDT event can occur in the histories of both endpoints.
export type PeerEvent = { txId: string; from: string; to: string; units: string; timestamp: number };
export type PeerHistory = { address: string; events: PeerEvent[]; truncated: boolean; failed?: boolean };
export type PeerLink = { from: string; to: string; units: string; txCount: number; latest: PeerEvent };
export const PEER_LINK_LIMITS = { batch: 12, perAddress: 200, members: 2000 };

export function aggregatePeerLinks(histories: Iterable<PeerHistory>, members: Set<string>, existing: Set<string>): PeerLink[] {
  const pairs = new Map<string, { units: bigint; hashes: Set<string>; latest: PeerEvent }>();
  const seen = new Map<string, number>();
  for (const history of histories) {
    const occurrences = new Map<string, number>();
    for (const event of history.events) {
      const { from, to, txId, units } = event;
      const pair = from + ">" + to;
      if (from === to || !members.has(from) || !members.has(to) || existing.has(pair)) continue;
      const key = [pair, txId, units].join("|");
      const count = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, count);
      if (count <= (seen.get(key) ?? 0)) continue;
      seen.set(key, count);
      const link = pairs.get(pair) ?? { units: BigInt(0), hashes: new Set<string>(), latest: event };
      link.units += BigInt(units);
      link.hashes.add(txId);
      if (event.timestamp > link.latest.timestamp) link.latest = event;
      pairs.set(pair, link);
    }
  }
  return [...pairs.values()].map(({ units, hashes, latest }) => ({
    from: latest.from, to: latest.to, units: units.toString(), txCount: hashes.size, latest,
  }));
}

/**
 * Видимость связи по умолчанию. Связь между двумя известными сервисами скрыта:
 * сервисы постоянно переводят друг другу, и такие дуги заслоняют исследуемые адреса.
 * Скрытая связь остаётся в данных и в списке пар; меняется только отображение на полотне.
 */
export function peerLinkHiddenByDefault(link: Pick<PeerLink, "from" | "to">, services: ReadonlySet<string>): boolean {
  return services.has(link.from) && services.has(link.to);
}
