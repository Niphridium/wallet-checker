import type { Metadata } from "next";
import { z } from "zod";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { TASK_STATES } from "@/core/tasks/model";
import { langFrom } from "@/lib/i18n/params";
import { Inbox } from "@/programs/relay/inbox/Inbox";
import { relayNav } from "@/programs/relay/nav";
import { navItem, navTitle } from "@/shared/nav";

export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  return { title: navTitle(navItem(relayNav, "inbox"), await langFrom(params)) };
}

/**
 * «Входящие»: `?state=` one of the three states, `?task=` one task (with `from=radar` when the radar linked to it),
 * `?signal=` the task of a signal; anything else is ignored.
 */
export default async function InboxPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const query = await searchParams;
  const state = TASK_STATES.find(value => value === query.state) ?? "open";
  const task = z.uuid().safeParse(query.task).data;
  const signal = task ? undefined : z.uuid().safeParse(query.signal).data;
  const fromRadar = !!task && query.from === "radar";
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return url && publicKey ? <Inbox lang={lang} url={url} publicKey={publicKey} state={state} task={task} signal={signal} fromRadar={fromRadar} />
    : <><PageHeader title={lang === "ru" ? "Входящие" : "Inbox"} /><StorageNotice lang={lang} /></>;
}
