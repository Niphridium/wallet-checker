import { validateAddress } from "@/lib/chains/address";
import { caseBody, caseRequest, caseResponse, readCase } from "@/lib/cases/server";
import { storageClient } from "@/lib/storage/server";
import { demoStateSchema, initialDemoState } from "@/lib/travel-rule/demo";
import { importDemo, syncInput, updateDemo, type DemoRevision } from "@/lib/travel-rule/sync";

const table = "wallet_demo_transfer_workspaces";
const respond = (value: unknown, status = 200) => caseResponse(value, status, { "Cache-Control": "private, no-store" });

async function read(owner: string): Promise<DemoRevision> {
  const { data, error } = await storageClient().from(table).select("revision,state").eq("owner_id", owner).maybeSingle();
  if (error) throw error;
  return data ? { revision: data.revision, state: demoStateSchema.parse(data.state) } : { revision: 0, state: initialDemoState() };
}

export async function GET(request: Request) {
  return caseRequest(request, async owner => {
    const current = await read(owner);
    if (new URL(request.url).searchParams.get("links") === "1") return respond({ caseLinks: current.state.caseLinks ?? {} });
    if (request.headers.get("X-Demo-Revision") === String(current.revision)) {
      return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
    }
    return respond(current);
  });
}

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const input = syncInput.safeParse(await caseBody(request));
    if (!input.success) return respond({ error: "invalid_demo_edit" }, 400);
    if (input.data.type === "edit" && input.data.action.type === "register_wallet") {
      const { location } = input.data.action;
      const checked = await validateAddress(location.address);
      if (!checked.ok || checked.chain !== location.chain || checked.address !== location.address) {
        return respond({ error: "invalid_wallet_address" }, 400);
      }
    }
    const current = await read(owner);
    if (current.revision !== input.data.revision) return respond(current, 409);
    // Store only a versioned reference on the demo side. Never edit case evidence.
    if (input.data.type === "edit" && input.data.action.type === "link") {
      const { caseId, version } = input.data.action.target;
      const target = await readCase(owner, caseId, undefined, false);
      if (!target || target.item.archived || target.item.closed || target.version !== version) {
        return respond({ error: "case_unavailable" }, 422);
      }
    }
    const result = input.data.type === "import" ? importDemo(current.state, input.data.state)
      : { state: updateDemo(current.state, input.data.action, new Date().toISOString()), conflicts: [] };
    if (JSON.stringify(current.state) === JSON.stringify(result.state)) return respond({ ...current, conflicts: result.conflicts });
    const revision = current.revision + 1;
    const db = storageClient();
    if (current.revision === 0) {
      const { error } = await db.from(table).insert({ owner_id: owner, revision, state: result.state });
      if (error?.code === "23505") return respond(await read(owner), 409);
      if (error) throw error;
    } else {
      const { data, error } = await db.from(table).update({ revision, state: result.state }).eq("owner_id", owner)
        .eq("revision", current.revision).select("revision").maybeSingle();
      if (error) throw error;
      if (!data) return respond(await read(owner), 409);
    }
    return respond({ revision, ...result });
  });
}
