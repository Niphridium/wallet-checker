import { cloneElement, useId, type ComponentProps, type ReactElement } from "react";
import { CircleAlert } from "lucide-react";

const controlClass = "min-h-11 rounded border border-control bg-surface px-3 py-2 text-base text-ink transition-colors duration-150 placeholder:text-ink-mute "
  + "disabled:cursor-not-allowed disabled:border-rule disabled:bg-surface-2 disabled:text-ink-mute aria-invalid:border-danger";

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
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
        {!required && optionalLabel && <span className="font-normal text-ink-mute"> · {optionalLabel}</span>}
      </label>
      {cloneElement(children, {
        id,
        ...(required ? { required: true } : {}),
        "aria-describedby": [hintId, errorId].filter(Boolean).join(" ") || undefined,
        "aria-invalid": error ? true : undefined,
      })}
      {hint && <p id={hintId} className="text-sm text-ink-mute">{hint}</p>}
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

export function Select({ className, ...rest }: ComponentProps<"select">) {
  return <select {...rest} className={`${controlClass}${className ? ` ${className}` : ""}`} />;
}

export function Textarea({ className, ...rest }: ComponentProps<"textarea">) {
  return <textarea {...rest} className={`${controlClass}${className ? ` ${className}` : ""}`} />;
}
