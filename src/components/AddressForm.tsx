"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { normalizeAddress } from "@/lib/chains/tron";
import { validateAddress } from "@/lib/chains/address";
import { getDict, href, type Lang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";

const EXAMPLES = [
  { key: "sanctioned", address: "TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81" },
  { key: "clean", address: "TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3" },
] as const;

export function AddressForm({ lang, autoFocus = false, showExamples = false }: { lang: Lang; autoFocus?: boolean; showExamples?: boolean }) {
  const d = getDict(lang);
  const router = useRouter();
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(value: string) {
    setError(null);
    const check = await validateAddress(value);
    if (!check.ok) {
      setError(addressErrorText(check, lang));
      return;
    }
    setPending(true);
    router.push(href(`/report/${check.address}`, lang));
  }

  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      setAddress(text);
      if (text) await submit(text);
    } catch {
      setError(d.form.clipboardDenied);
    }
  }

  return (
    <form
      id="check"
      onSubmit={(e) => {
        e.preventDefault();
        submit(address);
      }}
      noValidate
      className="w-full scroll-mt-28"
    >
      <label htmlFor="address" className="mb-2 block text-sm font-medium text-ink-soft">
        {d.form.label}
      </label>
      <div
        className={`flex flex-col gap-2 rounded-md border bg-surface p-2 transition-colors sm:flex-row sm:items-center ${
          error ? "border-danger/60" : "focus-within:border-brand/60"
        }`}
      >
        <input
          id="address"
          name="address"
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            if (error) setError(null);
          }}
          onPaste={async (e) => {
            const text = normalizeAddress(e.clipboardData.getData("text"));
            const check = await validateAddress(text);
            if (check.ok) {
              e.preventDefault();
              setAddress(check.address);
              submit(check.address);
            }
          }}
          inputMode="text"
          enterKeyHint="go"
          placeholder="T…"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "address-error" : "address-hint"}
          className="h-12 min-w-0 flex-1 bg-transparent px-3 font-mono text-base text-ink outline-none placeholder:text-ink-mute"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={paste}
            className="h-12 flex-1 rounded-xl border border-rule px-4 text-sm text-ink-soft transition-colors hover:border-ink-soft hover:text-ink sm:flex-none"
          >
            {d.form.paste}
          </button>
          <button
            type="submit"
            disabled={pending}
            className="h-12 flex-[2] rounded-xl bg-brand px-6 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand/85 disabled:opacity-60 sm:flex-none"
          >
            {pending ? d.form.submitting : d.form.submit}
          </button>
        </div>
      </div>
      {error ? (
        <p id="address-error" role="alert" className="mt-2 text-sm text-danger-text">
          {error}
        </p>
      ) : (
        <p id="address-hint" className="mt-2 text-sm text-ink-soft">
          {d.form.hint}
        </p>
      )}
      {showExamples && (
        <p className="mt-4 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          {d.form.tryExample}
          {EXAMPLES.map((ex) => (
            <button
              key={ex.address}
              type="button"
              onClick={() => {
                setAddress(ex.address);
                submit(ex.address);
              }}
              className="rounded-full border border-rule bg-brand-tint px-3 py-1 text-brand transition-colors hover:border-brand/50"
            >
              {d.form.examples[ex.key]}
            </button>
          ))}
        </p>
      )}
    </form>
  );
}
