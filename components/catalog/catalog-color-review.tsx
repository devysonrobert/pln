"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Palette, RefreshCw } from "lucide-react";
import type { CatalogProduct } from "@/lib/catalog-types";
import type { ColorSnapshot, ColorWorkspace } from "@/lib/color-types";
import { normalizeColorSearch, snapshotColor } from "@/lib/color-model";
import { buildCatalogColorIndex, catalogColorKey, resolveCatalogColor } from "@/lib/catalog-color-selection";

type Change = { key: string; reference: string; color: string; before: ColorSnapshot | null; after: ColorSnapshot };
export default function CatalogColorReview({ items, workspace, error, loading, onRetry, onSet, onAuto, onApply }: {
  items: CatalogProduct[];
  workspace: ColorWorkspace | null;
  error: string;
  loading: boolean;
  onRetry: () => void;
  onSet: (key: string, snapshot: ColorSnapshot | null) => void;
  onAuto: (key: string) => void;
  onApply: (changes: { key: string; snapshot: ColorSnapshot }[]) => void;
}) {
  const [productId, setProductId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [changePage, setChangePage] = useState(0);
  const colors = workspace?.colors || [];
  const active = items.find(item => item.id === productId) || items[0];
  const variations = active?.variations || [];
  const currentPage = Math.min(page, Math.max(0, Math.ceil(variations.length / 12) - 1));
  const unresolved = useMemo(() => items.reduce((sum, item) => sum + (item.variations || []).filter(variation => !variation.colorSnapshotDisabled && !variation.colorSnapshot?.hex).length, 0), [items]);
  const index = useMemo(() => buildCatalogColorIndex(workspace), [workspace]);
  const byId = useMemo(() => new Map(colors.map(color => [color.id, color])), [colors]);
  const options = useMemo(() => {
    const query = normalizeColorSearch(search);
    return colors.filter(color => !color.archived && (!query || normalizeColorSearch([color.name, color.pantone, color.collection, color.internalCode, ...color.aliases].join(" ")).includes(query)))
      .sort((a, b) => Number(normalizeColorSearch(b.collection) === normalizeColorSearch(active?.collection || "")) - Number(normalizeColorSearch(a.collection) === normalizeColorSearch(active?.collection || "")) || a.name.localeCompare(b.name, "pt-BR"));
  }, [colors, search, active?.collection]);
  function previewRefresh() {
    const updates: Change[] = [];
    for (const product of items) for (const variation of product.variations || []) {
      if (variation.colorSnapshotDisabled) continue;
      const old = variation.colorSnapshot;
      const current = old && byId.get(old.colorId);
      if (old && current && !current.archived && current.revision !== old.revision) updates.push({ key: catalogColorKey(product.id, variation.color), reference: product.reference, color: variation.color, before: old, after: snapshotColor(current) });
      else if (!old) {
        const matched = resolveCatalogColor(index, product, variation, {});
        if (matched) updates.push({ key: catalogColorKey(product.id, variation.color), reference: product.reference, color: variation.color, before: null, after: matched });
      }
    }
    setChanges(updates); setChangePage(0);
  }
  return <details className="catalog-color-review">
    <summary><Palette size={17}/><span>Cores da apresentação</span><small>{loading ? "Carregando…" : unresolved ? `${unresolved.toLocaleString("pt-BR")} sem amostra definida` : "Amostras conferidas"}</small></summary>
    <div className="catalog-color-review-body">
      <p>As cores são associadas pela biblioteca e pela coleção da peça. Se houver mais de uma tonalidade possível, escolha a amostra abaixo.</p>
      {error && <div className="catalog-color-review-error" role="status"><span>{error}</span><button type="button" className="text-button" onClick={onRetry}>Tentar novamente</button></div>}
      <div className="catalog-color-review-toolbar"><label>Referência<select value={active?.id || ""} onChange={event => { setProductId(event.target.value); setPage(0); }} aria-label="Referência para conferir cores">{items.map(product => <option key={product.id} value={product.id}>{product.reference} · {product.name}</option>)}</select></label><label>Buscar na biblioteca<input value={search} onChange={event => setSearch(event.target.value)} placeholder="Cor, Pantone ou coleção"/></label></div>
      {active && variations.slice(currentPage * 12, (currentPage + 1) * 12).map(variation => {
        const current = variation.colorSnapshot;
        const choices = options.some(color => color.id === current?.colorId) ? options : current && byId.has(current.colorId) ? [byId.get(current.colorId)!, ...options] : options;
        return <div className="catalog-color-review-row" key={catalogColorKey(active.id, variation.color)}>
          <div className="catalog-color-review-label"><span className={`catalog-review-swatch ${current?.hex ? "" : "is-unknown"}`} style={current?.hex ? { backgroundColor: current.hex } : undefined}/><span><strong>{variation.color}</strong><small>{variation.colorSnapshotDisabled ? "Exibição da amostra desativada" : current ? [current.pantone, current.collection].filter(Boolean).join(" · ") || "Amostra da biblioteca" : "Escolha uma amostra da biblioteca"}</small></span></div>
          <label><span className="sr-only">Amostra para {active.reference} {variation.color}</span><select value={variation.colorSnapshotDisabled ? "__none__" : current?.colorId || "__auto__"} disabled={loading || !workspace} onChange={event => { const key = catalogColorKey(active.id, variation.color); if (event.target.value === "__auto__") { onAuto(key); return; } const color = byId.get(event.target.value); onSet(key, color ? snapshotColor(color) : null); }}>
            <option value="__auto__">Associar automaticamente pela biblioteca</option>
            <option value="__none__">Sem amostra — apenas texto</option>
            {current && !byId.has(current.colorId) && <option value={current.colorId}>{current.name} · versão salva</option>}
            {choices.map(color => <option key={color.id} value={color.id}>{color.name}{color.pantone ? ` · ${color.pantone}` : ""}{color.collection ? ` · ${color.collection}` : ""}{color.source ? ` · nº ${color.source.position}` : ""}</option>)}
          </select></label><span className="catalog-color-review-quantity">{variation.quantity === null ? "—" : variation.quantity.toLocaleString("pt-BR")} pç.</span>
        </div>;
      })}
      {!variations.length && <p>Nenhuma variação de cor nesta referência.</p>}
      {variations.length > 12 && <div className="catalog-color-review-pagination"><span>{currentPage * 12 + 1}–{Math.min((currentPage + 1) * 12, variations.length)} de {variations.length}</span><button type="button" className="icon-button" aria-label="Cores anteriores" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16}/></button><button type="button" className="icon-button" aria-label="Próximas cores" disabled={(currentPage + 1) * 12 >= variations.length} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16}/></button></div>}
      <button type="button" className="text-button" disabled={loading || !workspace} onClick={previewRefresh}><RefreshCw size={14}/>Atualizar cores a partir da biblioteca</button>
      {changes && <section className="catalog-color-refresh" aria-label="Conferir atualizações de cores"><h4>{changes.length ? `${changes.length} atualização(ões) para conferir` : "Nenhuma atualização automática disponível. Confira as cores sem associação na lista."}</h4>{changes.slice(changePage * 20, changePage * 20 + 20).map(change => <div key={change.key}><strong>{change.reference} · {change.color}</strong><span>{change.before?.pantone || "Sem Pantone"} / {change.before?.hex || "Sem amostra"} → {change.after.pantone || "Sem Pantone"} / {change.after.hex || "Sem amostra"}</span></div>)}{changes.length > 20 && <div className="button-row"><button type="button" className="button secondary" disabled={!changePage} onClick={() => setChangePage(changePage - 1)}>Anteriores</button><span>{changePage + 1} / {Math.ceil(changes.length / 20)}</span><button type="button" className="button secondary" disabled={(changePage + 1) * 20 >= changes.length} onClick={() => setChangePage(changePage + 1)}>Próximas</button></div>}<div className="button-row"><button type="button" className="button secondary" onClick={() => setChanges(null)}>Fechar</button>{changes.length > 0 && <button type="button" className="button primary" onClick={() => { onApply(changes.map(change => ({ key: change.key, snapshot: change.after }))); setChanges(null); }}>Aplicar {changes.length} atualização(ões)</button>}</div></section>}
    </div>
  </details>;
}
