import { PLN_OUTBOUND_CFOP_INVENTORY } from "./fiscal-pln-cfop-catalog";

export const FISCAL_REFERENCE_DATE = "2026-11-30";
export const FISCAL_SOURCES = {
  cfop: "https://legislacao.fazenda.sp.gov.br/Paginas/l6an5.aspx",
  nfe: "https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=04BIflQt1aY=",
  classTrib: "https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=%2FNJarYc9nus%3D",
  ncm: "https://www.gov.br/receitafederal/pt-br/assuntos/aduana-e-comercio-exterior/classificacao-fiscal-de-mercadorias/classif",
  rtc: "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214compilado.htm",
  calendar: "https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/reforma-tributaria-do-consumo/orientacoes-da-reforma-tributaria/cronograma",
  benefit: "https://portal.fazenda.sp.gov.br/servicos/nfe/Paginas/cBenef.aspx",
  textile: "https://legislacao.fazenda.sp.gov.br/Paginas/an2art052.aspx",
  interstate: "https://legis.senado.leg.br/norma/586152",
  imports: "https://legis.senado.leg.br/norma/586999/publicacao/15839317",
  schedules: "https://dfe-portal.svrs.rs.gov.br/Mdfe/Avisos/137",
  sped: "https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/download/sped",
} as const;

const operations = {
  "5101": ["Venda de produção própria", "Confirmar enquadramento do fabricante, produto e perfil do destinatário antes de aplicar benefício têxtil."],
  "5102": ["Venda de mercadoria de terceiros", "Confirmar revenda, origem da mercadoria e eventual substituição tributária."],
  "5201": ["Devolução de compra para industrialização", "Conferir NF-e original, itens devolvidos, quantidade e tributos da operação de origem."],
  "5553": ["Devolução de compra de bem do imobilizado", "Conferir NF-e original, bem patrimonial e tratamento dos créditos."],
  "5910": ["Bonificação, doação ou brinde", "Identificar a finalidade exata e validar valoração, incidência e movimento de estoque."],
  "5911": ["Remessa de amostra grátis", "Validar os requisitos legais de amostra e o benefício aplicável. Não tratar como venda."],
  "5915": ["Remessa para conserto ou reparo", "Confirmar remessa física, vínculo com o retorno e tratamento fiscal vigente."],
  "5949": ["Outra saída interna", "Descrever a operação e justificar por que não há CFOP específico."],
  "6101": ["Venda interestadual de produção própria", "Validar origem, destinatário, destino efetivo, ST e eventual DIFAL/FCP."],
  "6107": ["Venda de produção própria a não contribuinte", "Validar não contribuinte, consumidor final e eventual DIFAL/FCP da UF de destino."],
  "6109": ["Venda de produção própria para ZFM ou ALC", "Confirmar município, enquadramento do destinatário, SUFRAMA e requisitos do benefício. UF AM não basta."],
  "6124": ["Industrialização efetuada para outra empresa", "Separar o valor da industrialização e materiais próprios do retorno dos insumos; conferir remessa vinculada."],
  "6201": ["Devolução de compra para industrialização", "Conferir NF-e original, itens devolvidos, quantidade e tributos da operação de origem."],
  "6553": ["Devolução de compra de bem do imobilizado", "Conferir NF-e original, bem patrimonial e tratamento dos créditos."],
  "6901": ["Remessa para industrialização por encomenda", "Conferir encomendante, industrializador, insumos e requisitos de suspensão e retorno."],
  "6908": ["Remessa por contrato de comodato", "Confirmar a espécie contratual, vínculo com o bem e retorno."],
  "6910": ["Bonificação, doação ou brinde", "Distinguir a finalidade, eventual cobrança e tratamento de cada tributo."],
  "6911": ["Remessa de amostra grátis", "Validar requisitos de amostra e cBenef aplicável. Não reutilizar o código de Áreas de Livre Comércio."],
  "6912": ["Remessa para demonstração", "Confirmar a finalidade, prazo e vínculo do retorno e requisitos aplicáveis."],
  "6915": ["Remessa para conserto ou reparo", "Confirmar remessa física, tratamento fiscal e vínculo com o retorno."],
  "6923": ["Remessa por conta e ordem de terceiros", "Identificar se é venda à ordem ou operação de armazenagem e vincular as notas que compõem a operação."],
  "6949": ["Outra saída interestadual", "Descrever a operação e justificar por que não há CFOP específico."],
} as const satisfies Readonly<Record<string, readonly [string, string]>>;

export const FISCAL_FIELDS = [
  ["Produto", "NCM, origem, unidade, GTIN e CEST quando aplicáveis"],
  ["Destinatário e operação", "UF, município, condição de contribuinte, consumidor final, finalidade e nota referenciada quando exigida"],
  ["ICMS", "CST, base, alíquota, redução, cBenef, ST, DIFAL e FCP quando aplicáveis"],
  ["IPI e contribuições", "CST, enquadramento do IPI, PIS/COFINS quando vigentes, incidência e bases"],
  ["IBS e CBS", "CST, cClassTrib, bases, alíquotas e totalização conforme a operação e a vigência"],
  ["Validação", "Fundamento legal, vigência, revisão fiscal e efeitos em estoque e financeiro"],
] as const;

// Reference values, not automatically assigned to any tax scenario.
export const RTC_BASELINES = [
  { from: "2026-01-01", through: "2026-12-31", ibsStatePercent: 0.1, ibsCityPercent: 0, cbsPercent: 0.9 },
  { from: "2027-01-01", through: "2028-12-31", ibsStatePercent: 0.05, ibsCityPercent: 0.05, cbsPercent: null },
] as const;

export const REGULATORY_MILESTONES = [
  ["03/08/2026", "Cronograma federal de destaque de IBS/CBS para NF-e de bens materiais; observar o enquadramento e o fato gerador."],
  ["30/10/2026", "NT 2025.002 v1.53 publicada para a Reforma Tributária no leiaute da NF-e/NFC-e."],
  ["14/12/2026", "Data anunciada para implantação técnica em produção das NTs 2026.006 v1.01 (vínculo de pagamento) e 2026.008 v1.01 (valor líquido). Implantação técnica não implica obrigação universal de preenchimento."],
  ["31/12/2026", "Fim da vigência publicada do benefício têxtil paulista do art. 52. Não prorrogar por conta própria."],
  ["01/01/2027", "Nova etapa de IBS/CBS: separar a vigência de 2027 e revisar legislação e tabelas antes de aplicar. Sem cópia automática de 2026."],
] as const;

const samples: Readonly<Record<string, { description: string; alert?: string } | undefined>> = {
  "5101:SP": {
    description: "NCM 6109.10.00; consumidor final não contribuinte; ICMS CST 20, 18% e base reduzida em 33,33%; cBenef SP020520; IPI 51/cEnq 999; PIS e COFINS CST 01; IBS/CBS 000/000001.",
    alert: "O XML marca consumidor final, mas o art. 52, § 4º, exclui consumidor ou usuário final. Não usar esta redução como regra do piloto. Fim da vigência publicada: 31/12/2026.",
  },
  "6101:ES": {
    description: "NCM 6105.90.00 e 6109.90.00; contribuinte, sem marcação de consumidor final; ICMS CST 00 e 7%; IPI 51/cEnq 999; PIS e COFINS CST 01; IBS/CBS 000/000001.",
  },
  "6911:RS": {
    description: "NCM 6109.10.00 e 6109.90.00; ICMS CST 40; cBenef SP011850; IPI 51/cEnq 999; PIS e COFINS CST 49; IBS/CBS 410/410001.",
    alert: "SP011850 é de Áreas de Livre Comércio (art. 185), não um código genérico de amostra grátis. Não reaproveitar em remessa ao RS.",
  },
};

export const FISCAL_PRESET_ROWS = Object.freeze(PLN_OUTBOUND_CFOP_INVENTORY.map(row => {
  const op = operations[row.cfop as keyof typeof operations];
  if (!op) throw new Error("Missing operation label for CFOP " + row.cfop);
  const sample = samples[row.cfop + ":" + row.uf];
  return Object.freeze({
    ...row, label: op[0], review: op[1],
    sampleDescription: sample?.description ?? null,
    alert: sample?.alert ?? null,
    scope: row.uf === "SP" ? "Interna" : "Interestadual",
    emissionEnabled: false as const,
  });
}));

export function filterPlnFiscalPresets(query: string, uf: string, onlyWithXml: boolean) {
  const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const input = normalize(query);
  const code = input.replace(".", "");
  return FISCAL_PRESET_ROWS.filter(row =>
    (!uf || row.uf === uf) &&
    (!onlyWithXml || row.sampleXmlCount > 0) &&
    (!input || row.cfop.includes(code) || normalize(row.label + " " + row.uf).includes(input))
  );
}
