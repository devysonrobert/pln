import { CatalogError } from "@/lib/catalog-auth";

export const CHAT_TTL_MS = 75_000;

export function chatPeer(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) {
    throw new CatalogError("Funcionário inválido.", 400);
  }
  return value;
}

export function chatText(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 1000) {
    throw new CatalogError("Digite uma mensagem de até 1.000 caracteres.", 400);
  }
  return value.trim();
}

export function chatCursor(value: string | null): number {
  if (value === null) return Number.MAX_SAFE_INTEGER;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new CatalogError("Cursor inválido.", 400);
  }
  return Number(value);
}
