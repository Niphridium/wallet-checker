"use client";

import { useSyncExternalStore } from "react";
import { AddressText } from "@/components/ui/AddressText";
import { RiskBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { getDict, href, type Lang } from "@/lib/i18n";
import type { RiskLevel } from "@/lib/risk/types";

/** История проверок — только в этом браузере (localStorage), на сервер не уходит. */
export interface RecentCheck {
  address: string;
  level: RiskLevel;
  verdict: string;
  at: number;
}

const KEY = "wc:recent";
const MAX = 6;
const listeners = new Set<() => void>();

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

export function rememberCheck(item: RecentCheck) {
  try {
    const list: RecentCheck[] = JSON.parse(read());
    const next = [item, ...list.filter((c) => c.address !== item.address)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    listeners.forEach((l) => l());
  } catch {
    /* хранилище недоступно (приватный режим) — история просто не сохранится */
  }
}

function clearChecks() {
  try {
    localStorage.removeItem(KEY);
    listeners.forEach((l) => l());
  } catch {
    /* ignore */
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** «Недавние проверки на этом устройстве»: адрес и уровень. Без записей блока нет совсем. */
export function RecentChecks({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const raw = useSyncExternalStore(subscribe, read, () => "[]");
  let list: RecentCheck[] = [];
  try {
    list = JSON.parse(raw);
  } catch {
    list = [];
  }
  if (!list.length) return null;

  return (
    <section aria-labelledby="recent-title" className="mx-auto w-full max-w-6xl px-5 pb-10 sm:px-7">
      <div className="max-w-3xl">
        <div className="flex items-center justify-between gap-3">
          <h2 id="recent-title" className="type-h3">{d.recent.title}</h2>
          <Button variant="quiet" size="sm" onClick={clearChecks}>{d.recent.clear}</Button>
        </div>
        <ul className="mt-2 divide-y divide-rule border-y border-rule">
          {list.map((c) => (
            <li key={c.address} className="flex flex-wrap items-center justify-between gap-x-4 py-1">
              <span translate="no" className="[&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
                <AddressText value={c.address} display="short" href={href(`/report/${c.address}`, lang)} lang={lang} />
              </span>
              <RiskBadge level={c.level} lang={lang} size="sm" />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
