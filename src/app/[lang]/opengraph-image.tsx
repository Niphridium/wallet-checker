import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { DEFAULT_LANG, getDict, isLang } from "@/lib/i18n";

export const alt = "Wallet Checker";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang: raw } = await params;
  const d = getDict(isLang(raw) ? raw : DEFAULT_LANG);
  const fontDir = path.join(process.cwd(), "assets", "fonts");
  const [regular, semibold] = await Promise.all([
    readFile(path.join(fontDir, "Onest-400.ttf")),
    readFile(path.join(fontDir, "Onest-600.ttf")),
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
          background: "#0b1424",
          color: "#ffffff",
          fontFamily: "Onest",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 30, fontWeight: 600 }}>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 5 }}>
            <div style={{ width: 12, height: 20, borderRadius: 3, background: "#5fd39a" }} />
            <div style={{ width: 12, height: 32, borderRadius: 3, background: "#f0b354" }} />
            <div style={{ width: 12, height: 46, borderRadius: 3, background: "#ff7a6b" }} />
          </div>
          {d.site.name}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ fontSize: 76, fontWeight: 600, lineHeight: 1.05, letterSpacing: -2, maxWidth: 1000 }}>
            {d.home.h1}
          </div>
          <div style={{ fontSize: 30, color: "#a9b3c4", maxWidth: 900, lineHeight: 1.35 }}>
            {d.site.description}
          </div>
        </div>
        <div style={{ display: "flex", height: 14, borderRadius: 7, overflow: "hidden" }}>
          <div style={{ width: "35%", background: "#5fd39a" }} />
          <div style={{ width: "35%", background: "#f0b354" }} />
          <div style={{ width: "30%", background: "#ff7a6b" }} />
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Onest", data: regular, weight: 400, style: "normal" },
        { name: "Onest", data: semibold, weight: 600, style: "normal" },
      ],
    },
  );
}
