"use client";

import { NamedLists } from "./NamedLists";
import { PersonalLists } from "@/components/PersonalLists";
import type { Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { SignInPrompt } from "@/components/ui/EmptyState";

export function PersonalListsPanel({ url, publicKey, lang, entryId, initialAddress }: {
  url: string; publicKey: string; lang: Lang; entryId?: string; initialAddress?: string;
}) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";

  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams(entryId ? { entry: entryId } : initialAddress ? { address: initialAddress } : {});
    return <SignInPrompt lang={lang} next={query.size ? `/lists?${query}` : "/lists"} what={ru ? "Мои списки" : "My lists"} />;
  }
  const defaults = <PersonalLists key={`${session.user.id}:${entryId ?? initialAddress ?? ""}`} token={session.access_token} lang={lang} entryId={entryId} initialAddress={initialAddress} />;
  if (entryId) return defaults;
  return <NamedLists key={session.user.id} token={session.access_token} lang={lang}>{defaults}</NamedLists>;
}
