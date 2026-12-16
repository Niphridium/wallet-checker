"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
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

const DOT: Record<RiskLevel, string> = { low: "bg-safe", medium: "bg-warn", high: "bg-danger" };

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
    <div className="mt-8">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium">{d.recent.title}</h2>
        <button type="button" onClick={clearChecks} className="text-xs text-ink-soft hover:text-ink">
          {d.recent.clear}
        </button>
      </div>
      <ul className="rounded-md border border-rule bg-surface mt-2 divide-y divide-rule">
        {list.map((c) => (
          <li key={c.address}>
            <Link href={href(`/report/${c.address}`, lang)} className="flex items-center gap-3 px-4 py-3 hover:bg-white/5">
              <span className={`size-2.5 shrink-0 rounded-full ${DOT[c.level]}`} aria-hidden />
              <span className="font-mono text-sm">
                {c.address.slice(0, 6)}…{c.address.slice(-6)}
              </span>
              <span className="ml-auto text-xs text-ink-soft">{d.recent.risk} {d.levelShort[c.level]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
