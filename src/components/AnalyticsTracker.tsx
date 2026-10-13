"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Vercel Web Analytics — обезличенная статистика посещений, без cookies.
 * Проверяемые адреса кошельков в статистику не попадают: /report/<адрес> → /report/[address].
 */
function stripAddresses(event: BeforeSendEvent): BeforeSendEvent {
  const url = new URL(event.url);
  url.pathname = url.pathname.replace(/\/report\/[^/]+/, "/report/[address]");
  url.search = "";
  return { ...event, url: url.toString() };
}

export function AnalyticsTracker() {
  return <Analytics beforeSend={stripAddresses} />;
}
