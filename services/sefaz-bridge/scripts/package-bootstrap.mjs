import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { provisionPublicKey, PROJECT_ID, SITE_ID } from "./bootstrap/activation.mjs";

const SERVICE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY = path.resolve(SERVICE, "../..");
export const FIREBASE_CLI_VERSION = "15.37.0";
const crcTable = Array.from({ length: 256 }, (_, i) => { for (let n = 0; n < 8; n++) i = (i & 1) ? 0xedb88320 ^ (i >>> 1) : i >>> 1; return i >>> 0; });
function crc32(bytes) { let value = 0xffffffff; for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8); return (value ^ 0xffffffff) >>> 0; }

// Small, deterministic, non-ZIP64 archive. Inputs are a fixed allowlist, never a
// recursive checkout archive that could include certificates, tokens or .env.
export function zipFiles(files) {
  const locals = [], central = []; let offset = 0;
  for (const file of files) {
    const name = Buffer.from(`pln-sefaz-bootstrap/${file.name}`, "utf8"), body = Buffer.from(file.bytes), compressed = deflateRawSync(body), crc = crc32(body);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(8, 8); local.writeUInt16LE(33, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, compressed);
    const directory = Buffer.alloc(46); directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(0x0314, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x800, 8); directory.writeUInt16LE(8, 10); directory.writeUInt16LE(33, 14); directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(compressed.length, 20); directory.writeUInt32LE(body.length, 24); directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(((file.executable ? 0o100755 : 0o100644) << 16) >>> 0, 38); directory.writeUInt32LE(offset, 42);
    central.push(directory, name); offset += local.length + name.length + compressed.length;
  }
  const centralBuffer = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

export async function readPublicBootstrapFiles() {
  const files = [];
  const add = (name, bytes, executable = false) => files.push({ name, bytes: Buffer.from(bytes), executable });
  const read = async name => {
    const location = path.join(SERVICE, name), stat = await fs.lstat(location);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Arquivo regular obrigatório: ${name}`);
    return fs.readFile(location);
  };
  const bundle = await read("lib/index.cjs");
  if (bundle.length < 1000 || bundle.length > 8 * 1024 * 1024) throw new Error("Execute o build do serviço antes de empacotar.");
  const packageJson = await read("package.json"), lock = await read("package-lock.json");
  const pkg = JSON.parse(packageJson), locked = JSON.parse(lock);
  if (pkg.main !== "lib/index.cjs" || pkg.engines?.node !== "22" || pkg.scripts?.["gcp-build"] !== "") throw new Error("Contrato de runtime do pacote inesperado.");
  for (const [name, version] of Object.entries(pkg.dependencies ?? {})) if (!/^\d+\.\d+\.\d+$/.test(version) || locked.packages?.[""]?.dependencies?.[name] !== version) throw new Error("Todas as dependências precisam estar fixadas no lockfile.");
  add("lib/index.cjs", bundle); add("package.json", packageJson); add("package-lock.json", lock);
  for (const name of ["activation.mjs", "bootstrap.mjs", "preparar.sh"]) add(name, await read(`scripts/bootstrap/${name}`), name.endsWith(".sh"));
  add("firebase.json", `${JSON.stringify({ functions: [{ source: ".", codebase: "pln-sefaz-bridge", runtime: "nodejs22", ignore: ["node_modules", ".git", ".env*", "*.log", "ativacao-pln.enc.json", "implantacao-pln.json", "provisionamento-public.pem", "bootstrap.mjs", "activation.mjs", "preparar.sh", "manifest.json", "INSTRUCOES.txt"] }] }, null, 2)}\n`);
  add("INSTRUCOES.txt", "PLN — implantação da ponte fiscal de homologação\n\n1. No Firebase do projeto PLN ERP - SP, abra Cloud Shell.\n2. Menu Mais > Upload: envie este ZIP.\n3. Extraia o ZIP e execute: bash pln-sefaz-bootstrap/preparar.sh\n4. Clique Autorizar quando o Google solicitar.\n5. Ao concluir, baixe ativacao-pln.enc.json da pasta pln-sefaz-bootstrap.\n6. No ERP, abra Fiscal > Empresas e certificados > Conexão SEFAZ e clique Importar ativação. Selecione ativacao-pln.enc.json.\n7. Confira a configuração e, na mesma tela, autorize o teste de conexão em homologação.\n\nO relatório implantacao-pln.json pode ser guardado para consulta. A ativação é importada diretamente no ERP; não precisa ser enviada ao chat.\n\nO pacote verifica o banco (default) Standard/Native em São Paulo já criado; não cria ou substitui bancos. Cria/reutiliza a conta de execução e o segredo exclusivo da ponte; não muda o segredo existente. Publica somente a função de status em homologação. Não contém senha, certificado, token, chave privada nem a chave da ponte. O arquivo de ativação é cifrado para a chave pública desta preparação. Não autoriza emissão fiscal e não confirma conexão com a SEFAZ.\n\nSe houver erro, pare e compartilhe somente a mensagem exibida. Não envie arquivos de login do Google/Firebase, certificados ou senhas.\n");
  return files;
}

export async function packageBootstrap(publicKeyPath, outputPath, ownerScope) {
  if (!/^[a-f0-9]{64}$/.test(ownerScope ?? "")) throw new Error("O escopo da ativação deve vir do ERP. Baixe o pacote pela tela Conexão SEFAZ.");
  const publicKey = provisionPublicKey(await fs.readFile(publicKeyPath));
  const files = await readPublicBootstrapFiles();
  const add = (name, bytes, executable = false) => files.push({ name, bytes: Buffer.from(bytes), executable });
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPOSITORY, encoding: "utf8" }).trim();
  if (!/^[a-f0-9]{40}$/.test(sourceCommit)) throw new Error("Commit de origem não identificado.");
  add("provisionamento-public.pem", publicKey.pem);
  const manifest = { schema: "pln-sefaz-package-v1", siteId: SITE_ID, ownerScope, projectId: PROJECT_ID, sourceCommit, firebaseCliVersion: FIREBASE_CLI_VERSION, publicKeyFingerprintSha256: publicKey.fingerprint, files: files.map(file => ({ path: file.name, sha256: createHash("sha256").update(file.bytes).digest("hex") })) };
  add("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  await fs.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  const archive = zipFiles(files);
  await fs.writeFile(outputPath, archive, { mode: 0o600, flag: "wx" });
  return { path: path.resolve(outputPath), sourceCommit, sha256: createHash("sha256").update(archive).digest("hex"), publicKeyFingerprintSha256: publicKey.fingerprint, bytes: archive.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const publicIndex = args.indexOf("--public-key"), outputIndex = args.indexOf("--output"), ownerIndex = args.indexOf("--owner-scope");
  if (publicIndex < 0 || outputIndex < 0 || ownerIndex < 0 || args.length !== 6 || !args[publicIndex + 1] || !args[outputIndex + 1] || !args[ownerIndex + 1]) { process.stderr.write("Prefira baixar o pacote pela tela Conexão SEFAZ do ERP. Uso técnico: node scripts/package-bootstrap.mjs --public-key ARQUIVO_PUBLICO --output ARQUIVO.zip --owner-scope ESCOPO_FORNECIDO_PELO_ERP\n"); process.exitCode = 1; }
  else packageBootstrap(args[publicIndex + 1], args[outputIndex + 1], args[ownerIndex + 1]).then(result => process.stdout.write(`${JSON.stringify(result)}\n`)).catch(() => { process.stderr.write("Não foi possível empacotar. Confira a chave pública, o escopo fornecido pelo ERP, o build, as dependências fixadas e um caminho de saída ainda inexistente.\n"); process.exitCode = 1; });
}
