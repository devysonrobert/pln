"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { api, errorText } from "@/lib/catalog-client";
import { ReceivablesQueryClient, type ReceivablesRequestSlot } from "@/lib/receivables-query-client";
import type { ReceivablesContext, ReceivablesFacets, ReceivablesFilters, ReceivablesHistory, ReceivablesMatrix, ReceivablesSelectionReview, ReceivablesSummary, ReceivablesTitlePage } from "@/lib/receivables-types";

export type ReceivablesView = "dashboard" | "titles" | "selection" | "history";
export type ReceivablesSection<T> = { data: T | null; key: string; loading: boolean; error: string; current: boolean };
type State<T> = Omit<ReceivablesSection<T>, "current">;
type Setter<T> = Dispatch<SetStateAction<State<T>>>;
const empty = <T,>(): State<T> => ({ data: null, key: "", loading: false, error: "" });

export function receivablesUrl(section: ReceivablesRequestSlot, values: ReceivablesFilters = {}) {
  const params = new URLSearchParams({ section: section === "detail" ? "titles" : section });
  for (const [key, value] of Object.entries(values)) {
    // The caller uses "none" to pin a context without an active selection.
    if (value !== undefined && value !== null && (value !== "" || key === "selectionId")) params.set(key, String(value));
  }
  return `/api/receivables?${params}`;
}

/** Pin all panels to the same immutable base/selection pair, and load only visible sections. */
export function useReceivablesData(filters: ReceivablesFilters, view: ReceivablesView, matrixPage: number, selectionPage: number, historyPage: number, deferQuery = false, detailFilters: ReceivablesFilters | null = null) {
  const client = useRef<ReceivablesQueryClient | null>(null);
  const [revision, setRevision] = useState(0);
  const [context, setContext] = useState<State<ReceivablesContext>>(empty);
  const [facets, setFacets] = useState<State<ReceivablesFacets>>(empty);
  const [summary, setSummary] = useState<State<ReceivablesSummary>>(empty);
  const [matrix, setMatrix] = useState<State<ReceivablesMatrix>>(empty);
  const [titles, setTitles] = useState<State<ReceivablesTitlePage>>(empty);
  const [selection, setSelection] = useState<State<ReceivablesSelectionReview>>(empty);
  const [history, setHistory] = useState<State<ReceivablesHistory>>(empty);
  const [detail, setDetail] = useState<State<ReceivablesTitlePage>>(empty);

  useEffect(() => {
    const next = new ReceivablesQueryClient(); client.current = next;
    return () => { next.dispose(); if (client.current === next) client.current = null; };
  }, []);

  const request = useCallback(<T,>(slot: ReceivablesRequestSlot, url: string, setter: Setter<T>, force = false) => {
    if (!url) {
      client.current?.cancel(slot);
      setter(previous => previous.loading ? { ...previous, loading: false } : previous);
      return;
    }
    setter(previous => ({ ...previous, loading: true, error: "" }));
    client.current?.request<T>({ slot, key: url, force,
      load: signal => api<T>(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]) }),
      onData: data => setter({ data, key: url, loading: false, error: "" }),
      onError: cause => setter(previous => ({ ...previous, loading: false, error: errorText(cause) })),
    });
  }, []);

  const contextUrl = receivablesUrl("context");
  const contextCurrent = context.key === contextUrl && !context.loading && !context.error;
  const baseId = contextCurrent ? context.data?.baseId || "" : "";
  const selectionId = contextCurrent ? context.data?.selectionId || "none" : "none";
  const pinned: ReceivablesFilters = { ...filters, baseId, selectionId, asOfDate: context.data?.today };
  const queryReady = !!baseId && !deferQuery;
  const facetsUrl = baseId ? receivablesUrl("facets", { baseId, selectionId }) : "";
  const summaryUrl = queryReady && view === "dashboard" ? receivablesUrl("summary", { ...pinned, scope: "selected" }) : "";
  const matrixUrl = queryReady && view === "dashboard" ? receivablesUrl("matrix", { ...pinned, scope: "selected", page: matrixPage, pageSize: 25 }) : "";
  const titlesUrl = queryReady && view === "titles" ? receivablesUrl("titles", pinned) : "";
  const selectionUrl = queryReady && view === "selection" ? receivablesUrl("selection", { baseId, selectionId, q: filters.q, company: filters.company, page: selectionPage, pageSize: 25 }) : "";
  const historyUrl = view === "history" && contextCurrent ? receivablesUrl("history", { page: historyPage, pageSize: 20 }) : "";
  const detailUrl = baseId && detailFilters ? receivablesUrl("detail", { ...detailFilters, baseId, selectionId, asOfDate: context.data?.today }) : "";

  useEffect(() => { request("context", contextUrl, setContext); }, [request, contextUrl, revision]);
  useEffect(() => { request("facets", facetsUrl, setFacets); }, [request, facetsUrl]);
  useEffect(() => { request("summary", summaryUrl, setSummary); }, [request, summaryUrl]);
  useEffect(() => { request("matrix", matrixUrl, setMatrix); }, [request, matrixUrl]);
  useEffect(() => { request("titles", titlesUrl, setTitles); }, [request, titlesUrl]);
  useEffect(() => { request("selection", selectionUrl, setSelection); }, [request, selectionUrl]);
  useEffect(() => { request("history", historyUrl, setHistory); }, [request, historyUrl]);
  useEffect(() => { request("detail", detailUrl, setDetail); }, [request, detailUrl]);

  const refresh = useCallback(() => {
    client.current?.invalidate();
    setContext(previous => ({ ...previous, key: "", loading: true, error: "" }));
    setRevision(value => value + 1);
  }, []);
  const retry = useCallback((slot: ReceivablesRequestSlot) => {
    if (slot === "context") { refresh(); return; }
    if (slot === "facets") request(slot, facetsUrl, setFacets, true);
    if (slot === "summary") request(slot, summaryUrl, setSummary, true);
    if (slot === "matrix") request(slot, matrixUrl, setMatrix, true);
    if (slot === "titles") request(slot, titlesUrl, setTitles, true);
    if (slot === "selection") request(slot, selectionUrl, setSelection, true);
    if (slot === "history") request(slot, historyUrl, setHistory, true);
    if (slot === "detail") request(slot, detailUrl, setDetail, true);
  }, [refresh, request, facetsUrl, summaryUrl, matrixUrl, titlesUrl, selectionUrl, historyUrl, detailUrl]);

  return {
    context: { ...context, current: contextCurrent },
    facets: { ...facets, current: !!facetsUrl && facets.key === facetsUrl },
    summary: { ...summary, current: !!summaryUrl && summary.key === summaryUrl },
    matrix: { ...matrix, current: !!matrixUrl && matrix.key === matrixUrl },
    titles: { ...titles, current: !!titlesUrl && titles.key === titlesUrl },
    selection: { ...selection, current: !!selectionUrl && selection.key === selectionUrl },
    history: { ...history, current: !!historyUrl && history.key === historyUrl },
    detail: { ...detail, current: !!detailUrl && detail.key === detailUrl },
    busy: context.loading || facets.loading || summary.loading || matrix.loading || titles.loading || selection.loading || history.loading,
    refresh, retry, pinned,
  };
}
