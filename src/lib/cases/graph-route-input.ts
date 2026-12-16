import { z } from "@/lib/zod";
import type { GraphRouteSelection } from "@/lib/risk/graph-indirect";
import type { CaseDocument } from "./model";

export type GraphDraftDocument = CaseDocument & { pendingRoutes?: GraphRouteSelection[] };

const leg = z.object({
  from: z.string().min(1).max(100), to: z.string().min(1).max(100), txId: z.string().regex(/^[0-9a-f]{64}$/i),
  time: z.number().int().positive().max(8640000000000000), units: z.string().regex(/^[1-9][0-9]{0,80}$/),
});
export const graphRouteInput = z.object({ asset: z.enum(["USDT","TRX","BTC"]), hops: z.tuple([leg,leg]) });

export function graphRouteKey(route: GraphRouteSelection) {
  return JSON.stringify([route.asset, route.hops.map(hop => [hop.from, hop.to, hop.txId.toLowerCase(), hop.time, hop.units])]);
}
