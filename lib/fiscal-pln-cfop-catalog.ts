/** PLN outbound operations reported in CFOPS.pdf (2026-11-30).
 * Evidence inventory only, not an emission permission or tax calculation.
 */
export const PLN_PROFIT_REGIME = "lucro_real" as const;
const fromPdf = {
  "5101": "SP",
  "5102": "SP",
  "5201": "SP",
  "5553": "SP",
  "5910": "SP",
  "5911": "SP",
  "5915": "SP",
  "5949": "SP",
  "6101": "AC AL AM BA CE DF ES MA MG MS MT PA PB PE PI PR RJ RO RR RS SC SE TO",
  "6107": "MT",
  "6109": "AM",
  "6124": "SC",
  "6201": "MT PB SC",
  "6553": "SC",
  "6901": "CE PE SC",
  "6908": "CE",
  "6910": "CE RS",
  "6911": "DF MG PB RJ RS",
  "6912": "MT",
  "6915": "PE SC",
  "6923": "BA PB",
  "6949": "CE SC",
} as const;
const historicalXmls: Readonly<Record<string, number | undefined>> = {"5101:SP":3,"6101:ES":2,"6911:RS":1};

export const PLN_OUTBOUND_CFOP_INVENTORY = Object.freeze(
  Object.entries(fromPdf).flatMap(([cfop, ufs]) => ufs.split(" ").map(uf => {
    const sampleXmlCount = historicalXmls[cfop + ":" + uf] ?? 0;
    return Object.freeze({
      cfop, uf, sampleXmlCount,
      evidence: sampleXmlCount ? "xml_reference" as const : "listed_only" as const,
      taxRuleStatus: "pending_fiscal_validation" as const,
    });
  })),
);
type InventoryRow = (typeof PLN_OUTBOUND_CFOP_INVENTORY)[number];
const byPair = new Map<string, InventoryRow>(
  PLN_OUTBOUND_CFOP_INVENTORY.map(row => [row.cfop + ":" + row.uf, row]),
);

/** Looks up observed usage, never infers a fiscal rule or falls back to another UF. */
export function findPlnOutboundCfop(cfop: string, uf: string): InventoryRow | undefined {
  const code = cfop.trim();
  if (!/^[56]\.?\d{3}$/.test(code)) return undefined;
  return byPair.get(code.replace(".", "") + ":" + uf.trim().toUpperCase());
}
