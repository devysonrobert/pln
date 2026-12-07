import { spawnSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PROJECT_ID, SITE_ID, REGION, FUNCTION_NAME, SECRET_NAME, EXPECTED_URL, sealActivation, provisionPublicKey, validateBridgeKey } from "./activation.mjs";

const BASE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_ACCOUNT = `pln-sefaz-runtime@${PROJECT_ID}.iam.gserviceaccount.com`;
const MEMBER = `serviceAccount:${RUNTIME_ACCOUNT}`;
const DATABASE_EXPRESSION = `resource.name=="projects/${PROJECT_ID}/databases/(default)"`;
const DATABASE_CONDITION = `expression=${DATABASE_EXPRESSION},title=pln-sefaz-default-db,description=Somente o banco default da PLN`;
const APIS = ["cloudfunctions.googleapis.com", "cloudbuild.googleapis.com", "artifactregistry.googleapis.com", "run.googleapis.com", "firestore.googleapis.com", "secretmanager.googleapis.com", "iam.googleapis.com", "storage.googleapis.com"];
const progress = message => process.stdout.write(`${message}\n`);

// No subprocess output is forwarded. In particular, Secret Manager stdout must
// remain an in-memory Buffer, never terminal output, command arguments or files.
export function execute(command, args, { input, timeout = 120_000, allowNotFound = false, allowCleanupPending = false, json = false, cwd = BASE, runner = spawnSync } = {}) {
  const env = { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: "1", CLOUDSDK_CORE_LOG_HTTP: "false", CLOUDSDK_CORE_DISABLE_FILE_LOGGING: "true" };
  delete env.DEBUG; delete env.NODE_DEBUG; delete env.CLOUDSDK_CORE_LOG_FILE;
  const result = runner(command, args, { cwd, input, encoding: "buffer", maxBuffer: 8 * 1024 * 1024, timeout, env, shell: false, windowsHide: true });
  if (result.error || result.status !== 0) {
    const diagnostic = Buffer.concat([Buffer.from(result.stdout ?? ""), Buffer.from("\n"), Buffer.from(result.stderr ?? "")]).toString("utf8");
    if (allowNotFound && !result.error && /\bNOT_FOUND\b/.test(diagnostic)) return null;
    const cleanupDiagnostic = `Functions successfully deployed but could not set up cleanup policy in location ${REGION}. Pass the --force option to automatically set up a cleanup policy or run 'firebase functions:artifacts:setpolicy' to manually set up a cleanup policy.`;
    const cleanDiagnostic = diagnostic.replace(/\u001b\[[0-9;]*m/g, "");
    if (allowCleanupPending && command === "npx" && !result.error && cleanDiagnostic.includes(cleanupDiagnostic) && !/Error deploying function|Functions deploy had errors|Deployment had errors|Failed to (?:create|update) function/i.test(cleanDiagnostic)) return { cleanupPending: true };
    const code = /\b(PERMISSION_DENIED|UNAUTHENTICATED|RESOURCE_EXHAUSTED|ALREADY_EXISTS|NOT_FOUND|FAILED_PRECONDITION|DEADLINE_EXCEEDED)\b/.exec(diagnostic)?.[1] ?? (result.error?.code === "ENOENT" ? "TOOL_NOT_FOUND" : result.error?.code === "ETIMEDOUT" ? "TIMEOUT" : "COMMAND_FAILED");
    throw new Error(`Falha em ${command} (${code}). Nenhuma saída privada foi exibida. Confira no console as permissões e o estado desta etapa antes de executar novamente.`);
  }
  const output = Buffer.from(result.stdout ?? "");
  if (Buffer.isBuffer(result.stdout)) result.stdout.fill(0);
  if (Buffer.isBuffer(result.stderr)) result.stderr.fill(0);
  if (!json) return output;
  try { return JSON.parse(output.toString("utf8")); }
  catch { throw new Error(`Resposta de ${command} não reconhecida; a operação foi interrompida.`); }
  finally { output.fill(0); }
}

const gcloud = (args, options = {}) => execute("gcloud", [...args, `--project=${PROJECT_ID}`, "--quiet", "--format=json"], { json: true, ...options });

export function readSecretVersion(version, runner) {
  if (!/^[1-9][0-9]*$/.test(version)) throw new Error("Versão do segredo inválida.");
  const encoded = execute("gcloud", ["secrets", "versions", "access", version, `--secret=${SECRET_NAME}`, `--project=${PROJECT_ID}`, "--quiet", "--format=get(payload.data)"], { runner });
  try {
    const text = encoded.toString("ascii").replace(/[\r\n]+$/, ""), normalized = text.replace(/_/g, "/").replace(/-/g, "+");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized) || normalized.length % 4 || normalized.length > 256) throw new Error("Formato de acesso ao segredo não reconhecido; nenhum valor foi exibido.");
    const raw = Buffer.from(normalized, "base64");
    if (raw.toString("base64") !== normalized) { raw.fill(0); throw new Error("Formato de acesso ao segredo inválido."); }
    return raw;
  } finally { encoded.fill(0); }
}

export function assertDatabase(database) {
  if (database?.name !== `projects/${PROJECT_ID}/databases/(default)` || database.locationId !== REGION || database.type !== "FIRESTORE_NATIVE" || database.databaseEdition !== "STANDARD") {
    throw new Error("O banco (default) deve existir como Standard, Native e southamerica-east1. Nenhum banco será criado, movido ou substituído por este pacote.");
  }
}

export function assertRuntimeProjectBindings(policy) {
  for (const binding of policy?.bindings ?? []) {
    if (!binding.members?.includes(MEMBER)) continue;
    if (binding.role !== "roles/datastore.user" || binding.condition?.expression !== DATABASE_EXPRESSION || binding.condition?.title !== "pln-sefaz-default-db") throw new Error("A conta dedicada já possui acesso de projeto diferente do banco restrito previsto. Revise o IAM antes de continuar; nenhuma permissão foi removida automaticamente.");
  }
}

export function verifyDeployment(deployed, version, bundleHash) {
  const service = deployed?.serviceConfig;
  if (deployed?.state !== "ACTIVE" || deployed.environment !== "GEN_2" || deployed.buildConfig?.runtime !== "nodejs22" || service?.serviceAccountEmail !== RUNTIME_ACCOUNT || service.environmentVariables?.PLN_FISCAL_BOOTSTRAP_BUNDLE_SHA256 !== bundleHash) throw new Error("A configuração publicada ou o hash do código não corresponde ao pacote. Nenhum arquivo de ativação foi criado.");
  const limits = { maxInstanceCount: 2, minInstanceCount: 0, timeoutSeconds: 60, maxInstanceRequestConcurrency: 4 };
  for (const [field, expected] of Object.entries(limits)) if (service[field] !== undefined && Number(service[field]) !== expected) throw new Error(`A função publicada possui ${field} diferente do limite previsto.`);
  if (service.availableMemory !== undefined && service.availableMemory !== "512Mi") throw new Error("A memória publicada não corresponde aos 512 MiB previstos.");
  if (service.availableCpu !== undefined && String(service.availableCpu) !== "1") throw new Error("A CPU publicada não corresponde à configuração prevista.");
  const boundSecret = service.secretEnvironmentVariables?.find(item => item.key === SECRET_NAME && item.secret === SECRET_NAME);
  if (!boundSecret || String(boundSecret.version) !== version) throw new Error("A função não aponta para a versão do segredo conferida. Execute novamente após verificar a implantação.");
}

export function secretVersionNumber(value) {
  const prefix = `projects/`;
  if (typeof value?.name !== "string" || !value.name.startsWith(prefix) || !value.name.includes(`/secrets/${SECRET_NAME}/versions/`) || value.state !== "ENABLED") throw new Error("A versão atual do segredo não está disponível. O segredo não foi substituído.");
  const version = /\/versions\/([1-9][0-9]*)$/.exec(value.name)?.[1];
  if (!version) throw new Error("Identificador de versão do segredo inválido.");
  return version;
}

async function verifyPackage() {
  const manifest = JSON.parse(await fs.readFile(path.join(BASE, "manifest.json"), "utf8"));
  if (manifest.schema !== "pln-sefaz-package-v1" || manifest.projectId !== PROJECT_ID || !Array.isArray(manifest.files)) throw new Error("Manifesto do pacote inválido.");
  if (manifest.siteId !== SITE_ID || !/^[a-f0-9]{64}$/.test(manifest.ownerScope ?? "")) throw new Error("Este pacote não possui o contexto atual da ativação. Baixe um novo pacote pela tela Conexão SEFAZ do ERP.");
  if (manifest.sourceCommit !== null && !/^[a-f0-9]{40}$/.test(manifest.sourceCommit ?? "")) throw new Error("Identificação de origem do pacote inválida.");
  for (const item of manifest.files) {
    if (typeof item.path !== "string" || path.isAbsolute(item.path) || item.path.split("/").some(part => part === ".." || part === "") || !/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error("Manifesto contém um caminho inválido.");
    const resolved = path.join(BASE, item.path), stat = await fs.lstat(resolved);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Arquivo do pacote inválido.");
    const hash = createHash("sha256").update(await fs.readFile(resolved)).digest("hex");
    if (hash !== item.sha256) throw new Error(`Integridade do arquivo ${item.path} não confirmada. Baixe novamente o pacote.`);
  }
  const publicPem = await fs.readFile(path.join(BASE, "provisionamento-public.pem"));
  const pub = provisionPublicKey(publicPem);
  if (pub.fingerprint !== manifest.publicKeyFingerprintSha256) throw new Error("A chave pública não corresponde ao pacote.");
  return { manifest, publicPem };
}

export async function main() {
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error("Execute com Node.js 22 ou mais recente no Cloud Shell.");
  const { manifest, publicPem } = await verifyPackage();
  progress("1/7 — Conferindo o projeto PLN ERP - SP e o banco já criado.");
  const accounts = gcloud(["auth", "list", "--filter=status:ACTIVE"]);
  if (!Array.isArray(accounts) || accounts.length !== 1 || !accounts[0].account) throw new Error("Autorize o Cloud Shell com a conta responsável pelo projeto e execute novamente.");
  const project = gcloud(["projects", "describe", PROJECT_ID]);
  if (project.projectId !== PROJECT_ID || project.lifecycleState !== "ACTIVE") throw new Error("O projeto esperado não está ativo.");
  const billing = gcloud(["billing", "projects", "describe", PROJECT_ID]);
  if (billing.billingEnabled !== true) throw new Error("A cobrança do projeto ainda não está ativa. Nenhum recurso foi provisionado.");
  assertDatabase(gcloud(["firestore", "databases", "describe", "--database=(default)"]));

  progress("2/7 — Habilitando somente os serviços necessários à implantação.");
  gcloud(["services", "enable", ...APIS], { timeout: 300_000, json: false });
  const buildIdentity = gcloud(["builds", "get-default-service-account", `--region=${REGION}`]);
  const buildIdentityValue = typeof buildIdentity === "string" ? buildIdentity : buildIdentity?.serviceAccountEmail;
  const buildAccount = typeof buildIdentityValue === "string" ? buildIdentityValue.split("/").at(-1) : "";
  if (!/^[a-z0-9][a-z0-9._-]*@[a-z0-9.-]+\.gserviceaccount\.com$/.test(buildAccount)) throw new Error("Não foi possível identificar uma conta de build padrão. Configure a identidade de build no Google Cloud e execute novamente; nenhum papel adicional foi concedido.");
  progress(`Conta de build detectada: ${buildAccount}. As permissões dessa conta não serão ampliadas pelo pacote.`);

  progress("3/7 — Preparando a conta de execução e o acesso ao banco (default).");
  let account = gcloud(["iam", "service-accounts", "describe", RUNTIME_ACCOUNT], { allowNotFound: true });
  if (!account) {
    gcloud(["iam", "service-accounts", "create", "pln-sefaz-runtime", "--display-name=PLN SEFAZ homologacao runtime"], { json: false });
    account = gcloud(["iam", "service-accounts", "describe", RUNTIME_ACCOUNT]);
  }
  if (account.email !== RUNTIME_ACCOUNT || account.disabled === true) throw new Error("A conta de execução dedicada está indisponível.");
  const policy = gcloud(["projects", "get-iam-policy", PROJECT_ID]);
  assertRuntimeProjectBindings(policy);
  gcloud(["projects", "add-iam-policy-binding", PROJECT_ID, `--member=${MEMBER}`, "--role=roles/datastore.user", `--condition=${DATABASE_CONDITION}`], { json: false });

  progress("4/7 — Preparando o segredo exclusivo da ponte, sem exibir seu valor.");
  const existingSecret = gcloud(["secrets", "describe", SECRET_NAME], { allowNotFound: true });
  if (!existingSecret) {
    const entropy = randomBytes(32), encoded = Buffer.from(entropy.toString("base64"), "ascii");
    entropy.fill(0);
    try { gcloud(["secrets", "create", SECRET_NAME, "--replication-policy=user-managed", `--locations=${REGION}`, "--data-file=-"], { input: encoded, json: false }); }
    finally { encoded.fill(0); }
  }
  const version = secretVersionNumber(gcloud(["secrets", "versions", "describe", "latest", `--secret=${SECRET_NAME}`]));
  const secretBytes = readSecretVersion(version);
  try { validateBridgeKey(secretBytes); } finally { secretBytes.fill(0); }
  const secretPolicy = gcloud(["secrets", "get-iam-policy", SECRET_NAME]);
  if ((secretPolicy.bindings ?? []).some(binding => binding.members?.includes(MEMBER) && binding.role !== "roles/secretmanager.secretAccessor")) throw new Error("A conta dedicada possui papel adicional no segredo. Revise o acesso antes de continuar; nenhuma permissão foi removida.");
  gcloud(["secrets", "add-iam-policy-binding", SECRET_NAME, `--member=${MEMBER}`, "--role=roles/secretmanager.secretAccessor"], { json: false });

  progress("5/7 — Instalando dependências fixadas e publicando somente a função de homologação.");
  const bundleHash = manifest.files.find(file => file.path === "lib/index.cjs")?.sha256;
  if (!/^[a-f0-9]{64}$/.test(bundleHash ?? "")) throw new Error("O manifesto não identifica o código da função.");
  await fs.writeFile(path.join(BASE, `.env.${PROJECT_ID}`), `PLN_FISCAL_SERVICE_ACCOUNT=${RUNTIME_ACCOUNT}\nPLN_FISCAL_BOOTSTRAP_BUNDLE_SHA256=${bundleHash}\n`, { mode: 0o600 });
  execute("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { timeout: 300_000 });
  // firebase-tools is pinned in the package manifest; no login tokens or JSON keys.
  const deploymentResult = execute("npx", ["--yes", `firebase-tools@${manifest.firebaseCliVersion}`, "deploy", "--project", PROJECT_ID, "--only", "functions:pln-sefaz-bridge", "--non-interactive"], { timeout: 1_200_000, allowCleanupPending: true });
  const artifactsCleanupPending = deploymentResult.cleanupPending === true;
  if (artifactsCleanupPending) progress("Limpeza de artefatos pendente: nenhuma política regional foi alterada. A função ainda será conferida antes de gerar a ativação.");

  progress("6/7 — Conferindo a função publicada e a versão do segredo.");
  const deployed = gcloud(["functions", "describe", FUNCTION_NAME, "--gen2", `--region=${REGION}`]);
  verifyDeployment(deployed, version, bundleHash);
  const latestVersion = secretVersionNumber(gcloud(["secrets", "versions", "describe", "latest", `--secret=${SECRET_NAME}`]));
  if (latestVersion !== version) throw new Error("O segredo mudou durante a implantação. Nenhum arquivo de ativação foi criado; execute novamente.");

  progress("7/7 — Criando o arquivo de ativação cifrado para concluir a conexão com o ERP.");
  const bridgeKey = readSecretVersion(version);
  let activation;
  try { activation = sealActivation(bridgeKey, publicPem, version, undefined, manifest.ownerScope); } finally { bridgeKey.fill(0); }
  await fs.writeFile(path.join(BASE, "ativacao-pln.enc.json"), `${JSON.stringify(activation, null, 2)}\n`, { mode: 0o600 });
  const report = { schema: "pln-sefaz-deployment-report-v1", siteId: SITE_ID, ownerScope: manifest.ownerScope, projectId: PROJECT_ID, region: REGION, functionName: FUNCTION_NAME, expectedUrl: EXPECTED_URL, sourceCommit: manifest.sourceCommit, bundleSha256: bundleHash, deployedState: deployed.state, serviceAccount: RUNTIME_ACCOUNT, buildServiceAccount: buildAccount, secretVersion: version, artifactsCleanupPending, verifiedAt: new Date().toISOString(), sefazStatusVerified: false, sitesConfigurationPending: true };
  await fs.writeFile(path.join(BASE, "implantacao-pln.json"), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  progress("Implantação Google conferida. A SEFAZ ainda não foi consultada e a configuração do ERP continua pendente.");
  progress("Baixe ativacao-pln.enc.json pelo menu do Cloud Shell. No ERP, abra Fiscal > Empresas e certificados > Conexão SEFAZ e clique Importar ativação.");
  progress("Guarde implantacao-pln.json para consulta. Não é necessário enviar a ativação ao chat.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : "A preparação foi interrompida."}\n`); process.exitCode = 1; });
}
