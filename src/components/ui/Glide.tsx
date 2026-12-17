"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motionAllowed } from "@/components/ui/Motion";
import { MOTION, flipTransform, type Box } from "@/lib/ui/motion";

/** Плашка и выбранный элемент — в координатах ряда (от его внутреннего края, с учётом прокрутки). */
function boxIn(frame: HTMLElement, node: HTMLElement): Box {
  const outer = frame.getBoundingClientRect(), inner = node.getBoundingClientRect();
  return {
    left: inner.left - outer.left - frame.clientLeft + frame.scrollLeft,
    top: inner.top - outer.top - frame.clientTop + frame.scrollTop,
    width: inner.width,
    height: inner.height,
  };
}

const same = (a: Box, b: Box) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;

/**
 * Плашка выбранного сегмента, которая переезжает на новый сегмент, а не возникает на нём (motion.css, переход 4).
 * Ставится первым ребёнком ряда; ряд — `relative isolate`, выбранный элемент ряда помечен `data-current`.
 * До загрузки скриптов выбранный сегмент рисует плашку сам. Когда эта встала на место, ряд получает `data-glide="on"`,
 * и сегмент свою прячет. Размер и место ставятся сразу, едет только transform; прерванный переезд продолжается с того места, где плашка видна.
 */
export function GlidePlate({ watch, as: Tag = "span", className }: {
  /** Что выбрано: при смене плашка переезжает. */
  watch: string | undefined;
  /** В списке <ul> плашка — <li>, чтобы разметка осталась верной. */
  as?: "span" | "li";
  /** Вид плашки: фон, тень, скругление. */
  className: string;
}) {
  const plate = useRef<HTMLSpanElement & HTMLLIElement>(null);
  const last = useRef<Box>(undefined);

  useLayoutEffect(() => {
    const node = plate.current, frame = node?.parentElement;
    if (!node || !frame) return;

    function place(animate: boolean) {
      if (!node || !frame) return;
      const target = frame.querySelector<HTMLElement>("[data-current]");
      const to = target && boxIn(frame, target);
      // Ряд скрыт (меню шапки на телефоне) или выбранного нет: плашки нет, сегменты рисуют себя сами.
      if (!to || !to.width || !to.height) {
        frame.removeAttribute("data-glide");
        node.style.opacity = "0";
        last.current = undefined;
        return;
      }
      // Наблюдатель размеров сообщает и о том, что ничего не сдвинулось: идущий переезд не трогаем.
      if (!animate && last.current && same(last.current, to) && frame.hasAttribute("data-glide")) return;
      const running = node.getAnimations();
      const from = running.length ? boxIn(frame, node) : last.current;
      for (const animation of running) animation.cancel();
      node.style.width = `${to.width}px`;
      node.style.height = `${to.height}px`;
      node.style.translate = `${to.left}px ${to.top}px`;
      node.style.opacity = "1";
      frame.setAttribute("data-glide", "on");
      last.current = to;
      if (animate && from && !same(from, to) && motionAllowed()) {
        node.animate([{ transform: flipTransform(from, to) }, { transform: "none" }], { duration: MOTION.glideMs, easing: "cubic-bezier(0.3, 1.25, 0.5, 1)" });
      }
    }

    place(true);
    // Шрифт догрузился, окно изменилось, счётчик стал длиннее: плашка встаёт на место без переезда.
    const observer = new ResizeObserver(() => place(false));
    observer.observe(frame);
    for (const item of frame.querySelectorAll("[data-current]")) observer.observe(item);
    return () => observer.disconnect();
  }, [watch]);

  return <Tag ref={plate} aria-hidden data-glide-plate className={`pointer-events-none absolute top-0 left-0 -z-10 opacity-0 ${className}`} />;
}

/**
 * Что показывать выбранным, пока идёт переход по ссылке: плашка едет сразу по нажатию, не дожидаясь ответа сервера.
 * Если адрес так и не сменился (переход отменён), через 4 с выбор возвращается к настоящему.
 */
export function usePicked(current: string | undefined) {
  const [picked, setPicked] = useState<{ id: string; from: string | undefined }>();
  const pending = picked && picked.from === current ? picked.id : undefined;
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setPicked(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [pending]);
  /** Для onClick ссылки: обычное нажатие левой кнопкой, без клавиш «открыть в новой вкладке». */
  function pick(id: string, event: { defaultPrevented: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    setPicked({ id, from: current });
  }
  return [pending ?? current, pick] as const;
}
