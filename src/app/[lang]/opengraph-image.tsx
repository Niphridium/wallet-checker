import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { DEFAULT_LANG, getDict, isLang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";
import { FONT, PALETTE, RISK } from "@/lib/ui/palette";

export const alt = BRAND.name.en;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang: raw } = await params;
  const lang = isLang(raw) ? raw : DEFAULT_LANG;
  const d = getDict(lang);
  const fontDir = path.join(process.cwd(), "assets", "fonts");
  const [regular, semibold, display] = await Promise.all([
    readFile(path.join(fontDir, "Inter-400.ttf")),
    readFile(path.join(fontDir, "Inter-600.ttf")),
    readFile(path.join(fontDir, "CormorantGaramond-600.ttf")),
  ]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          background: PALETTE.paper,
          color: PALETTE.ink,
          fontFamily: FONT.sans,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          {/* Знак Nexus: четыре узла графа, связанные в букву N. */}
          <svg width="132" height="132" viewBox="0 0 24 24" fill="none" stroke={PALETTE.ink} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="6" cy="18" r="2.5" />
            <circle cx="6" cy="6" r="2.5" />
            <circle cx="18" cy="18" r="2.5" />
            <circle cx="18" cy="6" r="2.5" />
            <path d="M6 15.5v-7M7.77 7.77l8.46 8.46M18 15.5v-7" />
          </svg>
          <div style={{ fontFamily: FONT.display, fontSize: 132, fontWeight: 600, lineHeight: 1, color: PALETTE.ink }}>
            {BRAND.name[lang]}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ fontSize: 54, fontWeight: 600, lineHeight: 1.1, letterSpacing: -1, maxWidth: 1000 }}>
            {d.site.tagline}
          </div>
          <div style={{ fontSize: 30, color: PALETTE.inkSoft, maxWidth: 960, lineHeight: 1.35 }}>
            {d.site.description}
          </div>
        </div>
        <div style={{ display: "flex", height: 10, borderRadius: 5, overflow: "hidden" }}>
          {/* The site's scale (design A): light blue, light amber, red. */}
          <div style={{ width: "35%", background: RISK.low.tint }} />
          <div style={{ width: "35%", background: RISK.medium.tint }} />
          <div style={{ width: "30%", background: RISK.high.fill }} />
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: FONT.sans, data: regular, weight: 400, style: "normal" },
        { name: FONT.sans, data: semibold, weight: 600, style: "normal" },
        { name: FONT.display, data: display, weight: 600, style: "normal" },
      ],
    },
  );
}
