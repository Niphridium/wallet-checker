import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { ChevronDown, Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/Button";

export type GraphMenuItem = {
  key: string;
  label: string;
  /** Пункт-переключатель: состояние читается вслух как «отмечено». */
  checked?: boolean;
  /** Один из взаимоисключающих пунктов (menuitemradio): отмечен только текущий. */
  radio?: boolean;
  disabled?: boolean;
  /** Начать новую группу пунктов с разделителя. */
  separated?: boolean;
} & ({ onSelect: () => void; href?: never; external?: never }
  /** `external` — страница открывается в новой вкладке (как ссылки «↗» на сайте). */
  | { href: string; onSelect?: never; external?: boolean });

// Пункт-ссылка выглядит так же, как пункт-кнопка (Button variant="quiet").
const linkItem = "flex min-h-11 w-full items-center gap-2 rounded px-4 text-left text-sm text-ink hover:bg-surface-2 focus-visible:bg-surface-2";

/**
 * Меню «Ещё»: редкие действия панели графа. Список открывается в верхнем слое страницы (popover),
 * Enter или пробел открывают его, стрелки переходят по пунктам, Esc и Tab закрывают. `compact` — круглая кнопка «⋯»
 * (шапка стола и инспектор узла), подпись читается вслух.
 */
export function GraphMoreMenu({ label, items, compact }: { label: string; items: GraphMenuItem[]; compact?: boolean }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = menu.current;
    if (!list) return;
    // Список открывается под кнопкой, а если внизу тесно — над ней; длинный список прокручивается внутри.
    const place = () => {
      const anchor = button.current?.getBoundingClientRect();
      if (!anchor) return;
      const width = list.offsetWidth;
      const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
      const below = window.innerHeight - anchor.bottom - 8;
      const above = anchor.top - 8;
      list.style.left = left + "px";
      const under = below >= Math.min(list.scrollHeight, 320) || above < below;
      // Список растёт из центра своей кнопки (wc-pop; motion.css, переход 7): сверху вниз под кнопкой, снизу вверх над ней.
      list.style.transformOrigin = `${Math.round(anchor.left + anchor.width / 2 - left)}px ${under ? "0" : "100%"}`;
      if (under) {
        list.style.top = anchor.bottom + 4 + "px";
        list.style.bottom = "auto";
        list.style.maxHeight = below - 4 + "px";
      } else {
        list.style.bottom = window.innerHeight - anchor.top + 4 + "px";
        list.style.top = "auto";
        list.style.maxHeight = above - 4 + "px";
      }
    };
    const close = (event: Event) => {
      if (event.type === "scroll" && event.target instanceof Node && list.contains(event.target)) return;
      list.hidePopover();
    };
    const toggle = (event: Event) => {
      const open = (event as ToggleEvent).newState === "open";
      button.current?.setAttribute("aria-expanded", String(open));
      if (open) {
        place();
        list.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus();
        window.addEventListener("resize", close);
        window.addEventListener("scroll", close, true);
      } else {
        window.removeEventListener("resize", close);
        window.removeEventListener("scroll", close, true);
        if (list.contains(document.activeElement)) button.current?.focus();
      }
    };
    list.addEventListener("toggle", toggle);
    return () => {
      list.removeEventListener("toggle", toggle);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, []);

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const options = [...menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? []];
    const index = options.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: options.length - 1 }[event.key];
    if (event.key === "Tab") menu.current?.hidePopover();
    if (next === undefined || !options.length) return;
    event.preventDefault();
    options[(next + options.length) % options.length]?.focus();
  }

  return <>
    {compact ? <Button ref={button} size="icon" popoverTarget={id} aria-haspopup="menu" aria-expanded="false" aria-label={label} title={label}>
      <Ellipsis aria-hidden className="size-5" />
    </Button> : <Button ref={button} size="sm" popoverTarget={id} aria-haspopup="menu" aria-expanded="false">
      {label}<ChevronDown aria-hidden className="size-4" />
    </Button>}
    <div ref={menu} id={id} popover="auto" role="menu" aria-label={label} onKeyDown={move}
      className="wc-pop fixed inset-auto m-0 max-h-[calc(100dvh-1rem)] min-w-56 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-md border border-rule bg-surface p-1 text-ink shadow-pop">
      {items.map(item => {
        const role = item.checked === undefined ? "menuitem" : item.radio ? "menuitemradio" : "menuitemcheckbox";
        const content = <>
          {item.checked !== undefined && (item.radio
            ? <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-full border ${item.checked ? "border-brand" : "border-control"}`}>
              {item.checked && <span className="size-2 rounded-full bg-brand" />}</span>
            : <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded border ${item.checked ? "border-brand bg-brand text-brand-ink" : "border-control"}`}>
              {item.checked && "✓"}</span>)}
          {item.label}
        </>;
        return <div key={item.key} role="none" className={item.separated ? "mt-1 border-t border-rule pt-1" : undefined}>
          {item.href !== undefined
            ? <a role={role} href={item.href} className={linkItem} onClick={() => menu.current?.hidePopover()}
              {...item.external && { target: "_blank", rel: "noreferrer" }}>{content}{item.external && <span aria-hidden>↗</span>}</a>
            : <Button variant="quiet" size="sm" fullWidth role={role} aria-checked={item.checked} disabled={item.disabled} className="focus-visible:bg-surface-2"
              onClick={() => { menu.current?.hidePopover(); item.onSelect(); }}>
              <span className={`flex w-full items-center gap-2 text-left font-normal ${item.disabled ? "text-ink-mute" : "text-ink"}`}>{content}</span>
            </Button>}
        </div>;
      })}
    </div>
  </>;
}
