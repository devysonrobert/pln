"use client";

import { useRef, useState, type FormEvent } from "react";
import { Save, Upload, Camera, Check, LoaderCircle, ImagePlus } from "lucide-react";
import type { Product, ProductInput, ProductPhoto, ProductSearch, PhotoView } from "@/lib/catalog-types";
import { api, errorText } from "@/lib/catalog-client";
import { Modal, ErrorNotice, views } from "./ui";

const blank: Required<ProductInput> = { reference: "", name: "", category: "", fabric: "", colors: "", sizes: "", collection: "", notes: "" };

export default function ProductEditor({ initial, onClose, onChanged }: { initial: Product | null; onClose: () => void; onChanged: () => void }) {
  const [product, setProduct] = useState<Product | null>(initial);
  const [form, setForm] = useState<Required<ProductInput>>({ ...blank, ...initial });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadView, setUploadView] = useState<PhotoView>("frente");
  const [progress, setProgress] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const formBaseline = useRef<Product | null>(initial);
  const photos = product?.photos || [];
  function field(key: keyof ProductInput, value: string) { setForm(old => ({ ...old, [key]: value })); setSaved(false); }
  function loadForm(detail: Product) { formBaseline.current = detail; setProduct(detail); setForm({ ...blank, ...detail }); }
  async function refreshPhotos(productId: string) {
    const detail = await api<Product>(`/api/products/${productId}`);
    // Photo uploads also touch updatedAt. Advance the form's version only when
    // its original commercial fields are still the same; keep unsaved edits.
    const baseline = formBaseline.current;
    if (baseline && Object.keys(blank).every(key => detail[key as keyof ProductInput] === baseline[key as keyof ProductInput])) formBaseline.current = detail;
    setProduct(detail);
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (!product) {
        const existing = await api<ProductSearch>(`/api/products?references=${encodeURIComponent(form.reference.trim().toUpperCase())}`);
        if (existing.products.length) {
          const detail = await api<Product>(`/api/products/${existing.products[0].id}`);
          loadForm(detail);
          setError("Este código já está cadastrado. Carregamos os dados existentes para você revisar, sem alterar as informações.");
          return;
        }
      }
      const payload = Object.fromEntries(Object.keys(blank).map(key => [key, form[key as keyof ProductInput]]));
      const result = await api<Product>(product ? `/api/products/${product.id}` : "/api/products", { method: product ? "PATCH" : "POST", body: JSON.stringify({ ...payload, ...(product ? { expectedUpdatedAt: formBaseline.current?.updatedAt } : {}) }) });
      const detail = await api<Product>(`/api/products/${result.id}`);
      loadForm(detail); setSaved(true); onChanged();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function upload(files: FileList | null) {
    if (!files?.length || !product) return;
    setUploading(true); setError(""); let added = 0; let duplicated = 0; const errors: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i]; setProgress(`Enviando ${i + 1} de ${files.length}…`);
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 15 * 1024 * 1024) { errors.push(`${file.name}: use JPG, PNG ou WebP de até 15 MB.`); continue; }
      try {
        const data = new FormData(); data.append("file", file); data.append("view", uploadView);
        const result = await api<ProductPhoto & { duplicate?: boolean }>(`/api/products/${product.id}/photos`, { method: "POST", body: data });
        if (result.duplicate) duplicated++; else added++;
      } catch (e) { errors.push(`${file.name}: ${errorText(e)}`); }
    }
    try { await refreshPhotos(product.id); onChanged(); } catch (e) { errors.push(errorText(e)); }
    setProgress(`${added} foto(s) adicionada(s)${duplicated ? ` · ${duplicated} repetida(s)` : ""}.`);
    if (errors.length) setError(errors.join(" "));
    setUploading(false); if (input.current) input.current.value = "";
  }
  async function changeView(photoId: string, value: PhotoView) {
    if (!product) return;
    setError("");
    try { await api(`/api/products/${product.id}/photos/${photoId}`, { method: "PATCH", body: JSON.stringify({ view: value }) }); await refreshPhotos(product.id); onChanged(); }
    catch (e) { setError(errorText(e)); }
  }
  return <Modal title={product ? product.reference : "Nova referência"} eyebrow="ACERVO DE PRODUTOS" onClose={() => { if (!busy && !uploading) onClose(); }} wide>
    <form onSubmit={save} className="editor-form">
      <div className="modal-body">
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <div className="form-grid">
          <label>Referência <span className="required">*</span><input required maxLength={80} value={form.reference} onChange={e => field("reference", e.target.value.toUpperCase())} placeholder="Ex.: A2124" autoFocus disabled={!!product}/>{product && <small>O código identifica esta peça.</small>}</label>
          <label>Nome da peça<input maxLength={200} value={form.name} onChange={e => field("name", e.target.value)} placeholder="Ex.: Polo texturizada"/></label>
          <label>Categoria<input list="category-options" maxLength={100} value={form.category} onChange={e => field("category", e.target.value)} placeholder="Ex.: Polo"/><datalist id="category-options"><option>Polo</option><option>Camiseta</option><option>Bermuda</option><option>Calça</option><option>Manga longa</option></datalist></label>
          <label>Tecido<input maxLength={160} value={form.fabric} onChange={e => field("fabric", e.target.value)} placeholder="Ex.: Tricot Luna"/></label>
          <label>Cores<input maxLength={240} value={form.colors} onChange={e => field("colors", e.target.value)} placeholder="Ex.: Off-white, marinho"/></label>
          <label>Tamanhos<input maxLength={120} value={form.sizes} onChange={e => field("sizes", e.target.value)} placeholder="Ex.: P, M, G, GG"/></label>
          <label className="full-width">Coleção<input maxLength={160} value={form.collection} onChange={e => field("collection", e.target.value)} placeholder="Ex.: Alto Verão 2027"/></label>
          <label className="full-width">Observações<textarea rows={3} maxLength={2000} value={form.notes} onChange={e => field("notes", e.target.value)} placeholder="Modelagem, aviamentos ou detalhes da peça…"/></label>
        </div>
        <section className="photo-section">
          <div className="section-line"><div><h3>Fotos da referência</h3><p>Até 4 imagens. A foto de frente é usada como capa.</p></div><span className="pill">{photos.length}/4 fotos</span></div>
          {!product ? <div className="photo-save-hint"><Camera size={24}/><span>Salve a referência para adicionar as fotos.</span></div> : <>
            {photos.length > 0 && <div className="photo-grid">{photos.map(photo => <div key={photo.id} className="photo-edit-card"><a href={photo.url} target="_blank" rel="noreferrer" title="Abrir foto original"><img src={photo.url} alt={`${product.reference} — ${photo.view}`}/></a><label className="sr-only" htmlFor={`view-${photo.id}`}>Ângulo da foto {photo.filename}</label><select id={`view-${photo.id}`} value={photo.view} onChange={e => changeView(photo.id, e.target.value as PhotoView)}>{views.map(view => <option key={view.value} value={view.value}>{view.label}</option>)}</select><small title={photo.filename}>{photo.filename}</small></div>)}</div>}
            <div className="photo-upload-bar"><label>Ângulo das novas fotos<select value={uploadView} onChange={e => setUploadView(e.target.value as PhotoView)}>{views.map(view => <option key={view.value} value={view.value}>{view.label}</option>)}</select></label><button type="button" className="button secondary" disabled={uploading || photos.length >= 4} onClick={() => input.current?.click()}>{uploading ? <LoaderCircle size={17} className="spin"/> : <ImagePlus size={17}/>}Adicionar fotos</button><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={e => upload(e.target.files)}/></div>
            <p className="fine-print">JPG, PNG ou WebP · até 15 MB por imagem · arquivos originais preservados.</p>
            {progress && <p className="inline-status" role="status">{progress}</p>}
          </>}
        </section>
      </div>
      <footer className="modal-footer"><span className="save-state">{saved && <><Check size={16}/>Referência salva</>}</span><button type="button" className="button ghost" disabled={busy || uploading} onClick={onClose}>Fechar</button><button className="button primary" disabled={busy || uploading}>{busy ? <LoaderCircle size={17} className="spin"/> : <Save size={17}/>}Salvar referência</button></footer>
    </form>
  </Modal>;
}
