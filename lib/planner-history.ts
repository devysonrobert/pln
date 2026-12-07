export type PlannerHistory = {
  schemaVersion: 1; companyCode: "4"; sourceLabel: string; sourceBytes: number;
  startDate: string; endDate: string; totalRows: number;
  counts: Record<string, number>; years: Record<string, number>;
  benefitItems: number; fullCfopNotes: number; fullCfopItems: number;
  validation: { duplicateNotes: number; duplicateItems: number; orphanItems: number; notesWithoutItems: number };
  groups: { natureza: string; uf: string; items: number; withBenefit: number; observedBenefits: string[]; catalogCodes: string[] }[];
  schemaInventory: { table: string; fields: number; keyColumns: number }[];
};
