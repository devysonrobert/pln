"use client";

import { useEffect, useState } from "react";
import type { DashboardFilters } from "@/lib/dashboard-types";

export type Remote<T> = { status: "loading" | "ready" | "error"; data: T | null; error: string; stale: boolean };
type Settled<T> = { key: string; status: "ready" | "error"; data: T | null; error: string };

export function dashboardQuery(filters: DashboardFilters, extra: Record<string, string | number> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...extra })) {
    if (value === undefined || value === null || value === "") continue;
    if ((key === "scope" && value === "regular") || (key === "finScope" && value === "selected")) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

/** Busca uma seção do painel. Enquanto a nova consulta não volta, mantém o último resultado na tela (stale) em vez de piscar. */
export function useDashboardSection<T>(query: string | null, revision: number): Remote<T> {
  const key = query === null ? null : `${query}#${revision}`;
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  useEffect(() => {
    if (key === null || query === null) return;
    const controller = new AbortController();
    let alive = true;
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    fetch(`/api/dashboard?${query}`, { cache: "no-store", credentials: "same-origin", signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => ({})) as T & { error?: string };
        if (!response.ok) throw new Error(body.error || "O painel não respondeu. Tente novamente.");
        if (alive) setSettled({ key, status: "ready", data: body, error: "" });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        const message = controller.signal.aborted ? "A consulta demorou mais que o esperado. Tente novamente." : error instanceof Error ? error.message : "Falha ao consultar o painel.";
        setSettled(previous => ({ key, status: "error", data: previous?.data ?? null, error: message }));
      })
      .finally(() => window.clearTimeout(timeout));
    return () => { alive = false; controller.abort(); window.clearTimeout(timeout); };
  }, [key, query]);
  if (settled && settled.key === key) return { status: settled.status, data: settled.data, error: settled.error, stale: false };
  return { status: "loading", data: settled?.data ?? null, error: "", stale: !!settled?.data };
}
