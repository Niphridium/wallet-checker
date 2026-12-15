import "server-only";
import type { RiskReport } from "@/lib/risk/types";
import { reportDigest, storageClient } from "@/lib/storage/server";

export function monitorLimitError(error: { message: string } | null) {
  return error?.message.includes("Maximum 5 active monitors") ?? false;
}

export function startMonitor(owner: string, report: RiskReport, label: string | null = null) {
  return storageClient().rpc("start_wallet_monitor", {
    p_owner: owner, p_report: report, p_digest: reportDigest(report), p_label: label,
  });
}
