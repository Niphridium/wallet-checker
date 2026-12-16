import { Disclosure } from "@/components/ui/Disclosure";
import { Notice } from "@/components/ui/Notice";
import { fmtDate, getDict, type Lang } from "@/lib/i18n";
import { spaceWarnings, type Space, type SpacePart } from "./model";

const MB = 1024 * 1024;
const NAMES: Record<Lang, Record<SpacePart["part"], string>> = {
  ru: { database: "Вся база", cases: "Кейсы: версии, пакеты, индекс адресов", audit: "Журнал", signals: "Сигналы и задачи",
    flows: "Схемы: версии и запуски", market: "Рынок: партии", guest_copies: "Гостевые копии отчётов", other: "Остальные таблицы" },
  en: { database: "Whole database", cases: "Cases: versions, packages, address index", audit: "Journal", signals: "Signals and tasks",
    flows: "Schemes: versions and runs", market: "Market: batches", guest_copies: "Guest report copies", other: "Other tables" },
};
/** The journal keeps writing past its part: its rows come from the reserve of the database up to 450 MB (00-security.md, section 8). */
const FULL: Record<Lang, Partial<Record<SpacePart["part"], string>>> = {
  ru: { audit: "Часть журнала заполнена: новые строки пишутся из запаса базы до 450\u00a0МБ.",
    flows: "Предел достигнут: новые запуски схем не стартуют, а сохранённые запуски и версии остаются.",
    market: "Предел достигнут: новые файлы рынка не загружаются, а загруженные остаются." },
  en: { audit: "The journal part is full: new rows are written from the reserve of the database up to 450\u00a0MB.",
    flows: "The limit is reached: no new scheme run starts; saved runs and versions stay.",
    market: "The limit is reached: no new market file is uploaded; uploaded files stay." },
};

// A Russian long date already ends with «г.»; one full stop closes the sentence.
const sentence = (text: string) => text.endsWith(".") ? text : `${text}.`;

/**
 * «Занято X из 400 МБ, по частям» with the 80 % warning (00-security.md C-39, section 8). It only shows what
 * /api/account measured for the signed-in owner, and keeps no state.
 */
export function SpaceLine({ space, lang }: { space: Space; lang: Lang }) {
  const ru = lang === "ru";
  const { locale } = getDict(lang);
  const mb = (bytes: number) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: bytes < 10 * MB ? 1 : 0 }).format(bytes / MB)}\u00a0${ru ? "МБ" : "MB"}`;
  const share = (part: { bytes: number; cap: number }) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(part.bytes / part.cap);
  const total = space.parts.find(part => part.part === "database");
  const warnings = spaceWarnings(space.parts, Date.parse(space.measuredAt));
  if (!total) return null;
  return <div className="space-y-3">
    {warnings.length > 0 && <Notice kind="warn" live title={ru ? "Место в базе заканчивается" : "Database space is running out"}>
      <ul className="space-y-1">
        {warnings.map(warning => <li key={warning.part}>
          {NAMES[lang][warning.part]}: {ru ? "занято" : "used"} {mb(warning.bytes)} {ru ? "из" : "of"} {mb(warning.cap)} ({share(warning)}).{" "}
          {warning.full ? FULL[lang][warning.part] ?? (ru ? "Предел достигнут: новые записи этой части не сохраняются." : "The limit is reached: new records of this part are not saved.")
            : warning.reachedAt !== null ? sentence(ru ? `При темпе последних 30 дней предел наступит ${fmtDate(warning.reachedAt, lang, "long")}`
              : `At the pace of the last 30 days the limit is reached on ${fmtDate(warning.reachedAt, lang, "long")}`) : null}
        </li>)}
      </ul>
    </Notice>}
    <Disclosure tone="panel" summary={<span>{ru ? "Место в базе" : "Database space"} · {ru ? "занято" : "used"} {mb(total.bytes)} {ru ? "из" : "of"} {mb(total.cap)}</span>}>
      <ul className="divide-y divide-rule text-sm">
        {space.parts.filter(part => part !== total).map(part => <li key={part.part} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
          <span>{NAMES[lang][part.part]}</span>
          <span className="tabular-nums text-ink-soft">{mb(part.bytes)} {ru ? "из" : "of"} {mb(part.cap)}</span>
        </li>)}
      </ul>
      <p className="mt-2 text-sm text-ink-soft">{ru
        ? "Вся база включает и служебные таблицы с индексами. Выше отметки новые доказательства не сохраняются, а лимиты продолжают работать."
        : "The whole database also holds system tables and indexes. Above the mark new evidence is not saved, while the limits keep working."}</p>
    </Disclosure>
  </div>;
}
