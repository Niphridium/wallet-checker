"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { initialDemoState, readDemoState } from "@/lib/travel-rule/demo";
import { updateDemo, type DemoAction, type DemoRevision } from "@/lib/travel-rule/sync";

type SyncStatus = "loading" | "ready" | "saving" | "unavailable" | "conflict" | "local_error" | "case_unavailable";
async function workspace(token: string, body?: object, signal?: AbortSignal) {
  const response = await fetch("/api/travel-rule/workspace", {
    method: body ? "POST" : "GET", cache: "no-store", signal,
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (response.status === 422) throw new Error("case_unavailable");
  if (!response.ok && response.status !== 409) throw new Error("unavailable");
  const data = await response.json() as DemoRevision & { conflicts?: string[] };
  return { ...data, stale: response.status === 409 };
}

export function useTravelRuleWorkspace(key: string, token?: string) {
  const [state, setState] = useState(() => {
    try { return readDemoState(localStorage.getItem(key)); } catch { return initialDemoState(); }
  });
  const [status, setStatus] = useState<SyncStatus>(token ? "loading" : "ready");
  const [legacyWarning, setLegacyWarning] = useState(false);
  const [syncDelayed, setSyncDelayed] = useState(false);
  const revision = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const accept = useCallback((data: DemoRevision) => {
    setSyncDelayed(false);
    revision.current = data.revision;
    setState(data.state);
  }, []);

  const refresh = useCallback(async () => {
    if (!token || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    try {
      let remote = await workspace(token, undefined, controller.signal);
      let legacy: string | null = null;
      try { legacy = localStorage.getItem(key); } catch { /* Account reads work without browser storage. */ }
      if (legacy) {
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(legacy));
        const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
        const marker = key + ":imported";
        let prior = "";
        try { prior = localStorage.getItem(marker) ?? ""; } catch { /* Import is idempotent. */ }
        if (prior === digest || prior === digest + ":partial") setLegacyWarning(prior.endsWith(":partial"));
        else {
          try {
            const body = { type: "import", state: JSON.parse(legacy), revision: remote.revision };
            let imported = await workspace(token, body, controller.signal);
            if (imported.stale) imported = await workspace(token, { ...body, revision: imported.revision }, controller.signal);
            remote = imported;
            const partial = Boolean(imported.conflicts?.length || imported.stale);
            setLegacyWarning(partial);
            if (!imported.stale) {
              try { localStorage.setItem(marker, digest + (partial ? ":partial" : "")); } catch { /* Keep original. */ }
            }
          } catch { if (!controller.signal.aborted) setLegacyWarning(true); }
        }
      }
      if (!controller.signal.aborted) { accept(remote); setStatus("ready"); }
    } catch { if (!controller.signal.aborted) setStatus("unavailable"); }
    finally { if (pending.current === controller) pending.current = null; }
  }, [key, token, accept]);

  const reload = useCallback(() => {
    if (!token || pending.current) return;
    setStatus("loading");
    void refresh();
  }, [refresh, token]);

  useEffect(() => {
    const initialRead = window.setTimeout(reload, 0);
    function storage(event: StorageEvent) {
      if (event.key === key && !token) setState(readDemoState(event.newValue));
      if (token && event.key === key) reload();
    }
    window.addEventListener("storage", storage);
    return () => {
      window.clearTimeout(initialRead);
      pending.current?.abort();
      pending.current = null;
      window.removeEventListener("storage", storage);
    };
  }, [key, token, reload]);

  // A background read never holds the edit lock or replaces a newer save.
  useEffect(() => {
    if (!token || status === "loading" || status === "saving") return;
    let active: AbortController | undefined;
    async function check() {
      if (document.hidden || pending.current) return;
      if (status === "unavailable") { reload(); return; }
      active?.abort();
      const controller = active = new AbortController();
      const known = revision.current;
      try {
        const response = await fetch("/api/travel-rule/workspace", {
          cache: "no-store", signal: controller.signal,
          headers: { Authorization: "Bearer " + token, "X-Demo-Revision": String(known) },
        });
        if (!response.ok) throw new Error("refresh_failed");
        const latest: DemoRevision | null = response.status === 204 ? null : await response.json();
        if (controller.signal.aborted || pending.current || revision.current !== known) return;
        if (latest && latest.revision > known) accept(latest);
        setSyncDelayed(false);
      } catch {
        if (!controller.signal.aborted && !pending.current) setSyncDelayed(true);
      }
    }
    function changed(event: StorageEvent) {
      if (event.key === key + ":revision" && Number(event.newValue) > revision.current) void check();
    }
    const timer = window.setInterval(check, 15000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener("storage", changed);
    document.addEventListener("visibilitychange", check);
    return () => {
      active?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener("storage", changed);
      document.removeEventListener("visibilitychange", check);
    };
  }, [key, token, status, accept, reload]);

  async function save(action: DemoAction) {
    if (!token) {
      const now = new Date().toISOString();
      try {
        const raw = localStorage.getItem(key);
        const next = updateDemo(raw ? readDemoState(raw) : state, action, now);
        localStorage.setItem(key, JSON.stringify(next));
        setState(next); setStatus("ready");
      } catch { setState(updateDemo(state, action, now)); setStatus("local_error"); }
      return;
    }
    if (pending.current || status === "unavailable" || status === "loading") return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus("saving");
    try {
      const data = await workspace(token, { type: "edit", revision: revision.current, action }, controller.signal);
      if (controller.signal.aborted) return;
      accept(data);
      setStatus(data.stale ? "conflict" : "ready");
      try { localStorage.setItem(key + ":revision", String(data.revision)); } catch { /* Other devices refresh on focus. */ }
    } catch (error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error && error.message === "case_unavailable" ? "case_unavailable" : "unavailable");
    }
    finally { if (pending.current === controller) pending.current = null; }
  }

  function downloadLegacy() {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "wallet-checker-travel-rule-demo.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { state, status, syncDelayed, legacyWarning, save, refresh: reload, downloadLegacy };
}
