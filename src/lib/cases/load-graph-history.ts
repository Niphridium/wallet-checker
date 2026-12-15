import type { Chain, RiskReport } from "../risk/types";

type Snapshot = { id: string; report: RiskReport; fromSaved?: boolean };
type Result = { ok: true; snapshot: Snapshot } | { ok: false; response: Response };

/** A successful HTTP response may still describe a temporary failure of the chain provider. */
export async function loadGraphHistory(
  wallet: { address: string; chain: Chain }, request: () => Promise<Response>,
  onRetry: () => void, signal?: AbortSignal, readSaved?: () => Promise<Response>,
): Promise<Result> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    let response: Response;
    try {
      response = await request();
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      const saved = await fallback();
      if (saved) return saved;
      throw error;
    }
    if (!response.ok) {
      const saved = response.status >= 500 || response.status === 429 ? await fallback() : null;
      return saved ?? { ok: false, response };
    }
    const snapshot = await response.json() as Snapshot;
    const report = snapshot.report;
    if (!snapshot.id || report?.address !== wallet.address || report.chain !== wallet.chain) throw new Error("graph_source");
    if (report.facts.historyStatus !== "error" || report.facts.indexedHistory || report.nativeTrxHistory?.transfers.length) return { ok: true, snapshot };
    if (attempt === 1) {
      const saved = await fallback();
      if (saved) return saved;
      throw new Error("graph_source");
    }
    onRetry();
    await new Promise<void>(resolve => setTimeout(resolve, 1500));
  }

  async function fallback(): Promise<Result | null> {
    signal?.throwIfAborted();
    if (!readSaved) return null;
    try {
      const response = await readSaved();
      if (!response.ok) return null;
      const saved = await response.json() as Snapshot;
      signal?.throwIfAborted();
      if (!saved.id || saved.report?.address !== wallet.address || saved.report.chain !== wallet.chain) return null;
      return { ok: true, snapshot: { ...saved, fromSaved: true } };
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  }
}
