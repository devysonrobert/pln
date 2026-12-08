import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

export type DfeClaim =
  | { kind: "claimed"; requestDoc: string; cursorDoc: string; digest: string }
  | { kind: "cooldown"; nextAllowedAt: number }
  | { kind: "duplicate"; state: "processing" | "completed"; nextAllowedAt: number }
  | { kind: "conflict" };
export interface DfeStore {
  claim(input: { siteId: string; ownerScope: string; cnpj: string; environment: string; requestId: string; digest: string }, now: number): Promise<DfeClaim>;
  complete(claim: Extract<DfeClaim, { kind: "claimed" }>, outcome: { status: string; lastNsu: string; documents: number }, nextAllowedAt: number, now: number): Promise<boolean>;
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const REQUESTS = "plnFiscalDfeRequestsV1", WINDOWS = "plnFiscalDfeWindowsV1";
/** While a call is in flight (or its outcome is unknown) the CNPJ stays locked for the NT idle window. */
export const DFE_INFLIGHT_LOCK_MS = 60 * 60 * 1000;

/**
 * One consultation per CNPJ and environment at a time, shared by every instance and owner.
 * Stores no XML, envelope, PFX or password: only hashes, state, NSU and timestamps.
 */
export class FirestoreDfeStore implements DfeStore {
  constructor(private readonly db: Pick<Firestore, "doc" | "runTransaction">) {}

  async claim(input: Parameters<DfeStore["claim"]>[0], now: number): Promise<DfeClaim> {
    const requestDoc = `${REQUESTS}/${hash(JSON.stringify([input.siteId, input.ownerScope, input.requestId]))}`;
    const cursorDoc = `${WINDOWS}/${hash(JSON.stringify([input.cnpj, input.environment]))}`;
    const requestRef = this.db.doc(requestDoc), windowRef = this.db.doc(cursorDoc);
    return this.db.runTransaction(async transaction => {
      const previous = await transaction.get(requestRef);
      const window = await transaction.get(windowRef);
      const nextAllowedAt = window.exists ? window.data()?.nextAllowedAt : 0;
      if (!Number.isSafeInteger(nextAllowedAt) || nextAllowedAt < 0) throw new Error("INVALID_DFE_WINDOW");
      if (previous.exists) {
        const record = previous.data()!;
        if (record.digest !== input.digest) return { kind: "conflict" } as const;
        return { kind: "duplicate", state: record.state === "completed" ? "completed" : "processing", nextAllowedAt } as const;
      }
      if (nextAllowedAt > now) return { kind: "cooldown", nextAllowedAt } as const;
      transaction.create(requestRef, { version: 1, digest: input.digest, state: "processing", createdAt: now, completedAt: null, outcome: null });
      transaction.set(windowRef, { nextAllowedAt: now + DFE_INFLIGHT_LOCK_MS, updatedAt: now });
      return { kind: "claimed", requestDoc, cursorDoc, digest: input.digest } as const;
    }, { maxAttempts: 3 });
  }

  async complete(claim: Extract<DfeClaim, { kind: "claimed" }>, outcome: { status: string; lastNsu: string; documents: number }, nextAllowedAt: number, now: number): Promise<boolean> {
    const requestRef = this.db.doc(claim.requestDoc), windowRef = this.db.doc(claim.cursorDoc);
    return this.db.runTransaction(async transaction => {
      const snapshot = await transaction.get(requestRef), current = snapshot.data();
      if (!snapshot.exists || current?.digest !== claim.digest || current.state !== "processing") return false;
      transaction.update(requestRef, { state: "completed", completedAt: now, outcome: { status: outcome.status, lastNsu: outcome.lastNsu, documents: outcome.documents } });
      transaction.set(windowRef, { nextAllowedAt, updatedAt: now });
      return true;
    }, { maxAttempts: 3 });
  }
}
