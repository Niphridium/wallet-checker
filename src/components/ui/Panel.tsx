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

/** Карточка: белая, радиус 18, рамка rule и мягкая тень. Панель в панель не вкладывается — внутри разделяет линия border-t border-rule. */
export function Panel({ as: Tag = "div", title, titleId, aside, tone = "plain", padding = "md", children }: PanelProps) {
  return (
    <Tag aria-labelledby={title ? titleId : undefined} className={`rounded-card border border-rule shadow-card ${TONE[tone]}${padding === "md" ? " p-5 sm:p-6" : ""}`}>
      {(title || aside) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 id={titleId} className="type-h2">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </Tag>
  );
}
