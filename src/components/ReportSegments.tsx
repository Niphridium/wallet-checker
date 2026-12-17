"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Tabs } from "@/components/ui/Tabs";

type Segment = { id: string; label: string; count?: number; note?: string; panel: ReactNode };

/**
 * «Подробности» of a report: «Контрагенты · Связи · Переводы · Источники», one panel at a time, the first open. Every panel
 * is in the page (the closed ones hidden), so search in page and the PDF parity check see all of them. A link to
 * #report-<id> (the incomplete-check notice links #report-sources) opens that panel. On the phone the segments stay under
 * the report header while the panel scrolls.
 */
export function ReportSegments({ title, segments }: { title: string; segments: Segment[] }) {
  const [current, setCurrent] = useState(segments[0].id);
  const root = useRef<HTMLElement>(null);
  const ids = segments.map((segment) => segment.id).join(" ");

  useEffect(() => {
    const open = () => {
      const id = window.location.hash.replace(/^#report-/, "");
      if (!ids.split(" ").includes(id)) return;
      setCurrent(id);
      root.current?.scrollIntoView({ block: "start" });
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [ids]);

  const note = segments.find((segment) => segment.id === current)?.note;
  return (
    <section ref={root} aria-label={title} className="grid min-w-0 scroll-mt-20 grid-cols-1 gap-3.5">
      <div className="z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-paper max-sm:sticky max-sm:top-16 max-sm:-mx-4 max-sm:px-4 max-sm:pt-1 max-sm:pb-1.5">
        <Tabs label={title} current={current} onSelect={setCurrent}
          items={segments.map(({ id, label, count }) => ({ id, label, count }))} />
        {note && <p className="type-meta text-ink-soft max-sm:hidden">{note}</p>}
      </div>
      {segments.map((segment) => (
        <div key={segment.id} id={`report-${segment.id}`} role="tabpanel" aria-label={segment.label} hidden={segment.id !== current}
          className="min-w-0 scroll-mt-20">
          {segment.panel}
        </div>
      ))}
    </section>
  );
}
