import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @react-pdf рендерит на сервере Node.js — не бандлим его
  serverExternalPackages: ["@react-pdf/renderer"],
  // шрифты PDF читаются с диска во время запроса — включаем их в серверную сборку
  outputFileTracingIncludes: {
    "/verify-case.html": ["./assets/verify-case.html", "./src/lib/tron/receipt-proof.cjs", "./node_modules/fflate/umd/index.js", "./node_modules/fflate/LICENSE"],
    "/*": ["./data/ofac-bitcoin.json"],
    "/[lang]/report/**": ["./assets/fonts/**"],
    "/api/cases/**/dossier": ["./assets/fonts/**"],
    "/api/case-review/**/handoff": ["./assets/fonts/**"],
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
