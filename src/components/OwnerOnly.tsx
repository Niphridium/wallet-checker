"use client";

import type { ReactNode } from "react";
import { useBrowserSession } from "@/lib/storage/use-session";

/** Действие владельца в заголовке: скрыто у гостя. Пока вход проверяется, видно — у владельца заголовок не прыгает. */
export function OwnerOnly({ url, publicKey, children }: { url: string; publicKey: string; children: ReactNode }) {
  return useBrowserSession(url, publicKey) === null ? null : children;
}
