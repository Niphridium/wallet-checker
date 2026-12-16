"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { getDict, type Lang } from "@/lib/i18n";

/** «Повторить» после паузы лимита: до конца отсчёта кнопка выключена и показывает оставшиеся секунды. */
export function RetryButton({ retryAfter, lang }: { retryAfter: number; lang: Lang }) {
  const r = getDict(lang).report;
  const [left, setLeft] = useState(retryAfter);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return (
    <Button variant="primary" disabled={left > 0} onClick={() => window.location.reload()}>
      {left > 0 ? r.retryIn(left) : r.retry}
    </Button>
  );
}
