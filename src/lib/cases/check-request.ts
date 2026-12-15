import { z } from "zod";

const period = z.object({ from: z.iso.date(), to: z.iso.date() })
  .refine(({ from, to }) => from >= "1970-01-01" && from <= to && to <= new Date().toISOString().slice(0, 10));
export const deepCheckRunInput = z.object({
  runId: z.uuid(), address: z.string().min(1).max(100), period: period.optional(), asset: z.enum(["USDT", "BTC"]).optional(),
}).refine(run => !run.asset || run.asset === (run.address.startsWith("T") ? "USDT" : "BTC"), { path: ["asset"] });

export function checkInputError(error: z.ZodError) {
  if (error.issues.some(issue => issue.path.includes("period"))) return "invalid_period";
  if (error.issues.some(issue => issue.path.includes("asset"))) return "invalid_asset";
  return "invalid_address";
}
