import "server-only";
import type { SavedRiskSnapshot } from "@/lib/reports/saved-risk";
import { storageClient } from "@/lib/storage/server";

export async function readSavedRiskSnapshot(owner: string, id: string): Promise<SavedRiskSnapshot | null> {
  const { data, error } = await storageClient().from("wallet_reports").select("id,generated_at,digest,report")
    .eq("owner_id", owner).eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}
