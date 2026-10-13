import { notFound } from "next/navigation";
import { isLang, type Lang } from "@/lib/i18n";

/** Достаёт язык из params сегмента [lang]; неизвестный язык → 404. */
export async function langFrom(params: Promise<{ lang: string }>): Promise<Lang> {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return lang;
}
