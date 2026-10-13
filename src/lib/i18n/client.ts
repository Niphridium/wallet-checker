"use client";

import { usePathname } from "next/navigation";
import { DEFAULT_LANG, isLang, type Lang } from "@/lib/i18n";

/** Язык из первого сегмента URL — для клиентских компонентов без params (not-found, error). */
export function useLang(): Lang {
  const pathname = usePathname() ?? "";
  const seg = pathname.split("/")[1];
  return isLang(seg) ? seg : DEFAULT_LANG;
}
