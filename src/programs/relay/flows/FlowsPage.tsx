"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState, SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { WorkspaceTabs } from "@/components/WorkspacePage";
import { APPROVAL_LABEL } from "@/core/codes";
import { utcMinute } from "@/core/tasks/TaskList";
import { ownerJson } from "@/lib/api/client";
import { href, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { relayNav } from "@/programs/relay/nav";
import { navItem } from "@/shared/nav";
import { DRAFT_BYTES, VERSION_STATE_TONE, type FlowListItem } from "./model";
import { PillCell, TableCard } from "./views";

const SCHEMES = navItem(relayNav, "flows");
const ERRORS: Record<string, Record<Lang, string>> = {
  invalid_flow: { ru: "Файл не похож на схему: нужен JSON с полем name.", en: "The file is not a scheme: a JSON with a name is needed." },
  flow_too_large: { ru: "Схема больше 256 КБ.", en: "The scheme is over 256 KB." },
  name_taken: { ru: "Схема с таким именем уже есть: смените name в файле.", en: "A scheme with this name exists: change the name in the file." },
  flow_limit: { ru: "Уже 50 схем: уберите лишние в архив.", en: "50 schemes already: archive some." },
  flow_storage_limit: { ru: "Место для схем и запусков закончилось.", en: "The space for schemes and runs is full." },
};
const failure = (reason: unknown, lang: Lang) => {
  const code = reason instanceof Error ? reason.message : "unavailable";
  return ERRORS[code]?.[lang] ?? (lang === "ru" ? "Не получилось. Попробуйте ещё раз." : "That did not work. Try again.");
};

/** «Схемы»: the owner's schemes with their live version, and a new scheme from a file (05-app.md, the table of actions). */
export function FlowsPage({ lang, url, publicKey }: { lang: Lang; url: string; publicKey: string }) {
  const ru = lang === "ru";
  const session = useBrowserSession(url, publicKey);
  const title = SCHEMES.label[lang];
  const tabs = <WorkspaceTabs lang={lang} item={SCHEMES} current="flows" />;
  if (session === undefined) return <><PageHeader title={title} tabs={tabs} /><p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) return <><PageHeader title={title} tabs={tabs} /><SignInPrompt lang={lang} what={title} next="/flows" /></>;
  return <Schemes key={session.user.id} token={session.access_token} lang={lang} tabs={tabs} />;
}

function Schemes({ token, lang, tabs }: { token: string; lang: Lang; tabs: ReactNode }) {
  const ru = lang === "ru";
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [flows, setFlows] = useState<FlowListItem[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    ownerJson<{ flows: FlowListItem[] }>("/api/flows", token).then(answer => { if (live) setFlows(answer.flows); },
      reason => { if (live) setError(failure(reason, lang)); });
    return () => { live = false; };
  }, [token, lang]);
  async function create(chosen: File | undefined) {
    if (!chosen) return;
    setError("");
    if (chosen.size > DRAFT_BYTES) { setError(ERRORS.flow_too_large[lang]); return; }
    setBusy(true);
    try {
      const created = await ownerJson<{ id: string }>("/api/flows", token, { method: "POST", json: { action: "create", file: await chosen.text() } });
      router.push(href(`/flows/${created.id}`, lang));
    } catch (reason) {
      setError(failure(reason, lang));
      setBusy(false);
    }
  }
  const action = <>
    <input ref={file} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden
      onChange={event => { void create(event.target.files?.[0]); event.target.value = ""; }} />
    <Button variant="primary" loading={busy} loadingLabel={ru ? "Создаём…" : "Creating…"} onClick={() => file.current?.click()}>
      {ru ? "Создать из файла" : "Create from file"}</Button>
  </>;
  return <>
    <PageHeader title={SCHEMES.label[lang]} tabs={tabs} action={action} />
    <div aria-live="polite">{error && <Notice kind="error">{error}</Notice>}</div>
    {flows === null && !error ? <p role="status" className="text-ink-soft">{ru ? "Загружаем схемы…" : "Loading schemes…"}</p>
      : flows && <TableCard><DataTable caption={ru ? "Схемы" : "Schemes"} rows={flows} rowKey={flow => flow.id}
        empty={<EmptyState title={ru ? "Схем пока нет" : "No schemes yet"}
          text={ru ? "Создайте схему из файла JSON, например из демо-схемы А1." : "Create a scheme from a JSON file, such as demo scheme A1."} />}
        columns={[
          { key: "name", header: ru ? "Схема" : "Scheme", primary: true, render: flow =>
            <Link className="link inline-flex min-h-11 items-center font-semibold wrap-anywhere sm:-my-3" href={href(`/flows/${flow.id}`, lang)}>{flow.name}</Link> },
          { key: "live", header: ru ? "Работает" : "Live", render: flow => flow.live
            ? <PillCell><Badge tone={VERSION_STATE_TONE.live}>{`${ru ? "версия" : "version"} ${flow.live.n} · ${APPROVAL_LABEL[lang]}`}</Badge></PillCell>
            : flow.archived ? <PillCell><Badge tone={VERSION_STATE_TONE.archived}>{ru ? "В архиве" : "Archived"}</Badge></PillCell> : "—" },
          { key: "requested", header: ru ? "Ждёт одобрения" : "Awaiting approval", render: flow => flow.requested
            ? <PillCell><Badge tone={VERSION_STATE_TONE.requested}>{`${ru ? "версия" : "version"} ${flow.requested}`}</Badge></PillCell> : "—" },
          { key: "updated", header: ru ? "Изменена (UTC)" : "Changed (UTC)", hideOnPhone: true, render: flow =>
            <span className="type-meta whitespace-nowrap">{utcMinute(flow.updatedAt, lang)}</span> },
        ]} /></TableCard>}
  </>;
}
