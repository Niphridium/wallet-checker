import { z } from "zod";
import { graphLibraryPreview, graphFocusMatches, graphSearchModes, type GraphLibraryItem } from "@/lib/cases/graph-library";
import { buildCaseCanvas, layoutCaseGraph } from "@/lib/cases/graph-layout";
import { buildCaseGraph, type CaseDocument } from "@/lib/cases/model";
import { caseRequest, caseResponse } from "@/lib/cases/server";
import { validateAddress } from "@/lib/chains/address";
import type { Chain } from "@/lib/risk/types";
import { storageClient } from "@/lib/storage/server";
import { normalizeTransactionHash } from "@/lib/transactions/model";

const PAGE_SIZE = 20;
const input = z.object({
  q: z.string().trim().max(100).optional(),
  title: z.string().trim().max(100).optional(),
  mode: z.enum(graphSearchModes).optional(),
  page: z.coerce.number().int().min(0).max(1000).default(0),
});
type MatchedVersion = Pick<GraphLibraryItem, "id" | "title" | "current_version" | "updated_at"> & {
  matched_version: number; matched_chains: Chain[]; document: CaseDocument;
};
type NamedVersion = Omit<MatchedVersion, "matched_chains"> & {
  match_kind: "title" | "label" | "entity"; match_node: string | null; match_name: string;
};

function summary(graph: ReturnType<typeof buildCaseGraph>, document: CaseDocument) {
  const addresses = new Set(document.addresses.map(a => a.address));
  const canvas = document.snapshots.some(s => !addresses.has(s.address))
    ? buildCaseCanvas(document) : layoutCaseGraph(graph, document.positions);
  return { nodes: graph.nodes.length, edges: graph.edges.length, preview: graphLibraryPreview(canvas, document) };
}

// Each page contains at most 20 distinct cases. The database allows one active review per case/version pair.
async function libraryPage(owner: string, graphs: GraphLibraryItem[], more: boolean) {
  if (!graphs.length) return caseResponse({ graphs, more });
  const db = storageClient();
  const cases = graphs.map(item => item.id);
  const versions = [...new Set(graphs.map(item => item.match?.version ?? item.current_version))];
  const { data: reviews, error } = await db.from("wallet_case_reviews").select("id,case_id,case_version,status")
    .eq("owner_id", owner).is("revoked_at", null).in("case_id", cases).in("case_version", versions);
  if (error) throw error;
  return caseResponse({ more, graphs: graphs.map(item => {
    const version = item.match?.version ?? item.current_version;
    const review = reviews.find(row => row.case_id === item.id && row.case_version === version);
    return { ...item, review: review ? { id: review.id, status: review.status } : undefined };
  }) });
}

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = input.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return caseResponse({ error: "invalid_query" }, 400);
    const { q, title, mode = q === undefined ? "title" : "auto", page } = parsed.data;
    const search = q ?? title ?? "";
    const db = storageClient();
    if (search && (mode === "auto" || mode === "address" || mode === "transaction")) {
      const wallet = mode !== "transaction" ? await validateAddress(search) : undefined;
      const hash = !wallet?.ok && mode !== "address" ? normalizeTransactionHash(search) : null;
      if (mode === "address" && !wallet?.ok) return caseResponse({ error: "invalid_address" }, 400);
      if (mode === "transaction" && !hash) return caseResponse({ error: "invalid_hash" }, 400);
      const query = wallet?.ok ? wallet.address : hash;
      if (query) {
        const kind = wallet?.ok ? "address" : "transaction";
        const { data, error } = await db.rpc("search_wallet_graph_versions", {
          p_owner: owner, p_kind: kind, p_query: query, p_chain: wallet?.ok ? wallet.chain : null,
          p_offset: page * PAGE_SIZE,
        });
        if (error) throw error;
        const matches = data as MatchedVersion[];
        const focus = { kind, value: query } as const;
        const graphs: GraphLibraryItem[] = matches.slice(0, PAGE_SIZE).map(({ document, matched_version, matched_chains, ...item }) => {
          const graph = buildCaseCanvas(document, focus);
          const onGraph = graphFocusMatches(graph, focus).length > 0;
          const note = !onGraph && document.annotations?.find(({ transfer }) => transfer && (kind === "transaction"
            ? transfer.txId.toLowerCase() === query
            : [transfer.from, transfer.to].some(address => (/^bc1/i.test(address) ? address.toLowerCase() : address) === query)));
          const target = note ? { kind: "node" as const, value: "annotation:" + note.id } : focus;
          return { ...item, title: document.title, nodes: graph.nodes.length, edges: graph.edges.length, preview: graphLibraryPreview(graph, document),
            match: { ...target, version: matched_version, chains: matched_chains, section: onGraph || note ? "graph" : "evidence" } };
        });
        return libraryPage(owner, graphs, matches.length > PAGE_SIZE);
      }
    }

    if (search && (mode === "auto" || mode === "label" || mode === "entity")) {
      const { data, error } = await db.rpc("search_wallet_graph_names", {
        p_owner: owner, p_kind: mode, p_query: search, p_offset: page * PAGE_SIZE,
      });
      if (error) throw error;
      const matches = data as NamedVersion[];
      const graphs: GraphLibraryItem[] = matches.slice(0, PAGE_SIZE).map(({ document, matched_version, match_kind, match_node, match_name, ...item }) => {
        const graph = buildCaseGraph(document);
        const match = match_kind !== "title" && match_node && graph.nodes.some(node => node.id === match_node)
          ? { kind: "node", value: match_node, nameKind: match_kind } as const
          : { kind: "title", value: item.title } as const;
        return { ...item, title: document.title, ...summary(graph, document),
          match: { ...match, version: matched_version, chains: [], section: "graph", name: match_name } };
      });
      return libraryPage(owner, graphs, matches.length > PAGE_SIZE);
    }

    const cases = db.from("wallet_cases").select("id,title,current_version,updated_at")
      .eq("owner_id", owner).eq("archived", false).order("updated_at", { ascending: false }).order("id")
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    if (search) cases.ilike("title", `%${search.replace(/[\\%_*]/g, character => character === "*" ? "\\*" : `\\${character}`)}%`);
    const { data, error } = await cases;
    if (error) throw error;
    const items = data.slice(0, PAGE_SIZE);
    const graphs = await Promise.all(items.map(async item => {
      const { data: snapshot, error: snapshotError } = await db.from("wallet_case_versions").select("document")
        .eq("case_id", item.id).eq("version", item.current_version).single();
      if (snapshotError) throw snapshotError;
      const document = snapshot.document as CaseDocument;
      const graph = buildCaseGraph(document);
      return { ...item, ...summary(graph, document) };
    }));
    return libraryPage(owner, graphs, data.length > PAGE_SIZE);
  });
}
