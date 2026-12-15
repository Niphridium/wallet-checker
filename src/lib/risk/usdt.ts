import type { TronTransferConflict, TronTransferObservation } from "./types";

const UNITS_PER_USDT = 1_000_000;
export const USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";

export type UsdtAmount = { amount: number; amountUnits?: string };

export function usdtUnits({ amount, amountUnits }: UsdtAmount): bigint {
  return typeof amountUnits === "string" && /^\d{1,81}$/.test(amountUnits)
    ? BigInt(amountUnits)
    : BigInt(Math.round(amount * UNITS_PER_USDT));
}

export function usdtFromUnits(units: bigint): number {
  return Number(units) / UNITS_PER_USDT;
}

export function sumUsdt(transfers: UsdtAmount[]): number {
  return usdtFromUnits(transfers.reduce((units, transfer) => units + usdtUnits(transfer), BigInt(0)));
}

// A snapshot may retain fewer transactions than its reported turnover.
export function coveredUsdtUnits(volume: number | undefined, transfers?: readonly UsdtAmount[]) {
  if (!transfers?.length) return undefined;
  let total = BigInt(0);
  for (const transfer of transfers) {
    if (!transfer.amountUnits || !/^\d{1,81}$/.test(transfer.amountUnits)) return undefined;
    total += BigInt(transfer.amountUnits);
  }
  return usdtFromUnits(total) >= (volume ?? 0) ? total : undefined;
}

export class TransferObservations {
  private events = new Map<string, TronTransferConflict>();
  private disputed = new Set<string>();

  add(txId: string, eventIndex: number, value: TronTransferObservation) {
    const id = txId + ":" + eventIndex;
    const event = this.events.get(id);
    if (!event) {
      this.events.set(id, { txId, eventIndex, observations: [value] });
      return;
    }

    let repeated = false;
    for (const previous of event.observations) {
      if (previous.from !== value.from || previous.to !== value.to || previous.amountUnits !== value.amountUnits || (previous.timestamp !== undefined && value.timestamp !== undefined && previous.timestamp !== value.timestamp)) {
        this.disputed.add(id);
      } else if (previous.source === value.source && previous.timestamp === value.timestamp && previous.checkedAt === value.checkedAt) {
        repeated = true;
      }
    }
    if (!repeated) event.observations.push(value);
  }

  accepts(row: { txId: string; eventIndex?: number }) {
    return row.eventIndex === undefined || !this.disputed.has(row.txId + ":" + row.eventIndex);
  }

  conflicts() {
    return [...this.disputed].map(id => this.events.get(id)!).sort((a, b) => a.txId.localeCompare(b.txId) || a.eventIndex - b.eventIndex);
  }
}
