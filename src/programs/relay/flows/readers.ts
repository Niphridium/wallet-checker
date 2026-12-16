import "server-only";
import { validateAddress } from "@/lib/chains/address";
import type { LookupPort } from "./interpret";
import { listContains, reportRead, subjectHistory } from "./store";

/**
 * The one port of the interpreter on the server: each named query calls its SQL function of reading with the owner
 * (02-decisions.md «Именованные запросы»). A released version reads only the personal lists it pinned at the request;
 * a dry run of a draft passes null and reads the owner's lists by name. Nothing here writes.
 */
export function lookupPort(owner: string, lists: string[] | null): LookupPort {
  return async ({ lookup, args }) => {
    if (lookup === "report.summary") {
      const report = await reportRead(owner, args.id);
      if (!report) throw new Error("report_missing");
      const { score, verdict, level, flagCodes, highFlags, counterparties, coverage, generatedAt, sha256 } = report;
      return { score, verdict, level, flagCodes, highFlags, counterparties, coverage, generatedAt, sha256 };
    }
    if (lookup === "list.contains") {
      const wallet = await validateAddress(args.value);
      if (!wallet.ok) throw new Error("not_wallet_address");
      const answer = await listContains(owner, lists, args.list, wallet.chain, wallet.address);
      // No such list, or it was archived: the run records an unknown answer, never «not in the list».
      if (!answer) throw new Error("list_missing");
      return answer;
    }
    const [, network, address] = args.subject.split(":");
    const wallet = await validateAddress(address ?? "");
    if (!wallet.ok || wallet.chain !== (network === "btc" ? "bitcoin" : "tron")) throw new Error("bad_subject");
    return subjectHistory(owner, wallet.chain, wallet.address);
  };
}
