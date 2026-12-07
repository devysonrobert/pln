/** A commercial color identity is independent from its Pantone reference. */
export interface ColorSource {
  key: string;
  file: string;
  page: number;
  position: number;
  originalName: string;
  originalPantone: string;
}

export interface ColorSnapshot {
  colorId: string;
  revision: number;
  name: string;
  internalCode: string;
  pantone: string;
  hex: string | null;
  collection: string;
  origin: string;
}

export interface ColorRecord {
  id: string;
  name: string;
  internalCode: string;
  pantone: string;
  hex: string | null;
  collection: string;
  aliases: string[];
  notes: string;
  origin: string;
  source: ColorSource | null;
  issues: string[];
  archived: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface FabricColorLink { fabric: string; colorId: string }
export interface ColorTableItem {
  colorId: string;
  fabric: string;
  /** Immutable presentation attributes at the table's saved revision. */
  snapshot: ColorSnapshot;
}
export interface ColorTable {
  id: string;
  name: string;
  client: string;
  notes: string;
  items: ColorTableItem[];
  archived: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface ColorWorkspace {
  colors: ColorRecord[];
  tables: ColorTable[];
  fabrics: string[];
  links: FabricColorLink[];
  linkRevisions?: Record<string, number>;
  sources: { key: string; name: string; collection: string; count: number }[];
}
export type ColorInput = Pick<ColorRecord, "name"> & Partial<Pick<ColorRecord, "id" | "revision" | "internalCode" | "pantone" | "hex" | "collection" | "aliases" | "notes" | "origin">>;
export type ColorTableInput = Pick<ColorTable, "name"> & Partial<Pick<ColorTable, "id" | "revision" | "client" | "notes">> & {
  items: { colorId: string; fabric: string; snapshot?: ColorSnapshot }[];
  /** Only an explicit refresh replaces saved presentation attributes. */
  refreshColors?: boolean;
};

export interface ColorImportRow {
  row: number;
  colorId: string;
  sampleRevision: number | null;
  collection: string;
  fabric: string;
  name: string;
  internalCode: string;
  pantone: string;
  hex: string | null;
  origin: string;
  notes: string;
}
export interface ColorImportPreview { rows: ColorImportRow[]; errors: { row: number; message: string }[]; warnings: string[] }
