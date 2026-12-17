import { cloneElement, useId, type ComponentProps, type ReactElement } from "react";
import { CircleAlert } from "lucide-react";

/** Поле «Стеклянного пульта»: высота 48, радиус 12, рамка control (3:1), кольцо фокуса — accent из globals.css. */
const controlClass = "min-h-12 rounded-field border border-control bg-surface px-4 py-2.5 text-md text-ink transition-colors duration-150 placeholder:text-ink-mute "
  + "hover:border-ink-soft disabled:cursor-not-allowed disabled:border-rule disabled:bg-surface-2 disabled:text-ink-mute aria-invalid:border-danger";

type ControlProps = { id?: string; required?: boolean; "aria-describedby"?: string; "aria-invalid"?: boolean };

type FieldProps = {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** Пометка необязательного поля, например «необязательно». */
  optionalLabel?: string;
  children: ReactElement<ControlProps>;
};

/** Подпись над полем, подсказка и ошибка; сам связывает id, aria-describedby и aria-invalid. */
export function Field({ label, hint, error, required, optionalLabel, children }: FieldProps) {
  const generated = useId();
  const id = children.props.id ?? generated;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-bold text-ink">
        {label}
        {!required && optionalLabel && <span className="font-normal text-ink-soft"> · {optionalLabel}</span>}
      </label>
      {cloneElement(children, {
        id,
        ...(required ? { required: true } : {}),
        "aria-describedby": [hintId, errorId].filter(Boolean).join(" ") || undefined,
        "aria-invalid": error ? true : undefined,
      })}
      {hint && <p id={hintId} className="type-small text-ink-soft">{hint}</p>}
      {error && (
        <p id={errorId} role="alert" className="flex items-start gap-2 text-sm text-danger-text">
          <span className="flex h-5 shrink-0 items-center"><CircleAlert aria-hidden className="size-4" /></span>
          {error}
        </p>
      )}
    </div>
  );
}

export function Input({ mono, className, ...rest }: ComponentProps<"input"> & { mono?: boolean }) {
  return <input {...rest} className={`${controlClass}${mono ? " font-mono" : ""}${className ? ` ${className}` : ""}`} />;
}

/** Список со стрелкой справа (select-chevron в globals.css). */
export function Select({ className, ...rest }: ComponentProps<"select">) {
  return <select {...rest} className={`${controlClass} select-chevron cursor-pointer appearance-none pr-10 font-semibold${className ? ` ${className}` : ""}`} />;
}

export function Textarea({ className, ...rest }: ComponentProps<"textarea">) {
  return <textarea {...rest} className={`${controlClass}${className ? ` ${className}` : ""}`} />;
}
