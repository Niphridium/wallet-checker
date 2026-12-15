import { createHash } from "node:crypto";
import { z } from "zod";
import { caseBody, caseRequest, caseResponse, commitCase } from "@/lib/cases/server";
import { demoTransferIds, demoTransfers } from "@/lib/travel-rule/demo";

const input = z.object({ transferId: z.enum(demoTransferIds), lang: z.enum(["ru", "en"]) }).strict();

export async function POST(request: Request) {
  return caseRequest(request, async owner => {
    const parsed = input.safeParse(await caseBody(request));
    if (!parsed.success) return caseResponse({ error: "invalid_demo_transfer" }, 400);
    const { transferId, lang } = parsed.data;
    const transfer = demoTransfers[transferId];
    const hash = createHash("sha256").update(`wallet-checker:travel-rule-demo:${owner}:${transferId}`).digest("hex");
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const ru = lang === "ru";
    const version = await commitCase(owner, id, 0, {
      title: `Travel Rule · Demo · ${transferId}`,
      notes: [
        ru ? "Демонстрационный перевод. Все сведения синтетические." : "Demo transfer. All details are synthetic.",
        `${transferId} · ${transfer.amount}`,
        `${ru ? "Отправитель" : "Sender"} · ${transfer.sender.reference}`,
        `${ru ? "Получатель" : "Recipient"} · ${transfer.recipient.reference}`,
      ].join("\n"),
      addresses: [transfer.sender, transfer.recipient].map(({ chain, address }) => ({ chain, address })),
      snapshots: [], positions: {}, travelRuleDemo: { transferId },
    });
    return version ? caseResponse({ id }) : caseResponse({ error: "not_found" }, 404);
  });
}
