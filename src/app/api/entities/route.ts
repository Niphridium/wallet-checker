import { CHAINS } from "@/lib/chains/chain";
import { z } from "zod";
import { ownerRoute, privateJson } from "@/lib/api/owner-route";
import { validateAddress } from "@/lib/chains/address";
import { currentPersonalLabelFilter } from '@/lib/lists/model';
import type { EntityAddress, EntityCatalog, PersonalLabel } from "@/lib/entities/model";
import { serviceDisclosures } from "@/lib/entities/disclosures";
import { currentOfac } from "@/lib/ofac/runtime";
import { storageClient } from "@/lib/storage/server";
import type { Chain } from "@/lib/risk/types";

const PAGE_SIZE = 20;
const queryInput = z.object({
  chain: z.enum(CHAINS).default("tron"),
  source: z.enum(["ofac", "personal", "services"]).default("ofac"),
  address: z.string().trim().max(100).default(""),
  name: z.string().trim().max(120).default(""),
  page: z.coerce.number().int().min(0).max(250).default(0),
});
const personalFields = "id,label,category,reason,source,updated_at";

function activePersonalLabels(owner: string, chain: Chain) {
  return storageClient().from("wallet_personal_addresses").select(`address,${personalFields}`)
    .eq("owner_id", owner).eq("chain", chain).eq("active", true).or(currentPersonalLabelFilter());
}

export async function GET(request: Request) {
  return ownerRoute(request, "/api/entities", async owner => {
    const query = queryInput.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) return privateJson({ error: "invalid_query" }, 400);
    const { address, chain, page, source, name: search } = query.data;

    if (address) {
      const wallet = await validateAddress(address);
      if (!wallet.ok) return privateJson({ error: "invalid_address" }, 400);
      const [list, { data, error }] = await Promise.all([
        currentOfac(wallet.chain),
        activePersonalLabels(owner, wallet.chain).eq("address", wallet.address).maybeSingle(),
      ]);
      if (error) throw error;
      const entry = list.lookup(wallet.address);
      const row: EntityAddress = { chain: wallet.chain, address: wallet.address,
        ofac: entry && { name: entry.name, aliases: entry.aliases, uid: entry.uid, programs: entry.programs, publishDate: list.publishDate },
        disclosure: serviceDisclosures.find(item => item.chain === wallet.chain && item.address === wallet.address)?.disclosure,
        personal: data ? data as PersonalLabel : undefined,
      };
      return privateJson({ rows: [row], more: false, ofacAvailable: list.available } satisfies EntityCatalog);
    }

    const offset = page * PAGE_SIZE;
    if (source === "services") {
      const needle = search.toLowerCase();
      const entries = serviceDisclosures.filter(item => item.chain === chain && item.disclosure.name.toLowerCase().includes(needle));
      return privateJson({ rows: entries.slice(offset, offset + PAGE_SIZE), more: entries.length > offset + PAGE_SIZE } satisfies EntityCatalog);
    }
    if (source === "ofac") {
      const list = await currentOfac(chain);
      const needle = search.toLowerCase();
      const entries = Object.entries(list.entries).filter(([, item]) => !needle ||
        [item.name, ...item.aliases ?? []].some(value => value.toLowerCase().includes(needle)))
        .sort(([left], [right]) => left.localeCompare(right));
      const rows = entries.slice(offset, offset + PAGE_SIZE).map(([address, { name, aliases, uid, programs }]) => ({
        chain, address, ofac: { name, aliases, uid, programs, publishDate: list.publishDate },
      }));
      return privateJson({ rows, more: entries.length > offset + PAGE_SIZE, ofacAvailable: list.available } satisfies EntityCatalog);
    }

    const labels = activePersonalLabels(owner, chain);
    if (search) labels.filter("label", "imatch", search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const { data, error } = await labels.order("updated_at", { ascending: false }).order("id").range(offset, offset + PAGE_SIZE);
    if (error) throw error;
    const rows = data.slice(0, PAGE_SIZE).map(({ address, ...personal }) => ({
      chain, address, personal: personal as PersonalLabel,
    }));
    return privateJson({ rows, more: data.length > PAGE_SIZE } satisfies EntityCatalog);
  });
}
