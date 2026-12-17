"use client";

import Link from "next/link";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { GlidePlate, usePicked } from "@/components/ui/Glide";

type TabItem = { id: string; label: string; href?: string; count?: number };
type TabsProps = {
  items: TabItem[];
  current: string;
  /** aria-label */
  label: string;
  /** Без href — вкладки внутри страницы. */
  onSelect?: (id: string) => void;
  /** false — вкладки с чертой снизу, без дорожки (второй слой рабочего места). */
  track?: boolean;
};

/**
 * Сегменты на дорожке (выбранный — плашка plate) или вкладки с чертой 2 px под выбранной. Плашка и черта переезжают
 * на новый сегмент (GlidePlate): ряд — relative isolate, выбранный помечен data-current.
 */
const SEGMENT = "inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-medium transition-colors duration-150 pointer-coarse:min-h-11";
const LOOK = {
  track: { plate: "rounded-sm bg-plate", item: "min-h-7.5 rounded-sm px-3" },
  line: { plate: "shadow-[inset_0_-2px_0_var(--ink)]", item: "min-h-10 px-3" },
} as const;
const segment = (track: boolean, selected: boolean) => {
  const look = track ? LOOK.track : LOOK.line;
  return `${SEGMENT} ${look.item} ${selected ? `text-ink ${look.plate}` : "text-ink-soft hover:text-ink"}`;
};
/** Дорожка уже экрана прокручивается вбок сама, страница не расползается. */
const frame = (track: boolean) => `max-w-full overflow-x-auto [scrollbar-width:none] ${track ? "w-fit rounded-field border border-rule bg-surface-2 p-0.75" : ""}`;

function Label({ item }: { item: TabItem }) {
  return <>{item.label}{item.count !== undefined && <span className="font-normal text-ink-mute tabular-nums">{item.count}</span>}</>;
}

/** С href — навигация по страницам (aria-current); без href — role="tablist" со стрелками клавиатуры. */
export function Tabs({ items, current, label, onSelect, track = true }: TabsProps) {
  const row = useRef<HTMLElement & HTMLDivElement>(null);
  // Ссылка: сегмент выглядит выбранным сразу по нажатию; aria-current остаётся у настоящей страницы, пока адрес не сменился.
  const [shown, pick] = usePicked(current);
  // Ряд шире экрана (телефон) прокручивается так, чтобы выбранный сегмент был виден, а не обрезан у края.
  useEffect(() => {
    const frameNode = row.current;
    const selected = frameNode?.querySelector<HTMLElement>("[data-current]");
    if (!frameNode || !selected || frameNode.scrollWidth <= frameNode.clientWidth) return;
    const offset = selected.getBoundingClientRect().left - frameNode.getBoundingClientRect().left + frameNode.scrollLeft;
    frameNode.scrollLeft = Math.max(0, offset - (frameNode.clientWidth - selected.offsetWidth) / 2);
  }, [shown]);

  if (items.every((item) => item.href)) {
    return (
      <nav ref={row} aria-label={label} className={frame(track)}>
        <ul className="relative isolate flex gap-0.5">
          <GlidePlate as="li" watch={shown} className={track ? LOOK.track.plate : LOOK.line.plate} />
          {items.map((item) => (
            <li key={item.id} className="flex">
              <Link href={item.href!} aria-current={item.id === current ? "page" : undefined} data-current={item.id === shown ? "" : undefined}
                onClick={event => pick(item.id, event)} className={segment(track, item.id === shown)}>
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
    <div ref={row} role="tablist" aria-label={label} onKeyDown={move} className={`relative isolate flex gap-0.5 ${frame(track)}`}>
      <GlidePlate watch={current} className={track ? LOOK.track.plate : LOOK.line.plate} />
      {items.map((item) => (
        <button key={item.id} type="button" role="tab" aria-selected={item.id === current} tabIndex={item.id === current ? 0 : -1}
          data-current={item.id === current ? "" : undefined}
          onClick={() => onSelect?.(item.id)} className={`${segment(track, item.id === current)} cursor-pointer`}>
          <Label item={item} />
        </button>
      ))}
    </div>
  );
}
