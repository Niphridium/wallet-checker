"use client";

import { motion, useReducedMotion } from "motion/react";
import { getDict, type Lang } from "@/lib/i18n";

/**
 * «Картинка» в hero — не иллюстрация из шаблона, а карточка отчёта в стиле сайта:
 * вердикт, шкала и две находки. Показывает продукт до первой проверки.
 */
export function HeroVisual({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const t = d.home.heroVisual;
  const reduce = useReducedMotion();
  const fade = (delay: number) => ({
    initial: reduce ? false : { opacity: 0, y: 20 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.6, delay, ease: [0.2, 0.7, 0.2, 1] as const },
  });

  return (
    <div className="relative mx-auto w-full max-w-[520px]" aria-hidden>
      <div className="glow -top-20 left-1/2 h-80 w-80 -translate-x-1/2 bg-brand/40" />
      <div className="glow -bottom-16 -right-10 h-60 w-60 bg-danger/30" />

      <motion.div {...fade(0.15)} className="glass relative rounded-2xl p-6 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.8)]">
        <div className="flex items-center justify-between text-xs text-ink-soft">
          <span>{t.title}</span>
          <span>{t.network}</span>
        </div>
        <p className="mt-3 text-[22px] leading-snug font-semibold tracking-tight">
          {t.verdict}
        </p>

        <div className="mt-5">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium text-danger">{d.level.high}</span>
            <span className="text-sm text-ink-soft">
              <span className="text-2xl font-semibold text-ink tabular-nums">100</span> {d.report.outOf}
            </span>
          </div>
          <div className="relative mt-3 h-8">
            <div className="absolute inset-x-0 top-2 flex h-2 overflow-hidden rounded-full">
              <div className="h-full w-[35%] bg-safe/70" />
              <div className="h-full w-[35%] bg-warn/70" />
              <div className="h-full w-[30%] bg-danger/70" />
            </div>
            <motion.span
              className="absolute top-0 -ml-[7px] block h-6 w-[14px]"
              initial={reduce ? { left: "100%" } : { left: "0%" }}
              animate={{ left: "100%" }}
              transition={{ duration: 1.2, delay: 0.6, ease: [0.2, 0.7, 0.2, 1] }}
            >
              <span className="absolute left-1/2 top-0 h-6 w-[3px] -translate-x-1/2 rounded-full bg-ink" />
              <span className="absolute left-1/2 top-[5px] size-3.5 -translate-x-1/2 rounded-full border-[3px] border-ink bg-paper" />
            </motion.span>
          </div>
        </div>

        <ul className="mt-5 space-y-3 border-t border-rule pt-4 text-sm">
          <motion.li {...fade(0.9)} className="flex gap-3">
            <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-danger" />
            <span>
              <span className="font-medium">{t.flag1}</span>
              <span className="block text-ink-soft">BANK MARKAZI JOMHOURI ISLAMI IRAN</span>
            </span>
          </motion.li>
          <motion.li {...fade(1.1)} className="flex gap-3">
            <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-danger" />
            <span>
              <span className="font-medium">{t.flag2}</span>
              <span className="block text-ink-soft">{t.flag2detail}</span>
            </span>
          </motion.li>
        </ul>

        <div className="mt-5 flex items-center justify-between font-mono text-xs text-ink-soft">
          <span>TNiq 9AXB p9Ej UqhD … UQZH 81</span>
          <span className="rounded-md bg-brand px-2.5 py-1 font-sans text-xs font-semibold text-brand-ink">PDF</span>
        </div>
      </motion.div>

      <motion.div
        {...fade(1.4)}
        className="glass absolute -bottom-8 -left-4 flex items-center gap-3 rounded-xl px-4 py-3 text-sm shadow-[0_20px_60px_-24px_rgb(0_0_0/0.8)] sm:-left-10"
      >
        <span className="size-2.5 rounded-full bg-safe" />
        <span>
          <span className="font-medium">TJvy8h…V4vPW3</span>
          <span className="block text-xs text-ink-soft">{t.lowCard}</span>
        </span>
      </motion.div>
    </div>
  );
}
