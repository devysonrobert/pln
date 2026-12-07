import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { SEFAZ_COOLDOWN_MS, type SefazBridgeContext, type SefazStatusResult } from "../../../lib/fiscal-sefaz-types";
import { validateSefazStatusResult } from "../../../lib/fiscal-sefaz-protocol";

export type Claim =
  | { kind: "claimed"; documentId: string; digest: string }
  | { kind: "completed"; result: SefazStatusResult }
  | { kind: "processing"; createdAt: number }
  | { kind: "cooldown"; nextCheckAt: number }
  | { kind: "conflict" };
export interface ReplayStore {
  claim(context: SefazBridgeContext, requestId: string, digest: string, now: number): Promise<Claim>;
  complete(claim: Extract<Claim, { kind: "claimed" }>, result: SefazStatusResult, now: number): Promise<boolean>;
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const REQUESTS = "plnFiscalBridgeRequestsV1", COOLDOWNS = "plnFiscalBridgeCooldownsV1";

/** Only this server's IAM identity can read these collections. Never store the envelope or private material. */
export class FirestoreReplayStore implements ReplayStore {
  constructor(private readonly db: Pick<Firestore, "doc" | "runTransaction">) {}

  async claim(context: SefazBridgeContext, requestId: string, digest: string, now: number): Promise<Claim> {
    // The attempt is owner/site-bound; a CNPJ shares cooldown across owners and all service instances.
    const documentId = hash(JSON.stringify([context.siteId, context.ownerScope, requestId]));
    const requestRef = this.db.doc(`${REQUESTS}/${documentId}`);
    const cooldownRef = this.db.doc(`${COOLDOWNS}/${hash(context.companyCnpj)}`);
    return this.db.runTransaction(async transaction => {
      const previous = await transaction.get(requestRef);
      if (previous.exists) {
        const record = previous.data()!;
        if (record.digest !== digest) return { kind: "conflict" } as const;
        if (record.state === "completed") return { kind: "completed", result: validateSefazStatusResult(record.result) } as const;
        if (record.state !== "processing" || !Number.isSafeInteger(record.createdAt)) throw new Error("INVALID_REPLAY_STATE");
        return { kind: "processing", createdAt: record.createdAt as number } as const;
      }
      const cooldown = await transaction.get(cooldownRef);
      const nextCheckAt = cooldown.data()?.nextCheckAt;
      if (cooldown.exists && (!Number.isSafeInteger(nextCheckAt) || nextCheckAt < 0)) throw new Error("INVALID_COOLDOWN_STATE");
      if (nextCheckAt > now) return { kind: "cooldown", nextCheckAt: nextCheckAt as number } as const;
      transaction.create(requestRef, { version: 1, digest, state: "processing", createdAt: now, completedAt: null, result: null });
      transaction.set(cooldownRef, { nextCheckAt: now + SEFAZ_COOLDOWN_MS, updatedAt: now });
      return { kind: "claimed", documentId, digest } as const;
    }, { maxAttempts: 3 });
  }

  async complete(claim: Extract<Claim, { kind: "claimed" }>, result: SefazStatusResult, now: number): Promise<boolean> {
    const boundedResult = validateSefazStatusResult(result);
    const ref = this.db.doc(`${REQUESTS}/${claim.documentId}`);
    return this.db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref), current = snapshot.data();
      if (!snapshot.exists || current?.digest !== claim.digest) return false;
      if (current.state === "completed") {
        return JSON.stringify(validateSefazStatusResult(current.result)) === JSON.stringify(boundedResult);
      }
      if (current.state !== "processing") return false;
      transaction.update(ref, { state: "completed", result: boundedResult, completedAt: now });
      return true;
    }, { maxAttempts: 3 });
  }
}
