"use client";

import { EyeOff, SlidersHorizontal, Sparkles } from "lucide-react";
import type { CatalogPresentation } from "@/lib/catalog-types";
import { NEW_CATALOG_PRESENTATION } from "@/lib/catalog-presentation";

const groups: { title: string; options: { key: keyof CatalogPresentation; label: string }[] }[] = [
  { title: "Cores e informações", options: [
    { key: "showColorSwatches", label: "Pequenas amostras de cores" },
    { key: "showPantone", label: "Códigos Pantone" },
    { key: "showSizes", label: "Tamanhos" },
    { key: "showCollection", label: "Coleção" },
    { key: "showCategory", label: "Categoria" },
    { key: "showSummary", label: "Resumo comercial ao final do PDF" },
    { key: "showColorPalette", label: "Cartela complementar com as cores utilizadas" },
  ] },
  { title: "Observações", options: [
    { key: "showTechnicalNotes", label: "Observações técnicas do acervo" },
    { key: "showCommercialNotes", label: "Observações comerciais das cores" },
    { key: "showGeneralNotes", label: "Observações gerais do catálogo" },
  ] },
];

export default function CatalogPresentationControls({ value, onChange }: { value: CatalogPresentation; onChange: (value: CatalogPresentation) => void }) {
  return <details className="catalog-presentation-controls" open>
    <summary><SlidersHorizontal size={17}/><span>Apresentação do catálogo</span></summary>
    <div className="catalog-presentation-controls-body">
      <div className="catalog-presentation-options">{groups.map(group => <fieldset key={group.title}><legend>{group.title}</legend>{group.options.map(option => <label key={option.key}><input type="checkbox" checked={value[option.key]} onChange={event => onChange({ ...value, [option.key]: event.target.checked })}/><span>{option.label}</span></label>)}</fieldset>)}</div>
      <div className="catalog-presentation-shortcuts"><button type="button" className="text-button" onClick={() => onChange({ ...NEW_CATALOG_PRESENTATION })}><Sparkles size={14}/>Aplicar layout limpo</button><button type="button" className="text-button" onClick={() => onChange({ ...value, showTechnicalNotes: false, showCommercialNotes: false, showGeneralNotes: false })}><EyeOff size={14}/>Ocultar todas as observações</button></div>
      <p>Estas escolhas valem para a prévia e o PDF. As informações do acervo continuam preservadas.</p>
    </div>
  </details>;
}
