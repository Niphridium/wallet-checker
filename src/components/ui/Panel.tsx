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

/** Карточка: белая, радиус 18, рамка rule и мягкая тень. Панель в панель не вкладывается — внутри разделяет линия border-t border-rule. */
export function Panel({ as: Tag = "div", title, titleId, aside, padding = "md", children }: PanelProps) {
  return (
    <Tag aria-labelledby={title ? titleId : undefined} className={`rounded-card border border-rule bg-surface shadow-card${padding === "md" ? " p-5 sm:p-6" : ""}`}>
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
