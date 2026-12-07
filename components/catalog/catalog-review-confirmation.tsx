"use client";

import { AlertCircle, ArrowRight, CheckCircle2, Layers, X } from "lucide-react";
import type { mergeCatalogSelection } from "@/lib/catalog-commercial";
import type { CatalogCsvContinuationPlan } from "@/lib/catalog-review";
import { CommercialMetrics } from "./catalog-view";

type Props = {
  plan: CatalogCsvContinuationPlan;
  selection: ReturnType<typeof mergeCatalogSelection> | null;
  errors: string[];
  warningCount: number;
  replaceSelection: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onDownloadIssues: () => void;
};

const number = (value: number) => value.toLocaleString("pt-BR");

export function CatalogReviewConfirmation({ plan, selection, errors, warningCount, replaceSelection, onConfirm, onCancel, onDownloadIssues }: Props) {
  const canContinue = errors.length === 0 && !!selection?.items.length;
  return <div className="wizard-overlay" role="alertdialog" aria-modal="true" aria-labelledby="review-continue-title" aria-describedby="review-continue-description">
    <div className="wizard-overlay-card review-continuation-card">
      <header>
        <div><span className="eyebrow">CONFIRMAÇÃO DA REVISÃO</span><h3 id="review-continue-title">Deseja continuar mesmo assim?</h3></div>
        <button type="button" className="icon-button" aria-label="Fechar confirmação da revisão" onClick={onCancel}><X size={20}/></button>
      </header>
      <p id="review-continue-description">Confira como a seleção será usada. Ao confirmar, você segue para a apresentação e pode criar o catálogo.</p>

      {warningCount > 0 && <div className="review-continuation-note">
        <CheckCircle2 size={19}/><div><strong>Usar as cores que você informou</strong><p>Os {number(warningCount)} aviso(s) de cor serão considerados revisados. As cores valem para este catálogo; o cadastro do acervo será preservado.</p></div>
      </div>}

      {plan.duplicateGroups.length > 0 && <section className="review-continuation-section" aria-label="Quantidades das linhas repetidas">
        <div className="review-continuation-note"><Layers size={19}/><div><strong>Reunir {number(plan.duplicateGroups.length)} grupo(s) de linhas repetidas</strong><p>A mesma referência e cor aparecerá uma vez, com as quantidades somadas. Observações diferentes serão reunidas.</p></div></div>
        <div className="review-continuation-groups">
          {plan.duplicateGroups.slice(0, 20).map(group => <div key={group.key}>
            <span><strong>{group.reference} · {group.color}</strong><small>Linhas {group.sourceLines.join(", ")}</small></span>
            <span className="review-continuation-sum">{group.quantities.map(number).join(" + ")}<strong>= {group.total === null ? "Revisar soma" : `${number(group.total)} peças`}</strong></span>
          </div>)}
        </div>
        {plan.duplicateGroups.length > 20 && <p className="fine-print">Mais {number(plan.duplicateGroups.length - 20)} grupo(s) serão reunidos com a mesma regra. O total abaixo inclui todos os grupos.</p>}
      </section>}

      {plan.invalidRows.length > 0 && <section className="review-continuation-excluded" aria-label="Linhas que ficarão fora do catálogo">
        <div className="review-continuation-note"><AlertCircle size={19}/><div><strong>{number(plan.invalidRows.length)} linha(s) ficarão fora deste catálogo</strong><p>Estas linhas têm referência não encontrada ou campos inválidos. Ao continuar, você confirma a geração com as demais linhas válidas, descritas no total abaixo.</p></div></div>
        <ul>{plan.invalidRows.slice(0, 20).map(({ row, errors: rowErrors }) => <li key={row.id}><strong>Linha(s) {row.sourceLines.join(", ")} · {row.reference || "Sem referência"}</strong><span>{rowErrors.join(" ")}</span></li>)}</ul>
        {plan.invalidRows.length > 20 && <p>Mais {number(plan.invalidRows.length - 20)} linha(s) inválida(s). O relatório contém todos os motivos.</p>}
        <button type="button" className="text-button" onClick={onDownloadIssues}>Baixar relatório das pendências</button>
      </section>}

      {replaceSelection && selection && <div className="review-continuation-note">
        <AlertCircle size={19}/><div><strong>Substituir a seleção deste catálogo</strong><p>Serão retiradas {number(selection.changes.removedReferences)} referência(s) e {number(selection.changes.removedVariations)} variação(ões) que não estão na planilha. O total abaixo é a seleção final.</p></div>
      </div>}

      {errors.length > 0 && <div className="review-continuation-errors" role="status"><strong>Estes campos ainda precisam ser corrigidos:</strong><ul>{errors.slice(0, 10).map((error, index) => <li key={index}>{error}</li>)}</ul><p>Volte à revisão para ajustar esses campos e continuar.</p></div>}

      {canContinue && selection && <section className="review-continuation-total" aria-label="Total após a confirmação"><h4>Seu catálogo ficará com</h4><CommercialMetrics items={selection.items} compact/></section>}
      <div className="button-row review-continuation-actions">
        <button type="button" className="button secondary" onClick={onCancel}>Voltar à revisão</button>
        {canContinue && <button type="button" className="button primary" onClick={onConfirm}>Sim, continuar mesmo assim <ArrowRight size={17}/></button>}
      </div>
    </div>
  </div>;
}
