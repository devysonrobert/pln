import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { generateBootstrapAssets } from "./generate-bootstrap-assets.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Local shared TS is bundled. Firebase/Forge/XML packages stay pinned runtime dependencies.
await build({ absWorkingDir: root, entryPoints: ["src/index.ts"], outfile: "lib/index.cjs", bundle: true,
  platform: "node", target: "node22", format: "cjs", packages: "external", sourcemap: false,
  legalComments: "none", logLevel: "info" });
await generateBootstrapAssets();
