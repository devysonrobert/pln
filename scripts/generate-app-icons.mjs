import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// Rasterize the existing PLN favicon without redrawing or altering its geometry.
const source = await readFile(new URL("../public/favicon.svg", import.meta.url));
const directory = new URL("../public/icons/", import.meta.url);
await mkdir(directory, { recursive: true });

await Promise.all([192, 512].map(async (size) => {
  const output = fileURLToPath(new URL(`pln-app-${size}.png`, directory));
  await sharp(source, { density: 768 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(output);
  console.log(`${size}×${size}: ${output}`);
}));
