/**
 * Числа и расчёты слоя «Движение» (redesign-spec, 3.8). Чистые функции: tests/ui-motion.cjs проверяет их без браузера.
 * Сами переходы — в src/app/motion.css; указатель слушает один компонент, src/components/ui/Motion.tsx.
 */

export const MOTION = {
  /** Удержание красной кнопки в окне подтверждения, мс. */
  holdMs: 800,
  /** Магнит главной кнопки: с какого расстояния от края действует (px), какую долю смещения указателя берёт, предел сдвига (px). */
  magnet: { reach: 64, pull: 0.28, max: 7 },
  /** Наклон плитки от скорости указателя: градусов на px/мс, предел в градусах, жёсткость и затухание пружины. */
  tilt: { perSpeed: 4.5, max: 6, stiffness: 190, damping: 20 },
  /** Скольжение плашки между сегментами, мс. */
  glideMs: 340,
  /** Раскрытие поиска в капсуле, мс. */
  searchMs: 300,
} as const;

export type Box = { left: number; top: number; width: number; height: number };
export type Point = { x: number; y: number };

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));
/** Мягкий предел: малые значения проходят почти как есть, большие плавно упираются в `limit` — без резкой остановки. */
const soft = (value: number, limit: number) => limit * Math.tanh(value / limit);

/**
 * Куда сдвигается магнитная кнопка при указателе в точке (x, y): к указателю, слабее с расстоянием от края кнопки,
 * ноль дальше `reach`. Над самой кнопкой тянет в полную силу.
 */
export function magnetOffset(box: Box, x: number, y: number, limits: { reach: number; pull: number; max: number } = MOTION.magnet): Point {
  const outside = Math.hypot(Math.max(box.left - x, 0, x - box.left - box.width), Math.max(box.top - y, 0, y - box.top - box.height));
  if (outside >= limits.reach) return { x: 0, y: 0 };
  const strength = limits.pull * (1 - outside / limits.reach);
  return {
    x: soft((x - box.left - box.width / 2) * strength, limits.max),
    y: soft((y - box.top - box.height / 2) * strength, limits.max),
  };
}

/** FLIP: transform, который рисует прямоугольник `to` там, где был `from` (начало координат — левый верхний угол). */
export function flipTransform(from: Box, to: Box): string {
  const scaleX = to.width ? from.width / to.width : 1, scaleY = to.height ? from.height / to.height : 1;
  return `translate(${round(from.left - to.left)}px, ${round(from.top - to.top)}px) scale(${round(scaleX)}, ${round(scaleY)})`;
}

/** Один шаг затухающей пружины к `target` за `dt` секунд (полунеявный Эйлер: не расходится при длинном кадре до 1/20 с). */
export function springStep(value: number, velocity: number, target: number, dt: number,
  stiffness: number = MOTION.tilt.stiffness, damping: number = MOTION.tilt.damping): { value: number; velocity: number } {
  const step = Math.min(dt, 0.05);
  const next = velocity + (-stiffness * (value - target) - damping * velocity) * step;
  return { value: value + next * step, velocity: next };
}

/** Пружина остановилась: ближе сотой доли к цели и почти без скорости. */
export function springAtRest(value: number, velocity: number, target: number): boolean {
  return Math.abs(value - target) < 0.01 && Math.abs(velocity) < 0.05;
}

/**
 * Наклон плитки (градусы) при скорости указателя в px/мс: движение вбок кренит вокруг вертикальной оси (y),
 * движение вверх и вниз — вокруг горизонтальной (x; вверх — верхний край от зрителя).
 */
export function tiltTarget(vx: number, vy: number, limits: { perSpeed: number; max: number } = MOTION.tilt): Point {
  // «+ 0» превращает отрицательный ноль в обычный.
  return { x: clamp(-vy * limits.perSpeed, limits.max) + 0, y: clamp(vx * limits.perSpeed, limits.max) + 0 };
}

/** Доля удержания, 0…1. */
export function holdProgress(startedAt: number, now: number, holdMs: number = MOTION.holdMs): number {
  return Math.max(0, Math.min(1, (now - startedAt) / holdMs));
}

/** Точка, из которой раскрывается меню под своей кнопкой: центр кнопки от левого края меню, не дальше его краёв. */
export function menuOrigin(trigger: Box, menu: Box): string {
  const x = Math.max(0, Math.min(menu.width, trigger.left + trigger.width / 2 - menu.left));
  return `${round(x)}px 0px`;
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}
