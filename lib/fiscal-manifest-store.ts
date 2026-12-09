import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { FISCAL_ACTIVATION_EXPECTED_URL } from "./fiscal-activation-types";
import { MANIFEST_OPERATION, sealManifestRequest, signCofreRelay, verifyCofreRelay } from "./fiscal-cofre-relay";
import { prepare, sealWithA1 } from "./fiscal-dfe-store";
import { CIENCIA_CONSENTS, type DfeEnvironment, type ManifestRunResult, type ManifestSummary } from "./fiscal-dfe-types";
import { CIENCIA_EVENT, MANIFEST_BATCH_LIMIT, type CienciaOutcome } from "./fiscal-manifest-protocol";
import { readBounded } from "./fiscal-sefaz-store";

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
/** A 'sending' row older than this lost its answer (Worker restart, timeout) and may be sent again; SEFAZ answers 573 if it was registered. */
const STALE_MS = 10 * 60 * 1000;
function db(): D1Database { if (!env.DB) throw new CatalogError("O Cofre está temporariamente indisponível.", 503); return env.DB; }

/**
 * Notes that still need the ciência: authorized summaries (resNFe, cSitNFe 1) with no complete XML yet,
 * and no event registered or definitively rejected. 'unknown' and stale 'sending' are sent again.
 */
const PENDING = `FROM fiscal_dfe_documents d WHERE d.owner_id=?1 AND d.company_id=?2 AND d.environment=?3 AND d.schema='resNFe' AND d.situation='1' AND d.nf_key<>''
  AND NOT EXISTS (SELECT 1 FROM fiscal_dfe_documents p WHERE p.owner_id=d.owner_id AND p.company_id=d.company_id AND p.environment=d.environment AND p.nf_key=d.nf_key AND p.schema='procNFe')
  AND NOT EXISTS (SELECT 1 FROM fiscal_dfe_manifestations m WHERE m.owner_id=d.owner_id AND m.company_id=d.company_id AND m.environment=d.environment AND m.nf_key=d.nf_key
    AND m.event_type='${CIENCIA_EVENT}' AND (m.state IN ('registered','rejected') OR (m.state='sending' AND m.updated_at>=?4)))`;

export async function getManifestSummary(owner: string, companyId: string, environment: DfeEnvironment): Promise<ManifestSummary> {
  const cutoff = new Date(Date.now() - STALE_MS).toISOString();
  const [pending, states] = await Promise.all([
    db().prepare(`SELECT COUNT(DISTINCT d.nf_key) AS n ${PENDING}`).bind(owner, companyId, environment, cutoff).first<{ n: number }>(),
    db().prepare("SELECT state, COUNT(*) AS n FROM fiscal_dfe_manifestations WHERE owner_id=? AND company_id=? AND environment=? GROUP BY state").bind(owner, companyId, environment).all<{ state: string; n: number }>(),
  ]);
  const count = (state: string) => states.results.find(row => row.state === state)?.n ?? 0;
  return { pending: pending?.n ?? 0, registered: count("registered"), rejected: count("rejected"), unknown: count("unknown") };
}

/**
 * Sends the ciência for up to 20 pending notes of one company. Rows are reserved ('sending') in D1 before the bridge is
 * called; each event's answer is stored with cStat, protocol and time. The full XML then arrives in a later distNSU batch.
 */
export async function runCiencia(owner: string, companyId: string, requestId: string, consent: string, environment: DfeEnvironment): Promise<ManifestRunResult> {
  if (consent !== CIENCIA_CONSENTS[environment]) throw new CatalogError("Confirme o registro da ciência da operação na SEFAZ.");
  if (!uuid.test(requestId)) throw new CatalogError("Identificador de envio inválido.");
  const prepared = await prepare(owner, companyId);
  if (prepared.block || !prepared.connection) throw new CatalogError(prepared.block === "COMPANY_INACTIVE" ? "A ciência exige uma empresa ativa de São Paulo." : prepared.block === "CERTIFICATE_UNAVAILABLE" ? "Confira o A1 vigente no cadastro desta empresa." : "A ponte fiscal ainda não está ativada.", 409);
  const { connection } = prepared;
  const now = new Date().toISOString(), cutoff = new Date(Date.now() - STALE_MS).toISOString();
  const empty = (message: string): ManifestRunResult => ({ requestId, state: "nothing_to_send", message, status: null, sent: 0, registered: 0, rejected: 0, unknown: 0, pending: 0 });
  try {
    const candidates = await db().prepare(`SELECT DISTINCT d.nf_key AS key, MAX(d.issued_at) AS issuedAt ${PENDING} GROUP BY d.nf_key ORDER BY issuedAt DESC LIMIT ${MANIFEST_BATCH_LIMIT}`)
      .bind(owner, companyId, environment, cutoff).all<{ key: string }>();
    if (!candidates.results.length) return empty("Nenhuma nota aguardando ciência.");
    // Reserve: a new row, or take over an 'unknown' / stale 'sending' one. Only rows now owned by this requestId are sent.
    await db().batch(candidates.results.map(row => db().prepare(`INSERT INTO fiscal_dfe_manifestations (owner_id,company_id,environment,nf_key,event_type,state,request_id,attempts,created_at,updated_at)
        VALUES (?,?,?,?,?,'sending',?,1,?,?) ON CONFLICT(owner_id,company_id,environment,nf_key,event_type) DO UPDATE SET state='sending', request_id=excluded.request_id, attempts=attempts+1, updated_at=excluded.updated_at
        WHERE fiscal_dfe_manifestations.state='unknown' OR (fiscal_dfe_manifestations.state='sending' AND fiscal_dfe_manifestations.updated_at<?)`)
      .bind(owner, companyId, environment, row.key, CIENCIA_EVENT, requestId, now, now, cutoff)));
    const reserved = (await db().prepare("SELECT nf_key AS key FROM fiscal_dfe_manifestations WHERE owner_id=? AND company_id=? AND environment=? AND request_id=? AND state='sending'")
      .bind(owner, companyId, environment, requestId).all<{ key: string }>()).results.map(row => row.key);
    if (!reserved.length) return empty("Outro envio já reservou estas notas. Atualize a lista.");
    const settle = async (outcomes: Map<string, CienciaOutcome>, fallback: "unknown", message: string, status: string | null, state: ManifestRunResult["state"]): Promise<ManifestRunResult> => {
      const at = new Date().toISOString();
      await db().batch(reserved.map(key => {
        const outcome = outcomes.get(key);
        return db().prepare("UPDATE fiscal_dfe_manifestations SET state=?, status=?, message=?, protocol=?, registered_at=?, updated_at=? WHERE owner_id=? AND company_id=? AND environment=? AND nf_key=? AND event_type=? AND request_id=? AND state='sending'")
          .bind(outcome?.state ?? fallback, outcome?.status ?? status, (outcome?.reason ?? message).slice(0, 255), outcome?.protocol || null, outcome?.registeredAt || null, at, owner, companyId, environment, key, CIENCIA_EVENT, requestId);
      }));
      const values = [...outcomes.values()], summary = await getManifestSummary(owner, companyId, environment);
      return { requestId, state, message, status, sent: reserved.length, registered: values.filter(v => v.state === "registered").length, rejected: values.filter(v => v.state === "rejected").length,
        unknown: reserved.length - values.length, pending: summary.pending };
    };
    let envelope: string;
    try { envelope = await sealWithA1(owner, prepared, (context, secret) => sealManifestRequest(context, environment, requestId, secret, connection.key)); }
    catch {
      // Nothing left the Worker: release the reservation so the notes stay pending.
      await db().prepare("DELETE FROM fiscal_dfe_manifestations WHERE owner_id=? AND company_id=? AND environment=? AND request_id=? AND state='sending' AND attempts=1").bind(owner, companyId, environment, requestId).run();
      await db().prepare("UPDATE fiscal_dfe_manifestations SET state='unknown', updated_at=? WHERE owner_id=? AND company_id=? AND environment=? AND request_id=? AND state='sending'").bind(now, owner, companyId, environment, requestId).run();
      throw new CatalogError("O Cofre não conseguiu abrir o A1 vinculado para assinar a ciência.", 409);
    }
    const batchId = String(Date.now()).slice(-15);
    const body = JSON.stringify({ operation: MANIFEST_OPERATION, environment, batchId, keys: reserved, envelope }), time = String(Date.now());
    let text: string;
    try {
      const response = await fetch(FISCAL_ACTIVATION_EXPECTED_URL + "/cofre-manifest", { method: "POST", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(55_000),
        headers: { "Content-Type": "application/json", "X-PLN-Time": time, "X-PLN-Proof": await signCofreRelay(connection.key, body, time) }, body });
      if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) { await response.body?.cancel().catch(() => {}); throw new Error("bridge"); }
      text = new TextDecoder("utf-8", { fatal: true }).decode(await readBounded(response.body, 256 * 1024));
      if (!await verifyCofreRelay(connection.key, text, response.headers.get("x-pln-time") || "", response.headers.get("x-pln-proof") || "")) throw new Error("bridge");
    } catch {
      return settle(new Map(), "unknown", "A ponte não confirmou o envio. As notas ficam como incertas e podem ser enviadas de novo; um evento já registrado volta como duplicidade.", null, "unconfirmed");
    }
    const result = JSON.parse(text) as { operation?: unknown; environment?: unknown; outcome?: unknown; message?: unknown; status?: unknown; events?: unknown };
    const events = Array.isArray(result.events) ? result.events as CienciaOutcome[] : [];
    const valid = result.operation === MANIFEST_OPERATION && result.environment === environment && typeof result.outcome === "string" && typeof result.message === "string" &&
      events.length <= MANIFEST_BATCH_LIMIT && events.every(e => e && typeof e.key === "string" && reserved.includes(e.key) && /^\d{3}$/.test(e.status) && (e.state === "registered" || e.state === "rejected"));
    if (!valid) return settle(new Map(), "unknown", "Resposta da ponte fora do contrato. As notas ficam como incertas.", null, "unconfirmed");
    const outcomes = new Map(events.map(e => [e.key, e]));
    const state: ManifestRunResult["state"] = result.outcome === "completed" ? "completed" : result.outcome === "transport_error" ? "unconfirmed" : "not_sent";
    return settle(outcomes, "unknown", result.message as string, typeof result.status === "string" ? result.status : null, state);
  } finally {
    connection.key = "";
  }
}
