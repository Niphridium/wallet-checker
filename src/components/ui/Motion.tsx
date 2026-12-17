"use client";

import { useEffect, useSyncExternalStore } from "react";
import { magnetOffset, springAtRest, springStep, tiltTarget, type Point } from "@/lib/ui/motion";

const CALM = "(prefers-reduced-motion: reduce)";
const MOUSE = "(hover: hover) and (pointer: fine)";

function watchCalm(notify: () => void) {
  const query = window.matchMedia(CALM);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

/** Человек просил систему не двигать интерфейс. До загрузки считаем, что не просил: разметка сервера одна для всех. */
export function useReducedMotion() {
  return useSyncExternalStore(watchCalm, () => window.matchMedia(CALM).matches, () => false);
}

/** То же вне отрисовки: в обработчиках и эффектах. */
export function motionAllowed() {
  return !window.matchMedia(CALM).matches;
}

type Tilt = { x: number; vx: number; y: number; vy: number };
const ZERO: Point = { x: 0, y: 0 };

/**
 * Один слушатель указателя на страницу (motion.css, переходы 3 и 9): главная кнопка с data-magnetic тянется к указателю,
 * плитка с data-tilt кренится от его скорости и возвращается пружиной. Только мышь; при prefers-reduced-motion ничего не делает.
 * Элементы получают лишь свойства --mag-x, --mag-y, --tilt-x, --tilt-y и метки data-pull, data-tilting; раскладка не меняется.
 */
export function MotionRoot() {
  useEffect(() => {
    const mouse = window.matchMedia(MOUSE);
    const pulled = new Map<HTMLElement, Point>();
    const tilts = new Map<HTMLElement, Tilt>();
    let pointer: (Point & { at: number }) | undefined;
    let speed: Point = ZERO;
    let hovered: HTMLElement | null = null;
    let frame = 0;
    let before = 0;

    function release(button: HTMLElement) {
      button.style.removeProperty("--mag-x");
      button.style.removeProperty("--mag-y");
      button.removeAttribute("data-pull");
      pulled.delete(button);
    }

    function level(tile: HTMLElement) {
      tile.style.removeProperty("--tilt-x");
      tile.style.removeProperty("--tilt-y");
      tile.removeAttribute("data-tilting");
      tilts.delete(tile);
    }

    function magnet() {
      const near = new Set<HTMLElement>();
      if (pointer) for (const button of document.querySelectorAll<HTMLElement>("[data-magnetic]")) {
        if (button.matches(":disabled, [aria-busy='true']")) continue;
        const rect = button.getBoundingClientRect(), own = pulled.get(button) ?? ZERO;
        // Прямоугольник кнопки без её собственного сдвига: иначе кнопка убегала бы от своей же цели.
        const offset = magnetOffset({ left: rect.left - own.x, top: rect.top - own.y, width: rect.width, height: rect.height }, pointer.x, pointer.y);
        if (!offset.x && !offset.y) continue;
        near.add(button);
        pulled.set(button, offset);
        button.style.setProperty("--mag-x", `${offset.x.toFixed(2)}px`);
        button.style.setProperty("--mag-y", `${offset.y.toFixed(2)}px`);
        button.setAttribute("data-pull", "");
      }
      for (const button of [...pulled.keys()]) if (!near.has(button)) release(button);
    }

    /** Возвращает true, пока хоть одна плитка ещё движется. */
    function tilt(time: number, seconds: number) {
      // Указатель остановился — скорости нет, плитка выравнивается.
      const moving = pointer !== undefined && time - pointer.at < 90;
      if (!moving) speed = ZERO;
      if (hovered && moving && !tilts.has(hovered)) tilts.set(hovered, { x: 0, vx: 0, y: 0, vy: 0 });
      let busy = false;
      for (const [tile, state] of [...tilts]) {
        const goal = tile === hovered && moving ? tiltTarget(speed.x, speed.y) : ZERO;
        const x = springStep(state.x, state.vx, goal.x, seconds), y = springStep(state.y, state.vy, goal.y, seconds);
        if (!tile.isConnected || (!goal.x && !goal.y && springAtRest(x.value, x.velocity, 0) && springAtRest(y.value, y.velocity, 0))) {
          level(tile);
          continue;
        }
        busy = true;
        tilts.set(tile, { x: x.value, vx: x.velocity, y: y.value, vy: y.velocity });
        tile.style.setProperty("--tilt-x", `${x.value.toFixed(2)}deg`);
        tile.style.setProperty("--tilt-y", `${y.value.toFixed(2)}deg`);
        tile.setAttribute("data-tilting", "");
      }
      return busy || moving;
    }

    function tick() {
      frame = 0;
      // Одни часы с обработчиком указателя: отметка времени кадра идёт от часов анимаций и может от них отставать.
      const time = performance.now();
      const seconds = before ? (time - before) / 1000 : 1 / 60;
      before = time;
      magnet();
      if (tilt(time, seconds)) frame = requestAnimationFrame(tick);
      else before = 0;
    }

    function reset() {
      pointer = undefined;
      hovered = null;
      for (const button of [...pulled.keys()]) release(button);
      if (!frame && tilts.size) frame = requestAnimationFrame(tick);
    }

    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse" || !mouse.matches || !motionAllowed()) {
        if (pointer) reset();
        return;
      }
      const at = performance.now();
      if (pointer) {
        const elapsed = Math.max(1, at - pointer.at);
        // Сглаженная скорость, px/мс: один резкий кадр не дёргает плитку.
        speed = { x: speed.x * 0.6 + (event.clientX - pointer.x) / elapsed * 0.4, y: speed.y * 0.6 + (event.clientY - pointer.y) / elapsed * 0.4 };
      }
      pointer = { x: event.clientX, y: event.clientY, at };
      hovered = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tilt]") : null;
      if (!frame) frame = requestAnimationFrame(tick);
    }

    /** Страница прокрутилась под стоящим указателем: кнопка, которая уехала от него, возвращается на место. */
    function scrolled() {
      if (pointer && !frame) frame = requestAnimationFrame(tick);
    }

    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("scroll", scrolled, { passive: true, capture: true });
    document.documentElement.addEventListener("pointerleave", reset);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("scroll", scrolled, { capture: true });
      document.documentElement.removeEventListener("pointerleave", reset);
      window.removeEventListener("blur", reset);
      cancelAnimationFrame(frame);
      for (const button of [...pulled.keys()]) release(button);
      for (const tile of [...tilts.keys()]) level(tile);
    };
  }, []);
  return null;
}
