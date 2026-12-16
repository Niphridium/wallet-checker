"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { normalizeAddress } from "@/lib/chains/tron";
import { validateAddress } from "@/lib/chains/address";
import { getDict, href, type Lang } from "@/lib/i18n";
import { addressErrorText } from "@/lib/i18n/report";

const EXAMPLES = [
  { key: "sanctioned", address: "TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81" },
  { key: "clean", address: "TJvy8hFC2BBRLutKd4mYasLJezUFV4vPW3" },
] as const;

/** Форма проверки на главной: поле адреса, «Проверить адрес», «Вставить» и два примера; ошибка — под полем, с тем, что сделать. */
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
      className="w-full scroll-mt-20"
    >
      <Field label={d.form.label} hint={error ? undefined : d.form.hint} error={error ?? undefined}>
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
          inputMode="text"
          enterKeyHint="go"
          placeholder={d.form.placeholder}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          className="w-full"
        />
      </Field>
      {/* The visible error sits under the field; this line reads it out when it appears. */}
      <p role="alert" className="sr-only">{error}</p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <Button type="submit" variant="primary" loading={pending} loadingLabel={d.form.submitting}>
          {d.form.submit}
        </Button>
        <Button onClick={() => void paste()} icon={<ClipboardPaste aria-hidden className="size-4" />}>
          {d.form.paste}
        </Button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-1">
        <p className="mr-1 text-sm text-ink-soft">{d.form.tryExample}</p>
        {EXAMPLES.map((ex) => (
          <Button
            key={ex.address}
            variant="quiet"
            size="sm"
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
