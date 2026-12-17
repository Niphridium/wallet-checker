import { Spectral } from "next/font/google";

/** Шрифт вывода и листа отчёта (type-finding в globals.css). Его подключают только страница отчёта и главная с образцом листа. */
export const serif = Spectral({ variable: "--font-serif", subsets: ["latin", "cyrillic"], weight: ["400", "500"] });
