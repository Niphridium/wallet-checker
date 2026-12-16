import type { ReactNode } from "react";

const TONE = { plain: "bg-surface", safe: "bg-safe-tint", warn: "bg-warn-tint", danger: "bg-danger-tint", unknown: "bg-unknown-tint" } as const;

type PanelProps = {
  as?: "section" | "div" | "article" | "li";
  title?: string;
  titleId?: string;
  /** Действие справа от заголовка. */
  aside?: ReactNode;
  /** Оттенок фона для вердикта. */
  tone?: keyof typeof TONE;
  padding?: "md" | "none";
  children: ReactNode;
};

/** Панель: фон surface, рамка rule. Панель в панель не вкладывается — внутри разделяет линия border-t border-rule. */
export function Panel({ as: Tag = "div", title, titleId, aside, tone = "plain", padding = "md", children }: PanelProps) {
  return (
    <Tag aria-labelledby={title ? titleId : undefined} className={`rounded-md border border-rule ${TONE[tone]}${padding === "md" ? " p-4 sm:p-5" : ""}`}>
      {(title || aside) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          {title && <h2 id={titleId} className="type-h3">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </Tag>
  );
}
