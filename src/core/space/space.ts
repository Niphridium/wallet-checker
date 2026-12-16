import "server-only";
import { storageClient } from "@/lib/storage/server";
import { spaceParts, type Space } from "./model";

/** Sizes of the parts now (core_space in 20261217010000_core_budget.sql); null when they could not be read. */
export async function readSpace(): Promise<Space | null> {
  const { data, error } = await storageClient().rpc("core_space");
  const parts = error ? null : spaceParts(data);
  return parts && { measuredAt: new Date().toISOString(), parts };
}
