import type { ReactNode } from "react";

type PanelProps = {
  as?: "section" | "div" | "article" | "li";
  title?: string;
  titleId?: string;
  /** Действие справа от заголовка. */
  aside?: ReactNode;
  padding?: "md" | "none";
  children: ReactNode;
};

/** Панель: поверхность, радиус 12, линия rule, без тени. Панель в панель не вкладывается — внутри разделяет линия border-t border-rule. */
export function Panel({ as: Tag = "div", title, titleId, aside, padding = "md", children }: PanelProps) {
  return (
    <Tag aria-labelledby={title ? titleId : undefined} className={`rounded-card border border-rule bg-surface${padding === "md" ? " p-4 sm:p-5" : ""}`}>
      {(title || aside) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 id={titleId} className="type-h2">{title}</h2>}
          {/* Цель нажатия выше строки заголовка: отступы убирают лишнюю высоту, заголовки соседних панелей стоят на одной линии. */}
          {aside && <div className="-my-2">{aside}</div>}
        </div>
      )}
      {children}
    </Tag>
  );
}
