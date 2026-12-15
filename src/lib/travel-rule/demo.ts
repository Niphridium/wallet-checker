import { z } from "zod";
import { formatGraphUnits, parseGraphUnits } from "@/lib/risk/graph-transfer-filter";
import type { Chain } from "@/lib/risk/types";

export const transferStatuses = ["below_threshold", "manual_review", "pending", "matched", "mismatch", "wallet_review", "expired", "held", "no_response", "cancelled", "vasp_missing", "vasp_offline"] as const;
export type TransferStatus = typeof transferStatuses[number];
export const demoTransferIds = ["DEMO-TRON-01", "DEMO-BTC-01"] as const;
export type DemoTransferId = typeof demoTransferIds[number];
export const cancelReasons = ["duplicate", "incorrect", "withdrawn"] as const;
export type CancelReason = typeof cancelReasons[number];
export const demoVaspIds = ["VASP-D01", "VASP-D02", "VASP-D03", "VASP-D04", "VASP-D05"] as const;
export type DemoVaspId = typeof demoVaspIds[number];
export const demoVasps: Record<DemoVaspId, { name: string; networks: Chain[]; mode: "online" | "offline" | "silent" }> = {
  "VASP-D01": { name: "Demo Atlas", networks: ["tron", "bitcoin"], mode: "online" },
  "VASP-D02": { name: "Demo Beacon", networks: ["tron", "bitcoin"], mode: "offline" },
  "VASP-D03": { name: "Demo Cobalt", networks: ["tron", "bitcoin"], mode: "silent" },
  "VASP-D04": { name: "Demo Delta", networks: ["tron"], mode: "online" },
  "VASP-D05": { name: "Demo Ember", networks: ["bitcoin"], mode: "online" },
};
export const demoReplyModes = ["matching", "mismatch", "self_hosted", "name_format"] as const;
export type DemoReplyMode = typeof demoReplyModes[number];

type DemoWallet = { chain: Chain; address: string; reference: string };
type DemoTransfer = {
  id: DemoTransferId;
  chain: Chain;
  amount: string;
  sender: DemoWallet;
  recipient: DemoWallet;
  createdAt: string;
  dueAt: string;
};

export const demoTransfers: Record<DemoTransferId, DemoTransfer> = {
  "DEMO-TRON-01": {
    id: "DEMO-TRON-01", chain: "tron", amount: "250.00 USDT",
    sender: { chain: "tron", address: "TRKryUFGauzj8LQoA9H3x5pyEmYq5ma7tw", reference: "DEMO-C101" },
    recipient: { chain: "tron", address: "TZ9xPzXU2Ahm1oQgkx49a9c7enR84GKxg9", reference: "DEMO-C102" },
    createdAt: "2026-11-30T05:00:00.000Z", dueAt: "2026-12-01T05:00:00.000Z",
  },
  "DEMO-BTC-01": {
    id: "DEMO-BTC-01", chain: "bitcoin", amount: "0.015 BTC",
    sender: { chain: "bitcoin", address: "1MwP4cyhDBawRdnL1yhWu9BxePSE75v9w7", reference: "DEMO-C201" },
    recipient: { chain: "bitcoin", address: "1c8K7nafmcFG3aeVo8TgL2yWt2hnUuoNd", reference: "DEMO-C202" },
    createdAt: "2026-11-30T06:00:00.000Z", dueAt: "2026-12-01T06:00:00.000Z",
  },
};

export const demoWallets = Object.values(demoTransfers).flatMap(({ sender, recipient }) => [sender, recipient]);
export const demoPolicySchema = z.object({
  minimumUSDT: z.string().max(37).refine(value => parseGraphUnits(value, "USDT") !== undefined).optional(),
  minimumBTC: z.string().max(39).refine(value => parseGraphUnits(value, "BTC") !== undefined).optional(),
  nameMatch: z.enum(["exact", "normalized"]).optional(),
  inbound: z.enum(["auto", "manual"]).optional(),
  hours: z.number().int().min(1).max(168),
  timeout: z.enum(["record", "hold"]),
}).strict();
export type DemoPolicy = z.infer<typeof demoPolicySchema>;
export const defaultDemoPolicy: DemoPolicy = { hours: 24, timeout: "record" };

const statusEvent = z.object({ status: z.enum(transferStatuses), at: z.iso.datetime(), event: z.discriminatedUnion("type", [
  z.object({ type: z.literal("reply"), mode: z.enum(demoReplyModes) }),
  z.object({ type: z.literal("deadline"), outcome: z.enum(["no_response", "expired"]).optional() }),
  z.object({ type: z.literal("vasp"), provider: z.enum(demoVaspIds).nullable() }),
  z.object({ type: z.literal("restart"), dueAt: z.iso.datetime(), policy: demoPolicySchema.optional() }),
  z.object({ type: z.literal("wallet") }),
  z.object({ type: z.literal("approve") }),
  z.object({ type: z.literal("recheck_wallet") }),
  z.object({ type: z.literal("cancel"), reason: z.enum(cancelReasons) }),
  z.object({ type: z.literal("resend"), dueAt: z.iso.datetime(), policy: demoPolicySchema.optional() }),
]).optional() });
type StatusEvent = z.infer<typeof statusEvent>;
export const demoHolder = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["person", "organization"]),
}).strict();
export const walletLocation = z.object({
  address: z.string().min(26).max(90),
  chain: z.enum(["tron", "bitcoin"]),
}).strict();

export function walletBookReference(location: z.infer<typeof walletLocation>) {
  const known = demoWallets.find(wallet => wallet.chain === location.chain && wallet.address === location.address);
  return known?.reference ?? location.address;
}

const walletEntry = z.object({ location: walletLocation.optional(), holder: demoHolder.optional(), reference: z.string(), confirmed: z.boolean(), at: z.iso.datetime() });
export const demoCaseLink = z.object({ caseId: z.uuid(), version: z.number().int().positive() }).strict();
export const demoStateSchema = z.object({
  policy: demoPolicySchema.optional(),
  caseLinks: z.partialRecord(z.enum(demoTransferIds), demoCaseLink).optional(),
  history: z.partialRecord(z.enum(demoTransferIds), z.array(statusEvent)),
  wallets: z.array(walletEntry),
  clock: z.partialRecord(z.enum(demoTransferIds), z.iso.datetime()).optional(),
});
export type DemoState = z.infer<typeof demoStateSchema>;

export function initialDemoState(): DemoState {
  return {
    history: {},
    wallets: Object.values(demoTransfers).map(transfer => ({
      reference: transfer.sender.reference, confirmed: false, at: transfer.createdAt,
    })),
  };
}

export function readDemoState(raw: string | null): DemoState {
  if (raw === null) return initialDemoState();
  try {
    const parsed = demoStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initialDemoState();
  } catch {
    return initialDemoState();
  }
}

export function transferHistory(state: DemoState, id: DemoTransferId): StatusEvent[] {
  return [{ status: "pending", at: demoTransfers[id].createdAt }, ...state.history[id] ?? []];
}

function appendEvent(state: DemoState, id: DemoTransferId, event: StatusEvent): DemoState {
  return { ...state, history: { ...state.history, [id]: [...state.history[id] ?? [], event] } };
}

export const demoRequisiteFields = ["chain", "asset", "amount", "senderReference", "senderAddress", "recipientReference", "recipientAddress", "recipientName"] as const;
type Requisites = Record<typeof demoRequisiteFields[number], string> & { asset: "BTC" | "USDT" };
export function demoRequisites(id: DemoTransferId): Requisites {
  const transfer = demoTransfers[id];
  return {
    chain: transfer.chain === "tron" ? "TRON" : "BTC", asset: transfer.chain === "tron" ? "USDT" : "BTC",
    amount: transfer.amount.split(" ")[0], senderReference: transfer.sender.reference, senderAddress: transfer.sender.address,
    recipientName: transfer.chain === "tron" ? "Demo River" : "Demo Pine",
    recipientReference: transfer.recipient.reference, recipientAddress: transfer.recipient.address,
  };
}

export function demoReply(id: DemoTransferId, mode: DemoReplyMode): Requisites {
  const expected = demoRequisites(id);
  if (mode === "name_format") return { ...expected, recipientName: expected.recipientName.toUpperCase().replace(" ", "  ") };
  if (mode === "mismatch") {
    const different = parseGraphUnits(expected.amount, expected.asset)! + BigInt(1);
    return { ...expected, recipientReference: "DEMO-OTHER", amount: formatGraphUnits(different.toString(), expected.asset, "en-US").replaceAll(",", "") };
  }
  return { ...expected, amount: formatGraphUnits(parseGraphUnits(expected.amount, expected.asset)!.toString(), expected.asset, "en-US").replaceAll(",", "") };
}

export function compareDemoRequisites(expected: Requisites, received: Requisites, policy: DemoPolicy = defaultDemoPolicy) {
  const units = parseGraphUnits(expected.amount, expected.asset);
  return demoRequisiteFields.map(field => ({
    field, expected: expected[field], received: received[field],
    matches: field === "amount" ? units !== undefined && received.asset === expected.asset && units === parseGraphUnits(received.amount, received.asset)
      : field === "recipientName" && policy.nameMatch === "normalized"
        ? normalizeName(expected[field]) === normalizeName(received[field])
        : expected[field] === received[field],
  }));
}

function normalizeName(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

const hour = 3_600_000;
export function demoTransferProgress(state: DemoState, id: DemoTransferId) {
  const transfer = demoTransfers[id];
  const events = transferHistory(state, id);
  const last = events.at(-1)!;
  const restart = events.findLastIndex(item => item.event?.type === "restart" || item.event?.type === "resend");
  const session = events[restart];
  const selected = events.slice(restart + 1).findLast(item => item.event?.type === "vasp")?.event;
  const provider = selected?.type === "vasp" ? selected.provider : undefined;
  const blocked = last.status === "vasp_missing" || last.status === "vasp_offline";
  const silent = provider != null && demoVasps[provider].mode === "silent";
  const reply = events.slice(restart + 1).findLast(item => item.event?.type === "reply")?.event;
  const at = Math.max(Date.parse(last.at), Date.parse(transfer.createdAt), Date.parse(state.clock?.[id] ?? transfer.createdAt));
  // Existing histories used wall-clock time; give an unfinished legacy request a new demo window if necessary.
  const legacyAt = Date.parse(events.findLast(item => !item.event)?.at ?? transfer.createdAt);
  const legacyStart = legacyAt >= Date.parse(transfer.dueAt) ? legacyAt : Date.parse(transfer.createdAt);
  const dueAt = session?.event?.type === "restart" || session?.event?.type === "resend" ? Date.parse(session.event.dueAt) : legacyStart + Date.parse(transfer.dueAt) - Date.parse(transfer.createdAt);
  return {
    attempt: 1 + events.filter(item => item.event?.type === "restart" || item.event?.type === "resend").length,
    policy: (session?.event?.type === "restart" || session?.event?.type === "resend" ? session.event.policy : undefined) ?? defaultDemoPolicy,
    provider, blocked, silent,
    remainingHours: Math.max(0, Math.ceil((dueAt - at) / hour)),
    at, dueAt, status: last.status, replyMode: reply?.type === "reply" ? reply.mode : undefined,
    active: blocked || last.status === "pending" || last.status === "mismatch" || last.status === "wallet_review" || last.status === "manual_review",
  };
}

export function chooseDemoVasp(state: DemoState, id: DemoTransferId, provider: DemoVaspId | null): DemoState {
  const progress = demoTransferProgress(state, id);
  if ((!progress.blocked && progress.status !== "pending") || progress.provider === provider) return state;
  if (provider && !demoVasps[provider].networks.includes(demoTransfers[id].chain)) return state;
  const status = !provider ? "vasp_missing" : demoVasps[provider].mode === "offline" ? "vasp_offline" : "pending";
  return appendEvent(state, id, { status, at: new Date(progress.at).toISOString(), event: { type: "vasp", provider } });
}

export function advanceDemoClock(state: DemoState, id: DemoTransferId, amount: "hour" | "deadline"): DemoState {
  const progress = demoTransferProgress(state, id);
  if (!progress.active || progress.blocked) return state;
  const next = amount === "deadline" ? Math.max(progress.at, progress.dueAt) : progress.at + hour;
  const at = new Date(next).toISOString();
  const updated = { ...state, clock: { ...state.clock, [id]: at } };
  const outcome = progress.status === "pending" ? "no_response" : "expired";
  return next < progress.dueAt ? updated : appendEvent(updated, id, {
    status: progress.policy.timeout === "hold" ? "held" : outcome, at: new Date(progress.dueAt).toISOString(), event: { type: "deadline", outcome },
  });
}

export function cancelDemoTransfer(state: DemoState, id: DemoTransferId, reason: CancelReason): DemoState {
  const progress = demoTransferProgress(state, id);
  if (!progress.active && progress.status !== "held") return state;
  return appendEvent(state, id, { status: "cancelled", at: new Date(progress.at).toISOString(), event: { type: "cancel", reason } });
}

export function restartDemoTransfer(state: DemoState, id: DemoTransferId, type: "restart" | "resend" = "restart"): DemoState {
  const progress = demoTransferProgress(state, id);
  if (progress.blocked || (type === "restart" ? progress.active : progress.status === "matched")) return state;
  const start = progress.at + 1000;
  const policy = { ...(state.policy ?? defaultDemoPolicy) };
  const at = new Date(start).toISOString();
  const dueAt = new Date(start + policy.hours * hour).toISOString();
  const { amount, asset } = demoRequisites(id);
  const minimum = asset === "BTC" ? policy.minimumBTC : policy.minimumUSDT;
  const threshold = parseGraphUnits(minimum ?? "0", asset)!;
  const status = parseGraphUnits(amount, asset)! < threshold ? "below_threshold" : "pending";
  return appendEvent({ ...state, clock: { ...state.clock, [id]: at } }, id, { status, at, event: { type, dueAt, policy } });
}

export function applyDemoReply(state: DemoState, id: DemoTransferId, mode: DemoReplyMode): DemoState {
  const progress = demoTransferProgress(state, id);
  if (!progress.active || progress.blocked || progress.silent || progress.replyMode === mode) return state;
  if (progress.at >= progress.dueAt) return advanceDemoClock(state, id, "deadline");
  const matches = compareDemoRequisites(demoRequisites(id), demoReply(id, mode), progress.policy).every(row => row.matches);
  const needsWallet = mode === "self_hosted" && !state.wallets.some(wallet => wallet.reference === demoTransfers[id].recipient.reference && wallet.confirmed);
  const status = !matches ? "mismatch" : needsWallet ? "wallet_review" : inboundMatchStatus(progress.policy);
  return appendEvent(state, id, { status, at: new Date(progress.at).toISOString(), event: { type: "reply", mode } });
}

function inboundMatchStatus(policy: DemoPolicy) {
  return policy.inbound === "manual" ? "manual_review" : "matched";
}

export function requireCurrentWalletVerification(state: DemoState, reference: string): DemoState {
  const transfer = Object.values(demoTransfers).find(item => item.recipient.reference === reference);
  if (!transfer || state.wallets.some(wallet => wallet.reference === reference && wallet.confirmed)) return state;
  const progress = demoTransferProgress(state, transfer.id);
  if (progress.status !== "manual_review" || progress.replyMode !== "self_hosted") return state;
  return appendEvent(state, transfer.id, { status: "wallet_review", at: new Date(progress.at).toISOString(), event: { type: "recheck_wallet" } });
}

export function approveDemoTransfer(state: DemoState, id: DemoTransferId): DemoState {
  const progress = demoTransferProgress(state, id);
  if (progress.status !== "manual_review") return state;
  if (progress.at >= progress.dueAt) return advanceDemoClock(state, id, "deadline");
  const checked = requireCurrentWalletVerification(state, demoTransfers[id].recipient.reference);
  if (checked !== state) return checked;
  return appendEvent(state, id, { status: "matched", at: new Date(progress.at).toISOString(), event: { type: "approve" } });
}

export function setDemoWalletVerification(state: DemoState, reference: string, confirmed: boolean, at: string): DemoState {
  if (!state.wallets.some(wallet => wallet.reference === reference && wallet.confirmed !== confirmed)) return state;
  const updated = { ...state, wallets: state.wallets.map(wallet => wallet.reference === reference ? { ...wallet, confirmed, at } : wallet) };
  const transfer = Object.values(demoTransfers).find(item => item.recipient.reference === reference);
  if (!confirmed) return requireCurrentWalletVerification(updated, reference);
  if (!transfer) return updated;
  const progress = demoTransferProgress(updated, transfer.id);
  if (progress.status !== "wallet_review") return updated;
  if (progress.at >= progress.dueAt) return advanceDemoClock(updated, transfer.id, "deadline");
  return appendEvent(updated, transfer.id, { status: inboundMatchStatus(progress.policy), at: new Date(progress.at).toISOString(), event: { type: "wallet" } });
}
