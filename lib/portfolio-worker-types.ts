import type { PortfolioParsedFile } from "./portfolio-types";

/** Only a small review crosses back to React. The full records stay in the worker. */
export type PortfolioFileReview = Omit<PortfolioParsedFile, "records"> & { validRows: number; chunkCount: number; chunkRowCounts: number[] };
export type PortfolioWorkerRequest =
  | { id: number; type: "read"; file: File }
  | { id: number; type: "chunk"; index: number };
export type PortfolioWorkerReply = { id: number; review?: PortfolioFileReview; body?: string; error?: string };
