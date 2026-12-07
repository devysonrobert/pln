import { env } from "cloudflare:workers";
import { CatalogError } from "./catalog-auth";
import { getFiscalCompany } from "./fiscal-store";
import { fiscalActivationHash, fiscalActivationOwnerScope, isFiscalBridgeKey, loadFiscalActivationRecipient, openFiscalActivation, type FiscalActivationRecipient } from "./fiscal-activation-crypto";
import {
  FISCAL_ACTIVATION_PROJECT_ID, FISCAL_ACTIVATION_REGION, FISCAL_ACTIVATION_EXPECTED_URL, FISCAL_ACTIVATION_SITE_ID,
  type FiscalActivationCommand, type FiscalActivationWorkspace, type FiscalActivationSource,
} from "./fiscal-activation-types";

type ActivationRow = {
  ownerId: string; companyId: string; revision: number; envelopeJson: string; envelopeSha256: string;
  publicKeyFingerprintSha256: string; secretVersion: string; envelopeCreatedAt: string;
  writeToken: string; createdAt: string; updatedAt: string;
};
export type FiscalActivationConnector = { ready: boolean; reason: "ready" | "service_not_activated" | "invalid_configuration"; source: FiscalActivationSource; url: string; key: string };
const columns = "owner_id AS ownerId,company_id AS companyId,revision,envelope_json AS envelopeJson,envelope_sha256 AS envelopeSha256,public_key_fingerprint_sha256 AS publicKeyFingerprintSha256,secret_version AS secretVersion,envelope_created_at AS envelopeCreatedAt,write_token AS writeToken,created_at AS createdAt,updated_at AS updatedAt";
function db(): D1Database { if (!env.DB) throw new CatalogError("A configuração fiscal está temporariamente indisponível.", 503); return env.DB; }
const unavailable = (reason: FiscalActivationConnector["reason"], source: FiscalActivationSource = "none"): FiscalActivationConnector => ({ ready: false, reason, source, url: "", key: "" });
const conflict = () => new CatalogError("A empresa ou a ativação mudou. Atualize o painel antes de importar novamente.", 409);
const recipient = () => loadFiscalActivationRecipient(env.PLN_FISCAL_ACTIVATION_PRIVATE_KEY_V1, env.PLN_FISCAL_ACTIVATION_PUBLIC_KEY_V1);
async function record(owner: string): Promise<ActivationRow | null> { return db().prepare(`SELECT ${columns} FROM fiscal_connector_activations WHERE owner_id=?`).bind(owner).first<ActivationRow>(); }

/** Explicit infrastructure configuration always wins, including invalid/partial pairs. */
function environmentConnector(): FiscalActivationConnector | null {
  const url = env.PLN_FISCAL_BRIDGE_URL, key = env.PLN_FISCAL_BRIDGE_KEY_V1;
  if (url === undefined && key === undefined) return null;
  if (url !== FISCAL_ACTIVATION_EXPECTED_URL || !isFiscalBridgeKey(key) || key === env.PLN_FISCAL_VAULT_KEY_V1) return unavailable("invalid_configuration", "environment");
  return { ready: true, reason: "ready", source: "environment", url, key };
}
async function openRecord(owner: string, row: ActivationRow, keys: FiscalActivationRecipient): Promise<FiscalActivationConnector> {
  if (await fiscalActivationHash(row.envelopeJson) !== row.envelopeSha256) return unavailable("invalid_configuration", "encrypted_file");
  try {
    const opened = await openFiscalActivation(row.envelopeJson, keys, await fiscalActivationOwnerScope(owner), env.PLN_FISCAL_VAULT_KEY_V1);
    if (opened.envelope.publicKeyFingerprintSha256 !== row.publicKeyFingerprintSha256 || opened.envelope.secretVersion !== row.secretVersion || opened.envelope.createdAt !== row.envelopeCreatedAt) { opened.key = ""; return unavailable("invalid_configuration", "encrypted_file"); }
    return { ready: true, reason: "ready", source: "encrypted_file", url: FISCAL_ACTIVATION_EXPECTED_URL, key: opened.key };
  } catch { return unavailable("invalid_configuration", "encrypted_file"); }
}

/** Internal only. Callers authorize the owner's company before resolving secrets. */
export async function resolveFiscalActivationConnector(owner: string): Promise<FiscalActivationConnector> {
  const infrastructure = environmentConnector(); if (infrastructure) return infrastructure;
  const row = await record(owner); if (!row) return unavailable("service_not_activated");
  try { return await openRecord(owner, row, await recipient()); } catch { return unavailable("invalid_configuration", "encrypted_file"); }
}

export async function getFiscalActivationWorkspace(owner: string, companyId: unknown): Promise<FiscalActivationWorkspace> {
  // Company authorization must precede private-key import or envelope decryption.
  const company = await getFiscalCompany(owner, companyId), row = await record(owner), infrastructure = environmentConnector();
  const workspace: FiscalActivationWorkspace = {
    projectId: FISCAL_ACTIVATION_PROJECT_ID, region: FISCAL_ACTIVATION_REGION, available: false, configured: false,
    source: infrastructure ? "environment" : row ? "encrypted_file" : "none", revision: row?.revision ?? 0,
    publicKeyFingerprintSha256: null, updatedAt: row?.updatedAt ?? null,
    warning: "A importação de ativação ainda não está disponível neste ambiente.",
  };
  if (infrastructure) {
    workspace.configured = infrastructure.ready;
    workspace.warning = infrastructure.ready
      ? "Conector configurado pela infraestrutura. O teste com a SEFAZ é uma etapa separada."
      : "A configuração do conector na infraestrutura precisa ser corrigida antes da ativação.";
    infrastructure.key = "";
    return workspace;
  }
  let keys: FiscalActivationRecipient;
  try { keys = await recipient(); } catch { return workspace; }
  workspace.available = company.active && company.state === "SP";
  workspace.publicKeyFingerprintSha256 = keys.publicKeyFingerprintSha256;
  const connection = row ? await openRecord(owner, row, keys) : null;
  workspace.configured = connection?.ready ?? false;
  if (connection) connection.key = "";
  workspace.warning = !company.active ? "Reative a empresa antes de importar a ativação."
    : company.state !== "SP" ? "Esta etapa de homologação está disponível para empresas de São Paulo."
    : workspace.configured ? "Ativação salva. Consulte o status da SEFAZ em homologação para testar a conexão."
    : row ? "A ativação salva não foi validada. Um arquivo de outra preparação é inválido; gere outro com o pacote atual, reaproveitando o segredo do Google."
    : "Importe o arquivo gerado pelo pacote atual. Um arquivo de outra preparação não será aceito. Esta etapa não consulta a SEFAZ.";
  return workspace;
}

/** Package endpoint receives only the durable public recipient, never private material. */
export async function getFiscalActivationPublicRecipient(owner: string, companyId: unknown): Promise<{ publicKeyPem: string; publicKeyFingerprintSha256: string; siteId: string; ownerScope: string }> {
  const company = await getFiscalCompany(owner, companyId);
  if (!company.active || company.state !== "SP") throw new CatalogError("Selecione uma empresa ativa de São Paulo para preparar a conexão.", 409);
  if (environmentConnector()) throw new CatalogError("A configuração da infraestrutura tem prioridade. Confira o estado do conector antes de preparar outro pacote.", 409);
  const keys = await recipient();
  return { publicKeyPem: keys.publicKeyPem, publicKeyFingerprintSha256: keys.publicKeyFingerprintSha256, siteId: FISCAL_ACTIVATION_SITE_ID, ownerScope: await fiscalActivationOwnerScope(owner) };
}

function command(raw: unknown): FiscalActivationCommand {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CatalogError("Envie os dados de ativação pelo painel fiscal.");
  const fields = ["action", "companyId", "expectedCompanyRevision", "expectedActivationRevision", "activation"], input = raw as Record<string, unknown>;
  const prototype = Object.getPrototypeOf(input);
  if ((prototype !== Object.prototype && prototype !== null) || Object.keys(input).length !== fields.length || Object.keys(input).some(key => !fields.includes(key) || !("value" in Object.getOwnPropertyDescriptor(input, key)!))) throw new CatalogError("O envio de ativação contém campos não permitidos.");
  if (input.action !== "activate" || typeof input.companyId !== "string" || !input.companyId.length || input.companyId.length > 128 || input.companyId !== input.companyId.trim() || /[\u0000-\u001f\u007f]/.test(input.companyId)) throw new CatalogError("Informe a empresa para esta ativação.");
  if (typeof input.expectedCompanyRevision !== "number" || !Number.isSafeInteger(input.expectedCompanyRevision) || input.expectedCompanyRevision < 1 || input.expectedCompanyRevision >= Number.MAX_SAFE_INTEGER || typeof input.expectedActivationRevision !== "number" || !Number.isSafeInteger(input.expectedActivationRevision) || input.expectedActivationRevision < 0 || input.expectedActivationRevision >= Number.MAX_SAFE_INTEGER) throw new CatalogError("Atualize a empresa e a ativação antes de continuar.");
  if (!input.activation || typeof input.activation !== "object" || Array.isArray(input.activation)) throw new CatalogError("Selecione o arquivo JSON de ativação gerado pelo pacote atual.");
  return input as unknown as FiscalActivationCommand;
}

export async function activateFiscalConnector(owner: string, raw: unknown): Promise<FiscalActivationWorkspace> {
  const input = command(raw), company = await getFiscalCompany(owner, input.companyId);
  if (!company.active || company.state !== "SP") throw new CatalogError("Selecione uma empresa ativa de São Paulo para ativar a homologação.", 409);
  if (company.revision !== input.expectedCompanyRevision) throw conflict();
  if (environmentConnector()) throw new CatalogError("A configuração da infraestrutura tem prioridade. A ativação por arquivo não substitui essa configuração.", 409);
  const current = await record(owner);
  if ((current?.revision ?? 0) !== input.expectedActivationRevision) throw conflict();
  const opened = await openFiscalActivation(input.activation, await recipient(), await fiscalActivationOwnerScope(owner), env.PLN_FISCAL_VAULT_KEY_V1);
  opened.key = ""; // Only ciphertext is persisted. JavaScript strings cannot be reliably zeroed.
  if (current && /^[1-9][0-9]{0,19}$/.test(current.secretVersion) && BigInt(opened.envelope.secretVersion) < BigInt(current.secretVersion)) throw new CatalogError("Este arquivo usa uma versão anterior do segredo. Gere novamente com o pacote atual, sem rotacionar o segredo.", 409);
  const envelopeJson = JSON.stringify(opened.envelope), envelopeSha256 = await fiscalActivationHash(envelopeJson);
  if (current?.envelopeSha256 === envelopeSha256 && current.envelopeJson === envelopeJson) return getFiscalActivationWorkspace(owner, company.id);
  const now = new Date().toISOString(), token = crypto.randomUUID(), nextRevision = input.expectedActivationRevision + 1;
  let written = false;
  try {
    const gate = "SELECT 1 FROM fiscal_companies WHERE owner_id=? AND id=? AND revision=? AND active=1 AND state='SP'";
    const metadata = [opened.envelope.publicKeyFingerprintSha256, opened.envelope.secretVersion, opened.envelope.createdAt];
    if (!current) {
      const values = [owner, company.id, nextRevision, envelopeJson, envelopeSha256, ...metadata, token, now, now];
      const result = await db().prepare(`INSERT INTO fiscal_connector_activations(owner_id,company_id,revision,envelope_json,envelope_sha256,public_key_fingerprint_sha256,secret_version,envelope_created_at,write_token,created_at,updated_at)
        SELECT ${values.map(() => "?").join(",")} WHERE EXISTS(${gate}) ON CONFLICT(owner_id) DO NOTHING`)
        .bind(...values, owner, company.id, input.expectedCompanyRevision).run();
      written = result.meta.changes === 1;
    } else {
      const result = await db().prepare(`UPDATE fiscal_connector_activations SET company_id=?,revision=?,envelope_json=?,envelope_sha256=?,public_key_fingerprint_sha256=?,secret_version=?,envelope_created_at=?,write_token=?,updated_at=?
        WHERE owner_id=? AND revision=? AND EXISTS(${gate})`)
        .bind(company.id, nextRevision, envelopeJson, envelopeSha256, ...metadata, token, now, owner, input.expectedActivationRevision, owner, company.id, input.expectedCompanyRevision).run();
      written = result.meta.changes === 1;
    }
  } catch {
    const saved = await record(owner);
    if (saved?.writeToken !== token || saved.revision !== nextRevision) throw new CatalogError("Não foi possível confirmar a ativação. Atualize o painel antes de repetir a importação.", 503);
    written = true;
  }
  if (!written) throw conflict();
  return getFiscalActivationWorkspace(owner, company.id);
}
