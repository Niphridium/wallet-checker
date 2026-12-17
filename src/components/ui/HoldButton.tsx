"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/Button";
import { motionAllowed } from "@/components/ui/Motion";
import { MOTION } from "@/lib/ui/motion";

type HoldButtonProps = {
  /** Кнопку додержали до конца. */
  onConfirm: () => void;
  children: ReactNode;
  /** Идёт запрос: кружок и блокировка, как у Button. */
  busy?: boolean;
  /** id строки «удерживайте кнопку…», которую показывает окно. */
  describedBy?: string;
  /** Отпустили раньше срока: окно обращает внимание на подсказку. */
  onShort?: () => void;
};

/**
 * Красная кнопка окна подтверждения, которую нужно удержать (motion.css, переход 2): заливка идёт слева направо MOTION.holdMs,
 * отпустили раньше — уходит назад, и ничего не происходит. Мышь и палец — нажать и держать; клавиатура — держать пробел или Enter.
 * Нажатие без удержания срабатывает сразу в двух случаях: его прислала программа экранного доступа или переключатель
 * (у такого нажатия нет ни указателя, ни клавиши), либо человек просил систему не двигать интерфейс.
 */
export function HoldButton({ onConfirm, children, busy, describedBy, onShort }: HoldButtonProps) {
  const [phase, setPhase] = useState<"idle" | "holding" | "done">("idle");
  const timer = useRef(0);
  /** Нажатие начато указателем или клавишей: следующий click — его хвост, а не отдельная команда. */
  const own = useRef(false);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function start() {
    if (busy || phase !== "idle") return;
    own.current = true;
    setPhase("holding");
    timer.current = window.setTimeout(() => {
      setPhase("done");
      onConfirm();
      // Окно осталось открытым (поле не заполнено, запрос не прошёл): заливка уходит, кнопку можно удержать снова.
      timer.current = window.setTimeout(() => setPhase("idle"), 700);
    }, MOTION.holdMs);
  }

  function stop() {
    if (phase !== "holding") return;
    window.clearTimeout(timer.current);
    setPhase("idle");
    onShort?.();
  }

  function pointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !motionAllowed()) return;
    start();
  }

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if ((event.key !== " " && event.key !== "Enter") || !motionAllowed()) return;
    // Родное нажатие с клавиатуры сработало бы сразу (Enter) или при отпускании (пробел): держим сами.
    event.preventDefault();
    if (!event.repeat) start();
  }

  function keyUp(event: KeyboardEvent<HTMLButtonElement>) {
    if ((event.key !== " " && event.key !== "Enter") || !motionAllowed()) return;
    event.preventDefault();
    stop();
  }

  function click(event: MouseEvent<HTMLButtonElement>) {
    const held = own.current;
    own.current = false;
    if (busy || phase === "done") return;
    // detail 0 без своего начала — нажатие программы экранного доступа; при выключенном движении срабатывает любое нажатие.
    if (!motionAllowed() || (event.detail === 0 && !held)) onConfirm();
  }

  return (
    <button type="button" disabled={busy} aria-busy={busy || undefined} aria-describedby={describedBy} data-hold={phase === "idle" ? undefined : phase}
      style={{ "--hold-ms": `${MOTION.holdMs}ms` } as CSSProperties}
      onPointerDown={pointerDown} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onBlur={stop}
      onKeyDown={keyDown} onKeyUp={keyUp} onClick={click} onContextMenu={event => { if (phase === "holding") event.preventDefault(); }}
      className={`${buttonClass("danger")} relative isolate touch-none overflow-hidden select-none`}>
      {/* Пробел перед ${…} обязателен: слитный с выражением класс Tailwind не находит. */}
      <span aria-hidden className={`wc-hold-fill pointer-events-none absolute inset-0 -z-10 bg-scrim/45 ${busy ? "opacity-0" : ""}`} />
      {/* Обе подписи в одной ячейке, как у Button: ширина не меняется, когда появляется кружок. */}
      <span className="grid">
        <span className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2${busy ? " invisible" : ""}`}>{children}</span>
        <span className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2${busy ? "" : " invisible"}`}>
          <span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
          {children}
        </span>
      </span>
    </button>
  );
}
