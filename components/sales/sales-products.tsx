"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ImageOff, LoaderCircle, Plus, Search, Trash2 } from "lucide-react";
import type { Product, ProductSearch } from "@/lib/catalog-types";
import { api, errorText } from "@/lib/catalog-client";
import { calculateLineTotal, parseBRLInput, parseQuantityInput } from "@/lib/sales-money";
import { availableColorNames, blankVariation, type DraftProduct, type LineForm } from "./sales-editor-model";
import { money } from "./sales-ui";

export function ProductPhoto({ url, reference, className = "" }: { url?: string | null; reference: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return <div className={`sales-product-photo ${className}`}>{url && !failed ? <img src={url} alt={`Peça ${reference}`} loading="lazy" onError={() => setFailed(true)}/> : <span><ImageOff size={22} strokeWidth={1.3}/><small>Sem foto</small></span>}</div>;
}

export function ProductPicker({ onSelect, selectedIds = [], disabled = false, compact = false }: { onSelect: (product: Product) => void; selectedIds?: readonly string[]; disabled?: boolean; compact?: boolean }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ProductSearch>({ products: [], total: 0, page: 1, pageSize: 6 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const seq = ++generation.current;
    setLoading(true); setError("");
    const timer = window.setTimeout(async () => {
      try {
        const found = await api<ProductSearch>(`/api/products?${new URLSearchParams({ q: query, page: String(page), pageSize: "6" })}`);
        if (seq === generation.current) setResult(found);
      } catch (e) { if (seq === generation.current) setError(errorText(e)); }
      finally { if (seq === generation.current) setLoading(false); }
    }, query ? 220 : 0);
    return () => { clearTimeout(timer); generation.current++; };
  }, [query, page, open]);
  const selected = new Set(selectedIds);
  return <div className={`sales-product-picker ${compact ? "is-compact" : ""}`}>
    <div className="sales-picker-search"><Search size={18}/><input ref={input} type="search" aria-label="Buscar referência para adicionar à proposta" value={query} placeholder="Digite a referência ou o nome da peça" disabled={disabled} onFocus={() => setOpen(true)} onChange={e => { setLoading(true); setError(""); setQuery(e.target.value); setPage(1); setOpen(true); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); setOpen(true); } if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); } }}/>{loading ? <LoaderCircle size={17} className="spin"/> : <span>ACERVO</span>}</div>
    {open && <div className="sales-picker-results" aria-busy={loading}>
      <div className="sales-picker-result-heading"><span>{query ? "Resultados da busca" : "Referências recentes"}</span><button type="button" onClick={() => setOpen(false)}>Recolher</button></div>
      {error ? <p className="sales-picker-error" role="alert">{error}</p> : loading ? <p className="sales-picker-message" role="status">Buscando no acervo…</p> : result.products.length ? <div className="sales-picker-grid">{result.products.map(product => <button key={product.id} type="button" className={`sales-picker-product ${selected.has(product.id) ? "is-selected" : ""}`} disabled={disabled || selected.has(product.id)} onClick={() => { onSelect(product); setQuery(""); setPage(1); input.current?.focus(); setOpen(false); }} aria-label={`${selected.has(product.id) ? "Já adicionada" : "Adicionar"} referência ${product.reference}`}><ProductPhoto url={product.coverUrl} reference={product.reference}/><span className="sales-picker-product-copy"><strong>{product.reference}</strong><span>{product.name || "Peça do acervo"}</span>{product.colors && <small>{product.colors}</small>}</span><span className="sales-picker-add">{selected.has(product.id) ? <Check size={17}/> : <Plus size={17}/>}</span></button>)}</div> : <p className="sales-picker-message">{query ? "Nenhuma referência encontrada. Confira o código ou tente o nome da peça." : "Seu acervo ainda não tem referências para selecionar."}</p>}
      {!loading && result.total > result.pageSize && <div className="sales-picker-pagination"><small>{result.total.toLocaleString("pt-BR")} referência(s) encontradas</small><div><button type="button" className="icon-button" aria-label="Resultados anteriores" disabled={page <= 1} onClick={() => { setLoading(true); setError(""); setPage(value => value - 1); }}><ChevronLeft size={16}/></button><span>{page} / {Math.ceil(result.total / result.pageSize)}</span><button type="button" className="icon-button" aria-label="Próximos resultados" disabled={page * result.pageSize >= result.total} onClick={() => { setLoading(true); setError(""); setPage(value => value + 1); }}><ChevronRight size={16}/></button></div></div>}
    </div>}
  </div>;
}

export function lineAmount(form: LineForm): string { try { const total = calculateLineTotal(parseQuantityInput(form.quantity), parseBRLInput(form.price)); return total === null ? "A calcular" : money(total); } catch { return "Revisar valor"; } }

export function VariationEditor({ reference, form, colorOptions, onChange, onRemove, disabled = false, canRemove = true, position }: { reference: string; form: LineForm; colorOptions: string[]; onChange: (field: keyof LineForm, value: string) => void; onRemove: () => void; disabled?: boolean; canRemove?: boolean; position: number }) {
  const listId = useId();
  const [notesOpen, setNotesOpen] = useState(!!form.notes);
  const context = `${reference}, variação ${position + 1}`;
  return <div className="sales-variation-editor"><div className="sales-variation-fields">
    <label>Cor<input list={listId} aria-label={`Cor de ${context}`} value={form.color} onChange={e => onChange("color", e.target.value)} placeholder="Escolha ou digite" maxLength={160} disabled={disabled}/><datalist id={listId}>{colorOptions.map(color => <option key={color} value={color}/>)}</datalist></label>
    <label>Quantidade<input aria-label={`Quantidade de ${context}`} inputMode="numeric" value={form.quantity} onChange={e => onChange("quantity", e.target.value)} placeholder="Peças" maxLength={21} disabled={disabled}/></label>
    <label>Preço unit. (R$)<input aria-label={`Preço de ${context}`} inputMode="decimal" value={form.price} onChange={e => onChange("price", e.target.value)} placeholder="0,00" maxLength={24} disabled={disabled}/></label>
    <div className="sales-variation-total"><span>Total</span><strong>{lineAmount(form)}</strong></div>
    <button type="button" className="icon-button sales-remove-variation" aria-label={`Remover ${context}`} title="Remover cor da proposta" disabled={disabled || !canRemove} onClick={onRemove}><Trash2 size={16}/></button>
  </div><div className="sales-variation-note">{notesOpen ? <input aria-label={`Observação de ${context}`} value={form.notes} onChange={e => onChange("notes", e.target.value)} placeholder="Observação desta cor (opcional)" maxLength={2000} disabled={disabled}/> : <button type="button" disabled={disabled} onClick={() => setNotesOpen(true)}>+ Observação</button>}</div></div>;
}

export function DraftProductCard({ product, onChange, onRemove, disabled = false, removable = true }: { product: DraftProduct; onChange: (product: DraftProduct) => void; onRemove: () => void; disabled?: boolean; removable?: boolean }) {
  const colors = availableColorNames(product.availableColors);
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(product.variations.length / pageSize)));
  function update(key: string, field: keyof LineForm, value: string) { onChange({ ...product, variations: product.variations.map(item => item.key === key ? { ...item, [field]: value } : item) }); }
  function addColor(color = "") {
    const empty = product.variations.find(item => !item.color && !item.quantity && !item.price && !item.notes);
    onChange({ ...product, variations: color && empty ? product.variations.map(item => item.key === empty.key ? { ...item, color } : item) : [...product.variations, blankVariation(color)] });
    if (!(color && empty)) setPage(Math.ceil((product.variations.length + 1) / pageSize));
  }
  return <article className="sales-product-card"><div className="sales-product-identity"><ProductPhoto url={product.coverUrl} reference={product.reference}/><div className="sales-product-description"><strong>{product.reference}</strong><h4>{product.name || "Peça do acervo"}</h4><p>{[product.fabric, product.sizes].filter(Boolean).join(" · ")}</p><span>Foto da referência</span></div>{removable && <button type="button" className="icon-button" aria-label={`Remover referência ${product.reference}`} disabled={disabled} onClick={onRemove}><Trash2 size={17}/></button>}</div>
    <div className="sales-product-variations">{product.variations.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((item, index) => <VariationEditor key={item.key} reference={product.reference} form={item} colorOptions={colors} position={(currentPage - 1) * pageSize + index} disabled={disabled} canRemove={product.variations.length > 1} onChange={(field, value) => update(item.key, field, value)} onRemove={() => onChange({ ...product, variations: product.variations.filter(variation => variation.key !== item.key) })}/>)}
    {product.variations.length > pageSize && <div className="sales-picker-pagination"><small>{product.variations.length.toLocaleString("pt-BR")} cores · todas incluídas ao salvar</small><div><button type="button" className="icon-button" aria-label={`Cores anteriores de ${product.reference}`} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16}/></button><span>{currentPage} / {Math.ceil(product.variations.length / pageSize)}</span><button type="button" className="icon-button" aria-label={`Próximas cores de ${product.reference}`} disabled={currentPage * pageSize >= product.variations.length} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16}/></button></div></div>}
    <div className="sales-product-color-actions"><button className="button text" type="button" disabled={disabled} onClick={() => addColor()}><Plus size={14}/>Adicionar cor</button>{colors.length > 0 && <div className="sales-color-suggestions"><span>No acervo:</span>{colors.slice(0, 8).map(color => <button type="button" key={color} disabled={disabled || product.variations.some(item => item.color.trim().toLocaleLowerCase("pt-BR") === color.toLocaleLowerCase("pt-BR"))} onClick={() => addColor(color)}>{color}</button>)}</div>}</div></div>
  </article>;
}
