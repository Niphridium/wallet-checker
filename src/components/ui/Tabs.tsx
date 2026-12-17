"use client";

import Link from "next/link";
import { useEffect, useRef, type KeyboardEvent } from "react";

type TabItem = { id: string; label: string; href?: string; count?: number };
type TabsProps = {
  items: TabItem[];
  current: string;
  /** aria-label */
  label: string;
  /** Без href — вкладки внутри страницы. */
  onSelect?: (id: string) => void;
  /** false — сегменты прямо на фоне страницы, без серой дорожки (второй слой рабочего места). */
  track?: boolean;
};

/** Сегменты «Стеклянного пульта»: пилюли 44 px, выбранная — белая плашка с тенью; на дорожке 14 px, во втором слое 15 px. */
const SEGMENT = "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 transition-colors duration-150";
const segment = (track: boolean, selected: boolean) => `${SEGMENT} ${track ? "text-sm" : "text-md"} ${selected
  ? "bg-surface font-bold text-ink shadow-plate" : "font-semibold text-ink-soft hover:text-ink"}`;
/** Дорожка уже экрана прокручивается вбок сама, страница не расползается. */
const frame = (track: boolean) => `max-w-full overflow-x-auto [scrollbar-width:none] ${track ? "w-fit rounded-full bg-surface-2 p-1" : "p-1"}`;

function Label({ item }: { item: TabItem }) {
  return <>{item.label}{item.count !== undefined && <span className="font-semibold text-ink-soft tabular-nums">{item.count}</span>}</>;
}

/** С href — навигация по страницам (aria-current); без href — role="tablist" со стрелками клавиатуры. */
export function Tabs({ items, current, label, onSelect, track = true }: TabsProps) {
  const row = useRef<HTMLElement & HTMLDivElement>(null);
  // Ряд шире экрана (телефон) прокручивается так, чтобы выбранный сегмент был виден, а не обрезан у края.
  useEffect(() => {
    const frameNode = row.current;
    const selected = frameNode?.querySelector<HTMLElement>('[aria-current="page"], [aria-selected="true"]');
    if (!frameNode || !selected || frameNode.scrollWidth <= frameNode.clientWidth) return;
    const offset = selected.getBoundingClientRect().left - frameNode.getBoundingClientRect().left + frameNode.scrollLeft;
    frameNode.scrollLeft = Math.max(0, offset - (frameNode.clientWidth - selected.offsetWidth) / 2);
  }, [current]);

  if (items.every((item) => item.href)) {
    return (
      <nav ref={row} aria-label={label} className={frame(track)}>
        <ul className="flex gap-1">
          {items.map((item) => (
            <li key={item.id} className="flex">
              <Link href={item.href!} aria-current={item.id === current ? "page" : undefined} className={segment(track, item.id === current)}>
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
    <div ref={row} role="tablist" aria-label={label} onKeyDown={move} className={`flex gap-1 ${frame(track)}`}>
      {items.map((item) => (
        <button key={item.id} type="button" role="tab" aria-selected={item.id === current} tabIndex={item.id === current ? 0 : -1}
          onClick={() => onSelect?.(item.id)} className={`${segment(track, item.id === current)} cursor-pointer`}>
          <Label item={item} />
        </button>
      ))}
    </div>
  );
}
