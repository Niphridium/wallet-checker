import { NextResponse, type NextRequest } from "next/server";

type Lang = "ru" | "en";
const DEFAULT: Lang = "en";
const COOKIE = "wc_lang";

function pickLang(req: NextRequest): Lang {
  // основной язык сайта — английский; русский — если посетитель сам выбрал его переключателем
  const saved = req.cookies.get(COOKIE)?.value;
  if (saved === "ru" || saved === "en") return saved;
  return DEFAULT;
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const seg = pathname.split("/")[1];

  if (seg === "ru" || seg === "en") {
    // запоминаем выбранный язык
    const res = NextResponse.next();
    if (req.cookies.get(COOKIE)?.value !== seg) {
      res.cookies.set(COOKIE, seg, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    }
    return res;
  }

  // путь без языка → добавляем префикс (старые ссылки /report/<адрес> продолжают работать)
  const url = req.nextUrl.clone();
  url.pathname = `/${pickLang(req)}${pathname === "/" ? "" : pathname}`;
  return NextResponse.redirect(url, 307);
}

export const config = {
  matcher: ["/((?!api|_next|images|icon.svg|robots.txt|sitemap.xml|favicon.ico|.*\\..*).*)"],
};
