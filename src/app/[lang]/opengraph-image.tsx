import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { DEFAULT_LANG, getDict, isLang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";
import { WORDMARK, WORDMARK_BOX } from "@/lib/site/mark";
import { CONSOLE, FONT } from "@/lib/ui/palette";
import { TraceMotif } from "@/shared/TraceMotif";

export const alt = BRAND.name.en;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Картинка для ссылок по макету «Merey Trace»: широкий заголовок с одной жёлтой фразой, метки, путь денег справа, слово внизу. */
export default async function OpenGraphImage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang: raw } = await params;
  const lang = isLang(raw) ? raw : DEFAULT_LANG;
  const { home, site } = getDict(lang);
  const fontDir = path.join(process.cwd(), "assets", "fonts");
  const [sans, mono, display] = await Promise.all(["Inter-400.ttf", "JetBrainsMono-400.ttf", "Unbounded-500.ttf"]
    .map(file => readFile(path.join(fontDir, file))));
  const { x, y, width, height } = WORDMARK_BOX;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72,
        background: CONSOLE.paper, color: CONSOLE.ink, fontFamily: FONT.sans }}>
        <div style={{ display: "flex", position: "absolute", right: 24, top: 124 }}><TraceMotif width={528} height={348} /></div>
        <div style={{ display: "flex", flexDirection: "column", gap: 28, width: 680 }}>
          <div style={{ display: "flex", flexDirection: "column", fontFamily: FONT.display, fontSize: 50, lineHeight: 1.16, whiteSpace: "nowrap", textTransform: "uppercase" }}>
            <span>{home.h1.text}</span>
            <span style={{ color: CONSOLE.signal }}>{home.h1.accent}</span>
          </div>
          <div style={{ fontSize: 26, lineHeight: 1.4, color: CONSOLE.inkSoft, width: 540 }}>{site.description}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 40 }}>
          <div style={{ display: "flex", gap: 10 }}>
            {home.kicker.map(tag => (
              <span key={tag} style={{ padding: "7px 14px", border: `1px solid ${CONSOLE.rule}`, borderRadius: 6, background: CONSOLE.surface,
                fontFamily: FONT.mono, fontSize: 19, color: CONSOLE.inkSoft }}>{tag}</span>
            ))}
          </div>
          <svg width={188} height={28} viewBox={`${x} ${y} ${width} ${height}`}><path d={WORDMARK} fill={CONSOLE.ink} /></svg>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: FONT.sans, data: sans, weight: 400, style: "normal" },
        { name: FONT.mono, data: mono, weight: 400, style: "normal" },
        { name: FONT.display, data: display, weight: 500, style: "normal" },
      ],
    },
  );
}
