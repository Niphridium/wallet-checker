import { z } from "zod";
import {
  requireCurrentWalletVerification, walletLocation, walletBookReference, demoHolder, approveDemoTransfer, demoPolicySchema, chooseDemoVasp, demoVaspIds, demoCaseLink, cancelDemoTransfer, cancelReasons, advanceDemoClock, applyDemoReply, demoReplyModes, demoStateSchema, demoTransferIds, demoWallets,
  restartDemoTransfer, setDemoWalletVerification, type DemoState,
} from "./demo";

const transfer = z.enum(demoTransferIds);
const reference = z.string().refine(value => demoWallets.some(wallet => wallet.reference === value));
const bookReference = z.union([reference, walletLocation.shape.address]);
const legacy = demoStateSchema.refine(value => value.wallets.length <= demoWallets.length &&
  new Set(value.wallets.map(item => item.reference)).size === value.wallets.length &&
  value.wallets.every(item => reference.safeParse(item.reference).success));

export const demoAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("policy"), policy: demoPolicySchema }).strict(),
  z.object({ type: z.literal("link"), transfer, target: demoCaseLink }).strict(),
  z.object({ type: z.literal("unlink"), transfer }).strict(),
  z.object({ type: z.literal("vasp"), transfer, provider: z.enum(demoVaspIds).nullable() }).strict(),
  z.object({ type: z.literal("reply"), transfer, mode: z.enum(demoReplyModes) }),
  z.object({ type: z.literal("advance"), transfer, amount: z.enum(["hour", "deadline"]) }),
  z.object({ type: z.literal("approve"), transfer }).strict(),
  z.object({ type: z.literal("restart"), transfer }),
  z.object({ type: z.literal("cancel"), transfer, reason: z.enum(cancelReasons) }).strict(),
  z.object({ type: z.literal("resend"), transfer }).strict(),
  z.object({ type: z.literal("register_wallet"), location: walletLocation, holder: demoHolder }).strict(),
  z.object({ type: z.literal("holder"), reference: bookReference, holder: demoHolder }).strict(),
  z.object({ type: z.literal("remove_wallet"), reference: bookReference }).strict(),
  z.object({ type: z.literal("add"), reference }),
  z.object({ type: z.literal("verify"), reference: bookReference, confirmed: z.boolean() }),
]);
export type DemoAction = z.infer<typeof demoAction>;
export type DemoRevision = { revision: number; state: DemoState };

export const syncInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("edit"), revision: z.number().int().nonnegative(), action: demoAction }).strict(),
  z.object({ type: z.literal("import"), revision: z.number().int().nonnegative(), state: legacy }).strict(),
]);

export function updateDemo(state: DemoState, action: DemoAction, now: string) {
  switch (action.type) {
    case "policy": return { ...state, policy: action.policy };
    case "link": return { ...state, caseLinks: { ...state.caseLinks, [action.transfer]: action.target } };
    case "unlink": {
      if (!state.caseLinks?.[action.transfer]) return state;
      const caseLinks = { ...state.caseLinks };
      delete caseLinks[action.transfer];
      return { ...state, caseLinks };
    }
    case "vasp": return chooseDemoVasp(state, action.transfer, action.provider);
    case "reply": return applyDemoReply(state, action.transfer, action.mode);
    case "advance": return advanceDemoClock(state, action.transfer, action.amount);
    case "cancel": return cancelDemoTransfer(state, action.transfer, action.reason);
    case "resend": return restartDemoTransfer(state, action.transfer, "resend");
    case "approve": return approveDemoTransfer(state, action.transfer);
    case "restart": return restartDemoTransfer(state, action.transfer);
    case "verify": return setDemoWalletVerification(state, action.reference, action.confirmed, now);
    case "register_wallet": {
      const reference = walletBookReference(action.location);
      if (state.wallets.some(wallet => wallet.reference === reference)) return state;
      const entry = { reference, location: action.location, holder: action.holder, confirmed: false, at: now };
      return { ...state, wallets: [...state.wallets, entry] };
    }
    case "holder": {
      const entry = state.wallets.find(wallet => wallet.reference === action.reference);
      if (!entry || (entry.holder?.kind === action.holder.kind && entry.holder.name === action.holder.name)) return state;
      const updated = { ...state, wallets: state.wallets.map(wallet => wallet === entry
        ? { ...wallet, holder: action.holder, confirmed: false, at: now } : wallet) };
      return requireCurrentWalletVerification(updated, action.reference);
    }
    case "remove_wallet": {
      const wallets = state.wallets.filter(wallet => wallet.reference !== action.reference);
      return requireCurrentWalletVerification({ ...state, wallets }, action.reference);
    }
    case "add": return state.wallets.some(item => item.reference === action.reference) ? state :
      { ...state, wallets: [...state.wallets, { reference: action.reference, confirmed: false, at: now }] };
  }
}

// Compare parsed events in schema order. PostgreSQL may reorder jsonb object keys.
export function importDemo(previous: DemoState, local: DemoState) {
  const next = demoStateSchema.parse(previous);
  const incoming = demoStateSchema.parse(local);
  const conflicts: string[] = [];
  for (const id of demoTransferIds) {
    const left = next.history[id] ?? [], right = incoming.history[id] ?? [];
    const length = Math.min(left.length, right.length);
    if (JSON.stringify(left.slice(0, length)) !== JSON.stringify(right.slice(0, length))) {
      conflicts.push(id);
      continue;
    }
    if (right.length > left.length) next.history[id] = right;
    const stamp = incoming.clock?.[id];
    if (stamp && (!next.clock?.[id] || Date.parse(stamp) > Date.parse(next.clock[id]!))) {
      next.clock = { ...next.clock, [id]: stamp };
    }
  }
  for (const wallet of incoming.wallets) {
    const index = next.wallets.findIndex(item => item.reference === wallet.reference);
    if (index === -1) next.wallets.push(wallet);
    else if (Date.parse(wallet.at) > Date.parse(next.wallets[index].at)) next.wallets[index] = wallet;
    else if (wallet.at === next.wallets[index].at && wallet.confirmed !== next.wallets[index].confirmed) conflicts.push(wallet.reference);
  }
  return { state: next, conflicts };
}
