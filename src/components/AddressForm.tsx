"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, ClipboardPaste } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { normalizeAddress } from "@/lib/chains/tron";
import { validateAddress } from "@/lib/chains/address";
import { getDict, href, type Lang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";

const EXAMPLES = [
  { key: "sanctioned", address: "TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81" },
  { key: "clean", address: "TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3" },
] as const;

/**
 * Форма проверки на главной: поле 56 px со значком «Вставить» внутри справа, «Проверить» той же высоты рядом
 * (на телефоне — строкой ниже во всю ширину) и две пилюли-примера. Ошибка — под полем, с тем, что сделать.
 */
export function AddressForm({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Focus on load only with a mouse or trackpad: on a phone it would open the keyboard over the page.
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus();
  }, []);

  async function submit(value: string) {
    setError(null);
    const check = await validateAddress(value);
    if (!check.ok) {
      setError(addressErrorText(check, lang));
      input.current?.focus();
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
      input.current?.focus();
    }
  }

  return (
    <form
      id="check"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(address);
      }}
      noValidate
      className="grid w-full scroll-mt-20 gap-3.5"
    >
      <div className="flex flex-wrap gap-2">
        <label htmlFor="address" className="sr-only">{d.form.label}</label>
        <span className="relative flex min-w-0 grow-999 basis-75">
          <Input
            ref={input}
            id="address"
            name="address"
            mono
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
                void submit(check.address);
              }
            }}
            aria-describedby={error ? "address-error" : "address-hint"}
            aria-invalid={error ? true : undefined}
            inputMode="text"
            enterKeyHint="go"
            placeholder={d.form.placeholder}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="h-14 w-full min-w-0 pr-14 shadow-plate max-sm:pl-3.5 max-sm:text-sm"
          />
          <Button variant="quiet" size="icon" onClick={() => void paste()} aria-label={d.form.paste}
            className="absolute top-1.5 right-1.5 rounded-field text-ink-soft hover:text-ink">
            <ClipboardPaste aria-hidden className="size-5" />
          </Button>
        </span>
        <Button type="submit" variant="primary" loading={pending} loadingLabel={d.form.submitting} className="h-13 grow px-7.5 sm:h-14">
          {d.form.submit}
        </Button>
      </div>
      <p id="address-hint" className="sr-only">{d.form.hint}</p>
      {error && (
        <p id="address-error" role="alert" className="flex items-start gap-2 text-sm text-danger-text">
          <span className="flex h-5 shrink-0 items-center"><CircleAlert aria-hidden className="size-4" /></span>
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-ink-soft">{d.form.tryExample}</span>
        {EXAMPLES.map((ex) => (
          <Button
            key={ex.address}
            size="sm"
            className="border-rule bg-surface/60 font-semibold"
            onClick={() => {
              setAddress(ex.address);
              void submit(ex.address);
            }}
          >
            {d.form.examples[ex.key]}
          </Button>
        ))}
      </div>
    </form>
  );
}
