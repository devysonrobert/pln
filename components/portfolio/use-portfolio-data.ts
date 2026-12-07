"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { api, errorText } from "@/lib/catalog-client";
import { PortfolioQueryClient, type PortfolioRequestSlot } from "@/lib/portfolio-query-client";
import type { PortfolioFacetsResponse, PortfolioFilters, PortfolioMetaResponse, PortfolioMetric, PortfolioDimension, PortfolioRankingResponse, PortfolioRowsResponse, PortfolioSummaryResponse } from "@/lib/portfolio-types";

export type PortfolioSectionState<T> = { data: T | null; key: string; loading: boolean; error: string };
type SectionSetter<T> = Dispatch<SetStateAction<PortfolioSectionState<T>>>;
const emptyState = <T,>(): PortfolioSectionState<T> => ({ data: null, key: "", loading: false, error: "" });

function queryUrl(section: PortfolioRequestSlot, values: Record<string, string | number | null>) {
  const params = new URLSearchParams({ section });
  for (const [key, value] of Object.entries(values)) if (value !== "" && value !== null) params.set(key, String(value));
  return `/api/portfolio?${params}`;
}

/** Request metadata first to pin all sections to one immutable imported position. */
export function usePortfolioData(filters: PortfolioFilters, dimension: PortfolioDimension, metric: PortfolioMetric, rankPage: number, deferQuery = false) {
  const client = useRef<PortfolioQueryClient | null>(null);
  const [revision, setRevision] = useState(0);
  const [meta, setMeta] = useState<PortfolioSectionState<PortfolioMetaResponse>>(emptyState);
  const [summary, setSummary] = useState<PortfolioSectionState<PortfolioSummaryResponse>>(emptyState);
  const [rows, setRows] = useState<PortfolioSectionState<PortfolioRowsResponse>>(emptyState);
  const [ranking, setRanking] = useState<PortfolioSectionState<PortfolioRankingResponse>>(emptyState);
  const [facets, setFacets] = useState<PortfolioSectionState<PortfolioFacetsResponse>>(emptyState);

  useEffect(() => {
    const current = new PortfolioQueryClient(); client.current = current;
    return () => { current.dispose(); if (client.current === current) client.current = null; };
  }, []);

  const request = useCallback(<T,>(slot: PortfolioRequestSlot, url: string, setter: SectionSetter<T>, force = false) => {
    if (!url) {
      client.current?.cancel(slot);
      setter(previous => previous.loading ? { ...previous, loading: false } : previous);
      return;
    }
    setter(previous => ({ ...previous, loading: true, error: "" }));
    client.current?.request<T>({
      slot, key: url, force,
      load: signal => api<T>(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) }),
      onData: data => setter({ data, key: url, loading: false, error: "" }),
      onError: cause => setter(previous => ({ ...previous, loading: false, error: errorText(cause) })),
    });
  }, []);

  const metaUrl = queryUrl("meta", { snapshotId: filters.snapshotId });
  const metaCurrent = meta.key === metaUrl && !meta.loading && !meta.error;
  const snapshotId = metaCurrent ? meta.data?.snapshot?.id || "" : "";
  const criteria = {
    snapshotId, year: filters.year, scope: filters.scope, month: filters.month,
    company: filters.company, economicGroup: filters.economicGroup, article: filters.article,
    color: filters.color, reference: filters.reference, q: filters.q,
  };
  const summaryUrl = snapshotId && !deferQuery ? queryUrl("summary", criteria) : "";
  const rowsUrl = snapshotId && !deferQuery ? queryUrl("rows", { ...criteria, page: filters.page, pageSize: filters.pageSize }) : "";
  const rankingUrl = snapshotId && !deferQuery ? queryUrl("ranking", { ...criteria, dimension, metric, rankPage, rankPageSize: 20 }) : "";
  const facetsUrl = snapshotId ? queryUrl("facets", { snapshotId, year: filters.year, scope: filters.scope }) : "";

  useEffect(() => { request("meta", metaUrl, setMeta); }, [metaUrl, revision, request]);
  useEffect(() => { request("summary", summaryUrl, setSummary); }, [summaryUrl, request]);
  useEffect(() => { request("rows", rowsUrl, setRows); }, [rowsUrl, request]);
  useEffect(() => { request("ranking", rankingUrl, setRanking); }, [rankingUrl, request]);
  useEffect(() => { request("facets", facetsUrl, setFacets); }, [facetsUrl, request]);

  const refresh = useCallback(() => {
    client.current?.invalidate();
    // Clear the metadata authority synchronously. Even a batched/instant response
    // for the same snapshot must trigger a new load of every dependent section.
    setMeta(previous => ({ ...previous, key: "", loading: true, error: "" }));
    setRevision(value => value + 1);
  }, []);
  const retry = useCallback((section: PortfolioRequestSlot) => {
    if (section === "meta") { refresh(); return; }
    if (section === "summary") request(section, summaryUrl, setSummary, true);
    if (section === "rows") request(section, rowsUrl, setRows, true);
    if (section === "ranking") request(section, rankingUrl, setRanking, true);
    if (section === "facets") request(section, facetsUrl, setFacets, true);
  }, [request, refresh, summaryUrl, rowsUrl, rankingUrl, facetsUrl]);

  return {
    meta: { ...meta, current: metaCurrent },
    summary: { ...summary, current: !!summaryUrl && summary.key === summaryUrl },
    rows: { ...rows, current: !!rowsUrl && rows.key === rowsUrl },
    ranking: { ...ranking, current: !!rankingUrl && ranking.key === rankingUrl },
    facets: { ...facets, current: !!facetsUrl && facets.key === facetsUrl },
    busy: meta.loading || summary.loading || rows.loading || ranking.loading || facets.loading,
    refresh, retry,
  };
}
