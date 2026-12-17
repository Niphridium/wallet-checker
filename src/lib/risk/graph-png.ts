import type { Core } from "cytoscape";
import { getDict, type Lang } from "@/lib/i18n";
import { FONT, REPORT } from "@/lib/ui/palette";
import { formatGraphUnits, type TransferFilter } from "./graph-transfer-filter";

export type GraphPngSource = { filename: string; title: string; details: string };

export function graphPngFilters(lang: Lang, direction: "all" | "in" | "out", riskOnly: boolean, filter?: TransferFilter) {
  const ru = lang === "ru";
  const { from, until, asset, minimum } = filter ?? {};
  const items: string[] = [];
  if (direction === "in") items.push(ru ? "Входящие переводы" : "Incoming transfers");
  if (direction === "out") items.push(ru ? "Исходящие переводы" : "Outgoing transfers");
  if (riskOnly) items.push(ru ? "Санкции или заморозка" : "Sanctioned or frozen");
  if (asset) items.push(asset);
  if (from !== undefined || until !== undefined) {
    const start = from === undefined ? "" : new Date(from).toISOString().slice(0, 10);
    const through = until === undefined ? "" : new Date(until - 1).toISOString().slice(0, 10);
    if (start && through) items.push(start === through ? `${start} UTC` : `${start} – ${through} UTC`);
    else if (start) items.push(`${ru ? "С" : "From"} ${start} UTC`);
    else items.push(`${ru ? "По" : "Through"} ${through} UTC`);
  }
  if (asset && minimum !== undefined) {
    items.push(`${ru ? "За транзакцию" : "Per transaction"} ≥ ${formatGraphUnits(minimum.toString(), asset, getDict(lang).locale)} ${asset}`);
  }
  return items.join(" · ");
}

const margin = 32;
const maxGraphWidth = 3000;
const maxGraphHeight = 2800;

export function wrapGraphText(context: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const combined = line ? `${line} ${word}` : word;
    if (context.measureText(combined).width <= width) {
      line = combined;
    } else {
      if (line) lines.push(line);
      line = "";
      for (const char of word) {
        if (context.measureText(line + char).width > width) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The picture leaves the site, so its frame takes the light theme, as the canvas does while it is drawn. */
async function composeGraphPng(bitmap: Blob, brand: string, title: string, details: string[], fontFamily: string) {
  const image = await createImageBitmap(bitmap);
  try {
    const canvas = document.createElement("canvas");
    const width = Math.max(880, image.width + margin * 4);
    canvas.width = width;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    const textWidth = width - margin * 2;
    const family = [fontFamily, FONT.sans, "sans-serif"].filter(Boolean).join(", ");
    const titleFont = "600 30px " + family;
    const bodyFont = "16px " + family;
    context.font = titleFont;
    const titleLines = wrapGraphText(context, title, textWidth);
    context.font = bodyFont;
    const detailLines = details.flatMap(line => wrapGraphText(context, line, textWidth));
    const top = 64 + titleLines.length * 35 + detailLines.length * 23 + 16;
    const panelHeight = Math.max(256, image.height + margin * 2);
    canvas.height = top + panelHeight + margin;

    context.fillStyle = REPORT.paper;
    context.fillRect(0, 0, width, canvas.height);
    context.textBaseline = "top";
    context.fillStyle = REPORT.ink;
    context.font = "600 16px " + family;
    context.fillText(brand, margin, margin);
    context.font = titleFont;
    titleLines.forEach((line, index) => context.fillText(line, margin, 61 + index * 35));
    context.fillStyle = REPORT.inkSoft;
    context.font = bodyFont;
    detailLines.forEach((line, index) => context.fillText(line, margin, 65 + titleLines.length * 35 + index * 23));

    context.fillStyle = REPORT.surface;
    context.fillRect(margin, top, textWidth, panelHeight);
    context.strokeStyle = REPORT.rule;
    context.strokeRect(margin + 0.5, top + 0.5, textWidth - 1, panelHeight - 1);
    context.save();
    context.fillStyle = REPORT.rule;
    for (let y = top + 13; y < top + panelHeight - 8; y += 22) {
      for (let x = margin + 13; x < width - margin - 8; x += 22) context.fillRect(x, y, 2, 2);
    }
    context.restore();
    context.drawImage(image, Math.round((width - image.width) / 2), top + Math.round((panelHeight - image.height) / 2));
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => result ? resolve(result) : reject(new Error("PNG unavailable")), "image/png");
    });
  } finally {
    image.close();
  }
}

export async function renderGraphPng(cy: Core, brand: string, title: string, details: string[]) {
  // На экране мелкие подписи скрыты; в файл попадают все.
  const elements = cy.elements();
  const bounds = cy.elements().boundingBox();
  const scale = Math.min(2, maxGraphWidth / Math.ceil(bounds.w), maxGraphHeight / Math.ceil(bounds.h));
  elements.style("min-zoomed-font-size", 0);
  let image: Promise<Blob>;
  try {
    // Cytoscape draws to its export canvas before returning the encoding promise.
    image = cy.png({ full: true, output: "blob-promise", maxWidth: maxGraphWidth, maxHeight: maxGraphHeight, scale });
  } finally {
    elements.removeStyle("min-zoomed-font-size");
  }
  // Шрифт интерфейса: next/font задаёт семейство Inter через переменную --font-sans.
  return composeGraphPng(await image, brand, title, details, getComputedStyle(cy.container() ?? document.documentElement).getPropertyValue("--font-sans").trim());
}
