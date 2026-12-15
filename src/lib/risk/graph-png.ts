import type { Core } from "cytoscape";
import { getDict, type Lang } from "@/lib/i18n";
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
const titleFont = "600 30px system-ui, sans-serif";
const bodyFont = "16px system-ui, sans-serif";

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

async function composeGraphPng(bitmap: Blob, title: string, details: string[], palette: CSSStyleDeclaration) {
  const image = await createImageBitmap(bitmap);
  try {
    const canvas = document.createElement("canvas");
    const width = Math.max(880, image.width + margin * 4);
    canvas.width = width;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    const textWidth = width - margin * 2;
    context.font = titleFont;
    const titleLines = wrapGraphText(context, title, textWidth);
    context.font = bodyFont;
    const detailLines = details.flatMap(line => wrapGraphText(context, line, textWidth));
    const top = 64 + titleLines.length * 35 + detailLines.length * 23 + 16;
    const panelHeight = Math.max(256, image.height + margin * 2);
    canvas.height = top + panelHeight + margin;

    const color = (name: string) => palette.getPropertyValue(name).trim();
    context.fillStyle = color("--paper");
    context.fillRect(0, 0, width, canvas.height);
    context.textBaseline = "top";
    context.fillStyle = color("--brand");
    context.font = "600 16px system-ui, sans-serif";
    context.fillText("Wallet Checker", margin, margin);
    context.fillStyle = color("--ink");
    context.font = titleFont;
    titleLines.forEach((line, index) => context.fillText(line, margin, 61 + index * 35));
    context.fillStyle = color("--ink-soft");
    context.font = bodyFont;
    detailLines.forEach((line, index) => context.fillText(line, margin, 65 + titleLines.length * 35 + index * 23));

    context.strokeStyle = color("--rule");
    context.strokeRect(margin + 0.5, top + 0.5, textWidth - 1, panelHeight - 1);
    context.save();
    context.fillStyle = color("--ink-soft");
    context.globalAlpha = 0.24;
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

export async function renderGraphPng(cy: Core, title: string, details: string[]) {
  const edges = cy.edges();
  const bounds = cy.elements().boundingBox();
  const scale = Math.min(2, maxGraphWidth / Math.ceil(bounds.w), maxGraphHeight / Math.ceil(bounds.h));
  edges.style("min-zoomed-font-size", 0);
  let image: Promise<Blob>;
  try {
    // Cytoscape draws to its export canvas before returning the encoding promise.
    image = cy.png({ full: true, output: "blob-promise", maxWidth: maxGraphWidth, maxHeight: maxGraphHeight, scale });
  } finally {
    edges.removeStyle("min-zoomed-font-size");
  }
  return composeGraphPng(await image, title, details, getComputedStyle(cy.container() ?? document.documentElement));
}
