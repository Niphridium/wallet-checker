import type { ReactNode } from "react";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";

const KIND = {
  info: { background: "border-rule bg-surface", icon: Info, tone: "text-ink-soft" },
  warn: { background: "border-transparent bg-warn-tint", icon: TriangleAlert, tone: "text-warn-text" },
  error: { background: "border-transparent bg-danger-tint", icon: CircleAlert, tone: "text-danger-text" },
} as const;

type NoticeProps = {
  kind: keyof typeof KIND;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  /** role="status" для info и warn, role="alert" для error. */
  live?: boolean;
};

export function Notice({ kind, title, children, action, live }: NoticeProps) {
  const { background, icon: Icon, tone } = KIND[kind];
  return (
    <div role={live ? (kind === "error" ? "alert" : "status") : undefined} className={`flex gap-3 rounded-md border px-4 py-3 text-ink ${background}`}>
      <span className="flex h-5.25 shrink-0 items-center"><Icon aria-hidden className={`size-4.5 ${tone}`} /></span>
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        <div className={title ? "mt-1" : undefined}>{children}</div>
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}
