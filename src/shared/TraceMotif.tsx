import { CONSOLE, TRACE } from "@/lib/ui/palette";

/**
 * Рисунок «Merey Trace»: кошельки — круги, сервисы — скруглённые квадраты, тонкие связи и один жёлтый путь до найденного
 * ответа; позади — две ленты точек. Один и тот же на главной и на картинке для ссылок, поэтому внутри только простые
 * элементы SVG: next/og других не рисует.
 */
const WALLETS = [[38, 74], [64, 206], [222, 34]] as const;
const SERVICES = [[150, 122, TRACE.blue], [296, 92, TRACE.teal], [214, 208, TRACE.violet]] as const;
const ANSWER = [372, 176] as const;
const LINKS = "M64 206L150 122M222 34L150 122M222 34L296 92M64 206L214 208M296 92L372 176";
const PATH = "M38 74L150 122L214 208L372 176";

/**
 * Лента — пунктирные кривые между двумя краями, которые сходятся на концах и раз перекрещиваются: у пунктира нулевая длина
 * штриха и круглые концы, получаются точки через 6 px.
 */
const RIBBONS = [
  [[2, 108, 120, -40, 250, 220, 438, 44], [2, 108, 170, 170, 230, 10, 438, 44]],
  [[2, 252, 110, 100, 300, 330, 438, 222], [2, 252, 150, 310, 260, 130, 438, 222]],
] as const;
const STRANDS = 8;
const strands = RIBBONS.flatMap(([from, to]) => Array.from({ length: STRANDS }, (_, index) => {
  const at = index / (STRANDS - 1);
  const p = from.map((value, i) => Math.round(value + (to[i] - value) * at));
  // Середина ленты крупнее и ярче краёв.
  const weight = 1 - Math.abs(at - 0.5) * 1.5;
  return { d: `M${p[0]} ${p[1]}C${p.slice(2).join(" ")}`, width: 0.8 + 1.5 * weight, opacity: 0.1 + 0.32 * weight };
}));

/** `lead` — путь спускается из последнего узла вниз, к карточке отчёта под рисунком. */
export function TraceMotif({ width = 440, height = 290, lead = false }: { width?: number; height?: number; lead?: boolean }) {
  return (
    <svg aria-hidden width={width} height={height} viewBox="0 0 440 290" fill="none" strokeLinecap="round" className="h-auto max-w-full">
      {strands.map(({ d, width: dot, opacity }) => <path key={d} d={d} stroke={CONSOLE.signal} strokeWidth={dot} strokeOpacity={opacity} strokeDasharray="0 6" />)}
      <path d={LINKS} stroke={CONSOLE.lineStrong} strokeWidth={1.5} />
      <path d={lead ? `${PATH}V290` : PATH} stroke={CONSOLE.signal} strokeWidth={2.5} strokeLinejoin="round" />
      {WALLETS.map(([x, y]) => <circle key={x} cx={x} cy={y} r={12} fill={CONSOLE.inkSoft} />)}
      {SERVICES.map(([x, y, fill]) => <rect key={x} x={x - 14} y={y - 14} width={28} height={28} rx={7} fill={fill} />)}
      <circle cx={ANSWER[0]} cy={ANSWER[1]} r={18} stroke={CONSOLE.signal} strokeWidth={2} fill={CONSOLE.paper} />
      <circle cx={ANSWER[0]} cy={ANSWER[1]} r={12} fill={CONSOLE.signal} />
    </svg>
  );
}
