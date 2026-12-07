"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, ChevronLeft, ChevronRight, Download, FileSpreadsheet, ImageIcon, Pencil, Table2, BriefcaseBusiness, Trash2 } from "lucide-react";
import type { CatalogDetail, CatalogPresentation, CatalogProduct, CatalogVariation, ProductPhoto } from "@/lib/catalog-types";
import { catalogItemTotals, catalogSelectedPhotos, catalogTotals } from "@/lib/catalog-commercial";
import { downloadText, safeFilename } from "@/lib/catalog-client";
import CatalogPdfExport from "./catalog-pdf-export";
import { catalogColorPalette, catalogTechnicalFields, resolveCatalogPresentation, validSwatchHex } from "@/lib/catalog-presentation";

const number = (value: number) => value.toLocaleString("pt-BR");
const photoLabels: Record<string, string> = { frente: "Frente", costas: "Costas", lateral: "Lateral", detalhe: "Detalhe" };

export function CommercialMetrics({ items, compact = false }: { items: CatalogProduct[]; compact?: boolean }) {
  let totals;
  try { totals = catalogTotals(items); } catch { return <div className="commercial-info" role="alert">Revise as quantidades: a soma excede o limite numérico permitido.</div>; }
  return <div className={`commercial-metrics ${compact ? "is-compact" : ""}`} aria-label="Resumo comercial">
    <div><span>Referências</span><strong>{number(totals.references)}</strong></div>
    <div><span>Variações de cor</span><strong>{number(totals.variations)}</strong></div>
    <div className="metric-pieces"><span>{totals.complete ? "Total de peças" : "Peças informadas"}</span><strong>{totals.pieces ? number(totals.pieces) : totals.complete ? "0" : "—"}</strong>{!totals.complete && <small>{number(totals.incompleteReferences)} referência(s) com quantidade pendente</small>}</div>
  </div>;
}

export function CatalogColorLabel({ variation, presentation }: { variation: CatalogVariation; presentation?: Partial<CatalogPresentation> }) {
  const settings = resolveCatalogPresentation(presentation);
  const snapshot = variation.colorSnapshot;
  const hex = validSwatchHex(snapshot?.hex);
  return <span className="catalog-color-label">
    {settings.showColorSwatches && !variation.colorSnapshotDisabled && <span className={`catalog-color-swatch${hex ? "" : " is-undefined"}`} style={hex ? { backgroundColor: hex } : undefined} role="img" aria-label={hex ? `Amostra digital de ${variation.color}` : `Amostra de ${variation.color} não definida`} title={hex ? `${variation.color}${snapshot?.pantone ? ` · ${snapshot.pantone}` : ""}` : "Amostra digital não definida"}/>}
    <span className="catalog-color-name">{variation.color}{settings.showPantone && snapshot?.pantone && <small>{snapshot.pantone}</small>}</span>
  </span>;
}

export function CommercialTable({ item, pageSize = 12, presentation }: { item: CatalogProduct; pageSize?: number; presentation?: Partial<CatalogPresentation> }) {
  const [page, setPage] = useState(0);
  const settings = resolveCatalogPresentation(presentation);
  const variations = item.variations || [];
  const notes = settings.showCommercialNotes && variations.some(row => row.notes);
  const totals = catalogItemTotals(item);
  const pages = Math.max(1, Math.ceil(variations.length / pageSize));
  const current = Math.min(page, pages - 1);
  if (!variations.length) return null;
  return <div className="commercial-table-wrap">
    <table className="commercial-table"><thead><tr><th>Cores</th>{notes && <th>Observação</th>}<th className="numeric">Quantidade</th></tr></thead>
      <tbody>{variations.slice(current * pageSize, (current + 1) * pageSize).map((row, index) => <tr key={`${index}-${row.color}`}><td><CatalogColorLabel variation={row} presentation={settings}/></td>{notes && <td className="commercial-note">{row.notes || ""}</td>}<td className="numeric">{row.quantity === null ? <span className="quantity-pending">Não informada</span> : number(row.quantity)}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={notes ? 2 : 1}>{totals.complete ? "Total" : "Peças informadas"}</th><td className="numeric">{totals.pieces ? `${number(totals.pieces)} peças` : "Não informadas"}</td></tr></tfoot>
    </table>
    {pages > 1 && <div className="commercial-table-pager"><span>{current * pageSize + 1}–{Math.min((current + 1) * pageSize, variations.length)} de {number(variations.length)} cores · todas entram no PDF</span><div><button type="button" className="icon-button" aria-label={`Cores anteriores de ${item.reference}`} disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={16}/></button><button type="button" className="icon-button" aria-label={`Próximas cores de ${item.reference}`} disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}><ChevronRight size={16}/></button></div></div>}
  </div>;
}

function EditorialGallery({ photos, reference }: { photos: ProductPhoto[]; reference: string }) {
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const mainAspect = ratios[photos[0]?.id] || 2 / 3;
  const secondary = photos.slice(1);
  const sideAspect = secondary.length ? Math.max(...secondary.map(photo => ratios[photo.id] || 2 / 3)) / secondary.length : 0;
  const aspect = mainAspect + sideAspect;
  const style = {
    maxWidth: `${620 * aspect + (secondary.length ? 12 : 0)}px`,
    aspectRatio: `${aspect + (secondary.length ? 12 / 620 : 0)}`,
    gridTemplateColumns: secondary.length ? `minmax(0, ${mainAspect}fr) minmax(0, ${sideAspect}fr)` : "minmax(0, 1fr)",
  } as CSSProperties;
  const renderPhoto = (photo: ProductPhoto, primary = false) => <figure key={photo.id} className={primary ? "editorial-photo-primary" : undefined}>
    <img src={photo.url} alt={`${reference}${photoLabels[photo.view] ? ` — ${photoLabels[photo.view]}` : ""}`} loading="lazy" decoding="async"
      onLoad={event => { const image = event.currentTarget; const ratio = image.naturalWidth / image.naturalHeight; if (Number.isFinite(ratio) && ratio > 0) setRatios(current => current[photo.id] === ratio ? current : { ...current, [photo.id]: ratio }); }}
      onError={event => { const element = event.currentTarget; element.hidden = true; const fallback = element.nextElementSibling as HTMLElement | null; if (fallback) fallback.hidden = false; }}/>
    <span className="editorial-photo-missing" hidden><ImageIcon size={20}/>Foto indisponível</span>
  </figure>;
  return <div className={`editorial-photo-grid editorial-photo-clean photo-count-${photos.length}`} style={style}>
    {renderPhoto(photos[0], true)}
    {!!secondary.length && <div className="editorial-photo-stack" style={{ gridTemplateRows: `repeat(${secondary.length}, minmax(0, 1fr))` }}>{secondary.map(photo => renderPhoto(photo))}</div>}
  </div>;
}

export function CatalogEditorialCard({ product, index, count, onOpen, presentation }: { product: CatalogProduct; index: number; count: number; onOpen?: (id: string) => void; presentation?: Partial<CatalogPresentation> }) {
  const settings = resolveCatalogPresentation(presentation);
  const photos = catalogSelectedPhotos(product);
  const missingPhotos = (product.selectedPhotoIds || []).filter(id => !(product.photos || []).some(photo => photo.id === id));
  const fields = catalogTechnicalFields(product, settings);
  return <article className="catalog-editorial-card">
    <header className="editorial-product-heading"><div><h2>{product.reference}</h2>{product.name && <h3>{product.name}</h3>}</div><div className="editorial-product-aside"><span className="editorial-overline" aria-label={`Referência ${index + 1} de ${count}`}>{String(index + 1).padStart(2, "0")} / {String(count).padStart(2, "0")}</span>{onOpen && <button type="button" className="editorial-master-link no-print" onClick={() => onOpen(product.id)}>Ficha do acervo <ArrowUpRight size={15}/></button>}</div></header>
    {!!missingPhotos.length && <div className="editorial-photo-warning no-print">{missingPhotos.length} fotografia(s) indisponível(is). Confira a seleção em Editar catálogo.</div>}
    {photos.length ? <EditorialGallery photos={photos} reference={product.reference}/> : <div className="editorial-no-photo"><ImageIcon size={16}/> Sem fotografia selecionada</div>}
    {!!fields.length && <dl className="editorial-technical">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {!!product.variations?.length && <section className="editorial-commercial" aria-label="Cores e quantidades"><CommercialTable item={product} presentation={settings}/></section>}
    {settings.showTechnicalNotes && product.notes && <section className="editorial-notes"><p className="editorial-section-title">Observações</p><p>{product.notes}</p></section>}
  </article>;
}

export function CatalogColorPalette({ items, presentation }: { items: CatalogProduct[]; presentation?: Partial<CatalogPresentation> }) {
  const [page, setPage] = useState(0);
  const settings = resolveCatalogPresentation(presentation);
  const groups = useMemo(() => catalogColorPalette(items), [items]);
  const count = groups.reduce((sum, group) => sum + group.colors.length, 0);
  const pageSize = 48;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const current = Math.min(page, pages - 1);
  let offset = 0;
  const visibleGroups = groups.map(group => {
    const start = Math.max(0, current * pageSize - offset);
    const end = Math.min(group.colors.length, (current + 1) * pageSize - offset);
    offset += group.colors.length;
    return { ...group, colors: group.colors.slice(start, Math.max(start, end)) };
  }).filter(group => group.colors.length);
  if (!settings.showColorPalette) return null;
  return <section className="catalog-color-palette" aria-label="Cartela de cores do catálogo">
    <header><div><h2>Cartela de cores</h2><p>Cores utilizadas nesta seleção, por tecido.</p></div><span>{number(count)} amostra(s)</span></header>
    {visibleGroups.map(group => <section className="catalog-palette-group" key={group.fabric}>
      <h3>{group.fabric}</h3>
      <div className="catalog-palette-grid">{group.colors.map(color => {
        const hex = validSwatchHex(color.snapshot?.hex);
        return <div className="catalog-palette-color" key={color.key}>
          <span className={`catalog-color-swatch${hex ? "" : " is-undefined"}`} style={hex ? { backgroundColor: hex } : undefined} role="img" aria-label={hex ? `Amostra digital de ${color.name}` : `Amostra digital de ${color.name} não definida`}/>
          <div><strong>{color.name}</strong>{settings.showPantone && color.snapshot?.pantone && <small>{color.snapshot.pantone}</small>}{!hex && <small>Sem amostra digital</small>}</div>
        </div>;
      })}</div>
    </section>)}
    {!count && <p className="catalog-palette-empty">Sem cores selecionadas neste catálogo.</p>}
    {pages > 1 && <div className="commercial-table-pager no-print"><span>{current * pageSize + 1}–{Math.min((current + 1) * pageSize, count)} de {number(count)} amostras · todas entram no PDF</span><div><button type="button" className="icon-button" aria-label="Amostras anteriores" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={16}/></button><button type="button" className="icon-button" aria-label="Próximas amostras" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}><ChevronRight size={16}/></button></div></div>}
    <p className="editorial-color-disclaimer">Cores digitais. Confirme a tonalidade na amostra física.</p>
  </section>;
}

function CatalogSummary({ catalog }: { catalog: CatalogDetail }) {
  const [page, setPage] = useState(0);
  const settings = resolveCatalogPresentation(catalog.presentation);
  const rows = useMemo(() => catalog.items.flatMap(product => [...(product.variations?.length ? product.variations : [{ color: "Não selecionada", quantity: null, notes: "" }]).map(variation => ({ product, variation, subtotal: false })), ...(product.variations?.length ? [{ product, variation: { color: "", quantity: null, notes: "" }, subtotal: true }] : [])]), [catalog.items]);
  const pages = Math.max(1, Math.ceil(rows.length / 30));
  const current = Math.min(page, pages - 1);
  return <section className="catalog-summary-panel"><div className="catalog-section-heading"><div><span className="eyebrow">CONFERÊNCIA DA SELEÇÃO</span><h2>Resumo comercial</h2></div><span>{number(rows.length)} linha(s)</span></div><div className="table-scroll"><table className="catalog-summary-table"><thead><tr><th>Referência</th><th>Descrição</th><th>Cor</th>{settings.showCommercialNotes && <th>Observação</th>}<th className="numeric">Quantidade</th></tr></thead><tbody>{rows.slice(current * 30, current * 30 + 30).map(({ product, variation, subtotal }, index) => subtotal ? <tr key={`${product.id}-subtotal`} className="summary-subtotal"><td colSpan={settings.showCommercialNotes ? 4 : 3}>{product.reference} · {catalogItemTotals(product).complete ? "Total da referência" : "Peças informadas"}</td><td className="numeric">{catalogItemTotals(product).pieces ? `${number(catalogItemTotals(product).pieces)} peças` : "Não informadas"}</td></tr> : <tr key={`${product.id}-${index}`}><td><strong>{product.reference}</strong></td><td>{product.name}</td><td><CatalogColorLabel variation={variation} presentation={settings}/></td>{settings.showCommercialNotes && <td>{variation.notes}</td>}<td className="numeric">{variation.quantity === null ? <span className="quantity-pending">Não informada</span> : number(variation.quantity)}</td></tr>)}</tbody></table></div><div className="catalog-summary-footer"><CommercialMetrics items={catalog.items} compact/>{pages > 1 && <div className="commercial-table-pager"><span>Página {current + 1} de {pages}</span><div><button className="button secondary" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={15}/>Anterior</button><button className="button secondary" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Próxima<ChevronRight size={15}/></button></div></div>}</div></section>;
}

export default function CatalogView({ catalog, onBack, onOpen, onEdit, onDelete, onCreateProposal }: { catalog: CatalogDetail; onBack: () => void; onOpen: (id: string) => void; onEdit: () => void; onDelete: () => void; onCreateProposal?: () => void }) {
  const [tab, setTab] = useState<"presentation" | "summary">("presentation");
  const [exportNotice, setExportNotice] = useState("");
  const settings = resolveCatalogPresentation(catalog.presentation);
  async function exportCsv(spreadsheetSafe = false) {
    const { catalogToCsv } = await import("@/lib/catalog-csv");
    downloadText(`${safeFilename(catalog.name)}${spreadsheetSafe ? "-consulta-excel" : "-reimportacao"}.csv`, catalogToCsv(catalog, spreadsheetSafe ? "excel" : "data"));
    setExportNotice(spreadsheetSafe ? "Arquivo de consulta preparado para Excel. Para reimportar os valores originais, utilize CSV de reimportação." : "CSV de reimportação exportado. Ao abrir no Excel, importe a coluna Referência como Texto para preservar códigos. Quantidades ausentes precisam ser preenchidas antes de importar.");
  }
  return <section className="catalog-view commercial-catalog-view">
    <div className="catalog-actions no-print"><button className="text-button" onClick={onBack}><ArrowLeft size={17}/>Todos os catálogos</button><div className="button-row"><button type="button" className="button secondary catalog-delete-action" onClick={onDelete}><Trash2 size={16}/>Excluir catálogo</button><button className="button secondary" onClick={onEdit}><Pencil size={16}/>Editar catálogo</button><details className="catalog-export-menu"><summary className="button secondary"><Download size={16}/>Exportar CSV</summary><div><button type="button" disabled={!catalog.items.length} onClick={() => void exportCsv()}><FileSpreadsheet size={16}/><span>CSV de reimportação<small>Referências, cores e quantidades originais</small></span></button><button type="button" disabled={!catalog.items.length} onClick={() => void exportCsv(true)}><Table2 size={16}/><span>Consulta no Excel<small>Proteção de campos interpretados como fórmulas</small></span></button></div></details><CatalogPdfExport key={catalog.id + catalog.updatedAt} catalog={catalog}/></div></div>
    {exportNotice && <div className="commercial-info" role="status"><FileSpreadsheet size={17}/><p>{exportNotice}</p></div>}
    {onCreateProposal && catalog.items.length > 0 && <div className="catalog-sales-bridge no-print"><div><BriefcaseBusiness size={20}/><div><strong>Reutilize esta seleção em outro atendimento.</strong><p>Abra uma nova proposta com estas peças e informe o nome do cliente.</p></div></div><button type="button" className="button primary" onClick={onCreateProposal}>Criar proposta <ArrowRight size={16}/></button></div>}
    <CommercialMetrics items={catalog.items}/>
    <div className="catalog-presentation-tabs"><div className="filter-tabs" role="group" aria-label="Visualização do catálogo"><button className={tab === "presentation" ? "active" : ""} aria-pressed={tab === "presentation"} onClick={() => setTab("presentation")}><BookOpen size={16}/>Apresentação</button><button className={tab === "summary" ? "active" : ""} aria-pressed={tab === "summary"} onClick={() => setTab("summary")}><Table2 size={16}/>Resumo comercial</button></div><span className="fine-print">Seleção salva · {new Date(catalog.updatedAt).toLocaleDateString("pt-BR")}</span></div>
    {catalog.items.length ? tab === "summary" ? <CatalogSummary catalog={catalog}/> : <div className="catalog-editorial-document"><header className="editorial-document-header"><img src="/pln-logo.svg" alt="PLN Confecções Ltda."/><div><h2>{catalog.name}</h2>{catalog.client && <p>{catalog.client}</p>}</div></header>{settings.showGeneralNotes && catalog.notes && <section className="editorial-general-notes"><p>{catalog.notes}</p></section>}<div className="editorial-catalog-pages">{catalog.items.map((product, index) => <CatalogEditorialCard key={product.id} product={product} index={index} count={catalog.items.length} onOpen={onOpen} presentation={settings}/>)}</div><CatalogColorPalette items={catalog.items} presentation={settings}/><footer className="editorial-document-footer"><div><span>PLN Confecções Ltda.</span>{(settings.showColorSwatches || settings.showColorPalette) && catalog.items.some(item => item.variations?.length) && <small className="editorial-color-disclaimer">Cores digitais. Confirme a tonalidade na amostra física.</small>}</div><button onClick={() => setTab("summary")}>Conferir resumo comercial <ArrowRight size={15}/></button></footer></div> : <div className="empty-results"><BookOpen size={35} strokeWidth={1.2}/><h3>Prepare sua seleção</h3><p>Escolha referências ou importe um CSV para montar este catálogo.</p><button className="button primary" onClick={onEdit}>Editar catálogo <ArrowRight size={16}/></button></div>}
  </section>;
}
