import type { ColorSnapshot } from "./color-types";

export type PhotoView = "frente" | "costas" | "lateral" | "detalhe" | "outro";

export interface CatalogPresentation {
  showTechnicalNotes: boolean;
  showCommercialNotes: boolean;
  showGeneralNotes: boolean;
  showColorSwatches: boolean;
  showPantone: boolean;
  showCategory: boolean;
  showCollection: boolean;
  showSizes: boolean;
  showSummary: boolean;
  showColorPalette: boolean;
}

export interface ProductInput {
  reference: string;
  name?: string;
  category?: string;
  fabric?: string;
  colors?: string;
  sizes?: string;
  collection?: string;
  notes?: string;
}

export interface ProductPhoto {
  id: string;
  productId: string;
  filename: string;
  view: PhotoView;
  url: string;
  size: number;
}

export interface Product extends Required<ProductInput> {
  id: string;
  createdAt: string;
  updatedAt: string;
  photoCount: number;
  coverUrl: string | null;
  photos?: ProductPhoto[];
}

export interface ProductSearch {
  products: Product[];
  total: number;
  page: number;
  pageSize: number;
  missing?: string[];
}

export interface Catalog {
  id: string;
  name: string;
  client: string;
  notes: string;
  itemCount: number;
  coverUrl: string | null;
  createdAt: string;
  updatedAt: string;
  /** Legacy catalogs start at revision zero; every committed edit advances it. */
  revision?: number;
  presentation?: CatalogPresentation;
}

export interface CatalogVariation {
  color: string;
  /** Absence is meaningful for manual/legacy selections; it is never zero. */
  quantity: number | null;
  notes: string;
  colorSnapshot?: ColorSnapshot | null;
  /** Explicitly keep this variation without a swatch; legacy null snapshots remain auto-resolvable. */
  colorSnapshotDisabled?: boolean;
}

export interface CatalogProduct extends Product {
  variations?: CatalogVariation[];
  /** null/undefined uses the acervo order; [] deliberately selects no photos. */
  selectedPhotoIds?: string[] | null;
}

export interface CatalogDetail extends Catalog {
  items: CatalogProduct[];
}

export interface CatalogStats {
  products: number;
  photos: number;
  catalogs: number;
  withoutPhotos: number;
}
