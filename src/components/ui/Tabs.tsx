"use client";

import Link from "next/link";
import type { KeyboardEvent } from "react";

type TabItem = { id: string; label: string; href?: string; count?: number };
type TabsProps = {
  items: TabItem[];
  current: string;
  /** aria-label */
  label: string;
  /** Без href — вкладки внутри страницы. */
  onSelect?: (id: string) => void;
};

const tab = "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors duration-150";
const state = (selected: boolean) => (selected ? "border-accent text-ink" : "border-transparent text-ink-soft hover:text-ink");

function Label({ item }: { item: TabItem }) {
  return <>{item.label}{item.count !== undefined && <span className="type-caption rounded-full bg-surface-2 px-2 text-ink-soft">{item.count}</span>}</>;
}

/** С href — навигация по страницам (aria-current); без href — role="tablist" со стрелками клавиатуры. */
export function Tabs({ items, current, label, onSelect }: TabsProps) {
  if (items.every((item) => item.href)) {
    return (
      <nav aria-label={label} className="overflow-x-auto">
        <ul className="flex border-b border-rule">
          {items.map((item) => (
            <li key={item.id} className="flex">
              <Link href={item.href!} aria-current={item.id === current ? "page" : undefined} className={`${tab} ${state(item.id === current)}`}>
                <Label item={item} />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    );
  }

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = (items.findIndex((item) => item.id === current) + step + items.length) % items.length;
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus();
    onSelect?.(items[index].id);
  }

  return (
    <div role="tablist" aria-label={label} onKeyDown={move} className="flex overflow-x-auto border-b border-rule">
      {items.map((item) => (
        <button key={item.id} type="button" role="tab" aria-selected={item.id === current} tabIndex={item.id === current ? 0 : -1}
          onClick={() => onSelect?.(item.id)} className={`${tab} ${state(item.id === current)}`}>
          <Label item={item} />
        </button>
      ))}
    </div>
  );
}
