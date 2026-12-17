import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { href, type Lang } from "@/lib/i18n";

type EmptyStateProps = { title: string; text: string; action?: ReactNode; icon?: ReactNode };

/** Пустое место учит: что здесь появится и как это получить; пунктирная рамка и одна кнопка. */
export function EmptyState({ title, text, action, icon }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-card border border-dashed border-line-strong px-5 py-6 sm:px-6">
      {icon && <span aria-hidden className="text-ink-soft">{icon}</span>}
      <p className="type-h3">{title}</p>
      <p className="max-w-prose text-ink-soft">{text}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Закрытый раздел для гостя: одна фраза и «Войти» с возвратом на страницу `next` (путь без языка). */
export function SignInPrompt({ lang, next, what }: { lang: Lang; next: string; what: string }) {
  const ru = lang === "ru";
  return (
    <EmptyState
      title={what}
      text={ru ? `${what} — рабочее место владельца. Войдите, чтобы открыть.` : `${what} — the owner's workspace. Sign in to open it.`}
      action={<ButtonLink href={`${href("/account", lang)}?next=${encodeURIComponent(href(next, lang))}`} variant="primary">{ru ? "Войти" : "Sign in"}</ButtonLink>}
    />
  );
}
