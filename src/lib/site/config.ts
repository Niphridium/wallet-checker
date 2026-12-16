/** Имя сайта на русском и английском. */
export const BRAND = { name: { ru: "Wallet Checker", en: "Wallet Checker" } } as const;

/** Технические сведения о сайте. Тексты — в словарях src/lib/i18n. Домен и контакт — из переменных окружения на Vercel. */
export const SITE = {
  name: BRAND.name.en,
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? "",
  /** Автор и ссылки для страницы «О проекте» — показываются, только если заданы */
  authorName: process.env.NEXT_PUBLIC_AUTHOR_NAME ?? "",
  authorLinkedin: process.env.NEXT_PUBLIC_AUTHOR_LINKEDIN ?? "",
  githubRepo: process.env.NEXT_PUBLIC_GITHUB_REPO ?? "https://github.com/Niphridium/wallet-checker",
};

/** Пункты меню — ключ в словаре nav + путь без языкового префикса. */
export const NAV = [
  { href: "/#checks", key: "checks" },
  { href: "/project", key: "project" },
  { href: "/about", key: "about" },
  { href: "/guide", key: "guide" },
] as const;

export const LEGAL_NAV = [
  { href: "/terms", key: "terms" },
  { href: "/privacy", key: "privacy" },
] as const;
