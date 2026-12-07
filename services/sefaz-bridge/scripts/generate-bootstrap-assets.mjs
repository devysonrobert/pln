import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readPublicBootstrapFiles, FIREBASE_CLI_VERSION } from "./package-bootstrap.mjs";
import { PROJECT_ID, SITE_ID, REGION } from "./bootstrap/activation.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export async function generateBootstrapAssets() {
  const files = await readPublicBootstrapFiles();
  const totalBytes = files.reduce((sum, file) => sum + file.bytes.length, 0);
  if (totalBytes > 2 * 1024 * 1024) throw new Error("O pacote público ultrapassou o limite previsto; revise antes de publicar.");
  // This generated snapshot is content-addressed. A build cannot know the SHA of
  // the future commit that will contain it, so no source commit is asserted here.
  const assets = {
    schema: "pln-sefaz-public-assets-v1", siteId: SITE_ID, projectId: PROJECT_ID, region: REGION,
    sourceCommit: null, firebaseCliVersion: FIREBASE_CLI_VERSION,
    files: files.map(file => ({ path: file.name, contentBase64: file.bytes.toString("base64"), sha256: createHash("sha256").update(file.bytes).digest("hex"), executable: file.executable })),
  };
  const target = path.join(repository, "lib/generated/fiscal-bootstrap-assets.json");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, `${JSON.stringify(assets, null, 2)}\n`);
  return { fileCount: files.length, totalBytes };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  generateBootstrapAssets().then(result => process.stdout.write(`Pacote público atualizado: ${result.fileCount} arquivos, ${result.totalBytes} bytes.\n`)).catch(() => { process.stderr.write("Não foi possível preparar os assets públicos do serviço fiscal. Confira o build e os arquivos permitidos.\n"); process.exitCode = 1; });
}
