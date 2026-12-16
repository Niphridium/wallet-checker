import { useId, useImperativeHandle, useState, type ReactNode, type Ref } from "react";
import { Button } from "@/components/ui/Button";

type Tab = "overview" | "transfers" | "peers" | "notes";
type PeerScope = { id: string; label: string; asset?: string };

export function GraphNodeTabs({ ru, transfers, peers, notes, children, connectionsRef }: {
  connectionsRef?: Ref<{ open: () => void }>;
  ru: boolean; transfers?: (scope?: PeerScope) => ReactNode;
  peers: (showTransfers: (scope: PeerScope) => void) => ReactNode; notes?: ReactNode; children: ReactNode;
}) {
  const id = useId();
  const [selected, setSelected] = useState<Tab>("overview");
  const [scope, setScope] = useState<PeerScope>();
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(() => new Set(["overview"]));
  useImperativeHandle(connectionsRef, () => ({
    open() {
      setSelected("peers");
      setVisited(current => current.has("peers") ? current : new Set([...current, "peers"]));
      const tab = document.getElementById(id + "-tab-peers");
      tab?.focus({preventScroll:true});
      tab?.scrollIntoView({block:"nearest"});
    },
  }), [id]);
  function select(key: Tab) {
    setSelected(key);
    if (!visited.has(key)) setVisited(new Set([...visited, key]));
  }
  function focusTab(key: Tab) {
    select(key);
    const tab = document.getElementById(id + "-tab-" + key);
    tab?.focus({ preventScroll: true });
    tab?.scrollIntoView({ block: "nearest" });
  }
  if (!transfers) return <>{children}{notes}</>;
  const tabs: { key: Tab; label: string; content: ReactNode }[] = [
    { key: "overview", label: ru ? "Обзор" : "Overview", content: children },
    { key: "peers", label: ru ? "Контрагенты" : "Counterparties", content: peers(peer => {
      setScope(peer);
      focusTab("transfers");
    }) },
    { key: "transfers", label: ru ? "Переводы" : "Transfers", content: visited.has("transfers") && <>
      {scope && <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
        <Button variant="quiet" size="sm" onClick={() => focusTab("peers")}>
          {ru ? "← К контрагентам" : "← Back to counterparties"}</Button>
        <span className="min-w-0 break-all font-medium" title={scope.id.replace(/^a:/, "")}>{scope.label}{scope.asset && " · " + scope.asset}</span>
        <Button variant="quiet" size="sm" onClick={() => { setScope(undefined); focusTab("transfers"); }}>
          {ru ? "Все переводы адреса" : "All address transfers"}</Button>
      </div>}
      {transfers(scope)}
    </> },
  ];
  if (notes) tabs.push({ key: "notes", label: ru ? "Метка и заметка" : "Label and note", content: notes });
  const current = tabs.some(tab => tab.key === selected) ? selected : "overview";
  return <>
    <div role="tablist" aria-label={ru ? "Разделы адреса" : "Address sections"} className="flex flex-wrap gap-1 border-b border-rule pb-2">
      {tabs.map(({ key, label }, index) => <Button key={key} variant="quiet" size="sm" role="tab" id={id + "-tab-" + key}
        aria-controls={id + "-panel-" + key} aria-selected={current === key} tabIndex={current === key ? 0 : -1}
        className="group aria-selected:bg-surface-2"
        onClick={() => select(key)} onKeyDown={event => {
          let next: number;
          switch (event.key) {
            case "ArrowRight": next = (index + 1) % tabs.length; break;
            case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
            case "Home": next = 0; break;
            case "End": next = tabs.length - 1; break;
            default: return;
          }
          event.preventDefault();
          event.stopPropagation();
          select(tabs[next].key);
          document.getElementById(id + "-tab-" + tabs[next].key)?.focus();
        }}><span className="font-normal text-ink group-aria-selected:font-semibold group-aria-selected:text-brand">{label}</span></Button>)}
    </div>
    {tabs.map(({ key, content }) => <div key={key} id={id + "-panel-" + key} role="tabpanel"
      aria-labelledby={id + "-tab-" + key} hidden={current !== key} className="min-w-0 space-y-2" tabIndex={0}>
      {visited.has(key) && content}
    </div>)}
  </>;
}
