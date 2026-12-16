import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";
/** The browser talks to Supabase only for sign-in and its session; the origin is read at build time. */
// Without it connect-src leaves Supabase out and sign-in fails in the browser with no build error, so a production
// deploy stops here. Only VERCEL_ENV marks one: deploys go through Vercel, while CI and the offline build compile the
// public repository without secrets and are never deployed, and tests and `next typegen` load this file without it.
if (process.env.VERCEL_ENV === "production" && !process.env.SUPABASE_URL) {
  throw new Error("SUPABASE_URL is required for a production build: the content policy must allow sign-in.");
}
const supabase = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL).origin : "";

const contentSecurityPolicy = [
  "default-src 'self'",
  // 'unsafe-inline': the prerendered shells (cacheComponents) stream inline scripts that cannot carry a per-request
  // nonce, so an injected inline script is not stopped; external scripts are limited to this site.
  // 'unsafe-eval' only in development, where React rebuilds server error stacks with eval.
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  // React and Cytoscape set style attributes.
  "style-src 'self' 'unsafe-inline'",
  // data: and blob: for the graph images and file downloads.
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${supabase ? " " + supabase : ""}${dev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Every next/image is an SVG, which skips the optimiser; switched off, /_next/image cannot be used to fetch our own pages.
  images: { unoptimized: true },
  // @react-pdf рендерит на сервере Node.js — не бандлим его
  serverExternalPackages: ["@react-pdf/renderer"],
  // шрифты PDF читаются с диска во время запроса — включаем их в серверную сборку
  outputFileTracingIncludes: {
    "/verify-case.html": ["./assets/verify-case.html", "./src/lib/tron/receipt-proof.cjs", "./node_modules/fflate/umd/index.js", "./node_modules/fflate/LICENSE"],
    "/*": ["./data/ofac-bitcoin.json"],
    "/[lang]/report/**": ["./assets/fonts/**"],
    "/api/cases/**/dossier": ["./assets/fonts/**"],
    "/api/saved-reports/**": ["./assets/fonts/**"],
    "/[lang]/opengraph-image": ["./assets/fonts/**"],
  },
  // «Тарифы» больше нет — старые ссылки ведут на «О проекте»
  async redirects() {
    return [
      { source: "/:lang(ru|en)/pricing", destination: "/:lang/project", permanent: true },
      // Радар заменил мониторинг: старые ссылки (с ?wallet= и ?address=) ведут в новый раздел
      { source: "/:lang(ru|en)/monitoring", destination: "/:lang/radar", permanent: false },
      { source: "/:lang(ru|en)/monitoring/radar", destination: "/:lang/radar", permanent: false },
      // Сигналы радара стали задачами «Входящих» (волна C2): ссылка на сигнал открывает его задачу, остальные — вкладку «Сигналы».
      // Номер сигнала — только UUID (проверка C2, L4).
      { source: "/:lang(ru|en)/monitoring/alerts",
        has: [{ type: "query", key: "alert", value: "(?<alert>[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})" }],
        destination: "/:lang/inbox?signal=:alert", permanent: false },
      { source: "/:lang(ru|en)/monitoring/alerts", destination: "/:lang/radar?view=signals", permanent: false },
      // Интеграции и публичный API убраны: старые ссылки ведут в кабинет
      { source: "/:lang(ru|en)/integrations", destination: "/:lang/account", permanent: false },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
