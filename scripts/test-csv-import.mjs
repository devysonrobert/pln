import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Run the authored TypeScript modules without adding a test dependency.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const modules = new Map();
function loadTs(relativePath) {
  const filename = path.resolve(root, relativePath);
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const localRequire = (specifier) => {
    if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return nativeRequire(specifier);
    const resolved = specifier.startsWith("@/")
      ? path.resolve(root, specifier.slice(2))
      : path.resolve(path.dirname(filename), specifier);
    const candidate = [resolved, resolved + ".ts", resolved + ".tsx", resolved + ".js"]
      .find((entry) => fs.existsSync(entry) && fs.statSync(entry).isFile());
    if (!candidate) throw new Error("Cannot resolve " + specifier + " from " + filename);
    return loadTs(candidate);
  };
  const run = new vm.Script("(function(require,module,exports){\n" + source + "\n})", { filename }).runInThisContext();
  run(localRequire, module, module.exports);
  return module.exports;
}

const { parseProductCsv } = loadTs("components/catalog/import-utils.ts");
const { CSV_IMPORT_MAX_ROWS, CSV_IMPORT_BATCH_ROWS } = loadTs("lib/catalog-import-limits.ts");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reference = (index) => "QA" + String(index + 1).padStart(5, "0");
const products = (length) => Array.from({ length }, (_, index) => ({ reference: reference(index), name: "Peça " + (index + 1) }));
const csv = (length) => "Referência;Nome;Tecido\r\n" + Array.from({ length }, (_, index) => reference(index) + ";Peça " + (index + 1) + ";Suedine").join("\r\n") + "\r\n";

test("CSV accepts all 10,000 data rows, including rows after the old 500-row boundary", () => {
  const result = parseProductCsv(csv(10_000));
  assert.equal(CSV_IMPORT_MAX_ROWS, 10_000);
  assert.equal(result.errors.length, 0);
  assert.equal(result.products.length, 10_000);
  assert.deepEqual(result.products.map((product) => product.reference), products(10_000).map((product) => product.reference));
  assert.equal(result.products[499].name, "Peça 500");
  assert.equal(result.products[500].name, "Peça 501");
  assert.equal(result.products[9_999].name, "Peça 10000");
});

test("10,001 rows retain exactly the first 10,000 and explicitly disclose the limit", () => {
  const result = parseProductCsv(csv(10_001));
  assert.equal(result.products.length, 10_000);
  assert.equal(result.products.at(-1).reference, reference(9_999));
  assert.equal(result.products.some((product) => product.reference === reference(10_000)), false);
  assert.ok(result.errors.some((error) => error.includes("10.001") && error.includes("10.000")));
});

test("The 21,963-row screenshot case reports both the real count and the 10,000-row limit", () => {
  const result = parseProductCsv(csv(21_963));
  assert.equal(result.products.length, 10_000);
  assert.ok(result.errors.some((error) => error.includes("21.963") && error.includes("10.000")));
  assert.equal(result.products[0].reference, "QA00001");
  assert.equal(result.products.at(-1).reference, "QA10000");
});

test("BOM, quoted delimiters, escaped quotes and embedded newlines retain their data", () => {
  const result = parseProductCsv('\uFEFFReferência;Nome;Observações\r\nA2124@;"Polo; coleção, verão";"Frente\r\nCostas e ""detalhe"""\r\n\r\n');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.products, [{ reference: "A2124@", name: "Polo; coleção, verão", notes: 'Frente\nCostas e "detalhe"' }]);
  const comma = parseProductCsv('Ref,Nome\nB4006#,"Camiseta, juvenil"\n');
  assert.deepEqual(comma.errors, []);
  assert.equal(comma.products[0].name, "Camiseta, juvenil");
});

test("Empty supplied fields stay explicit while absent columns stay omitted", () => {
  const result = parseProductCsv("Referência;Nome;Tecido\n A100@ ;;\nA100#;Camiseta\n\n");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.products, [
    { reference: "A100@", name: "", fabric: "" },
    { reference: "A100#", name: "Camiseta" },
  ]);
  assert.equal(Object.hasOwn(result.products[0], "notes"), false);
  assert.equal(Object.hasOwn(result.products[1], "fabric"), false);
});

test("Duplicates across row 500 preserve the first valid occurrence and suffixes remain distinct", () => {
  const records = Array.from({ length: 501 }, (_, index) => reference(index) + ";Original " + (index + 1));
  records.push("qa00001;Later duplicate", "QA00001@;At variant", "QA00001#;Hash variant");
  const result = parseProductCsv("Referência;Nome\n" + records.join("\n"));
  assert.equal(result.products.length, 503);
  assert.equal(result.products[0].name, "Original 1");
  assert.equal(result.products.filter((product) => product.reference === "QA00001").length, 1);
  assert.ok(result.products.some((product) => product.reference === "QA00001@"));
  assert.ok(result.products.some((product) => product.reference === "QA00001#"));
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /repetida/i);
});

test("A malformed late row is rejected during parsing before it can reach transport", () => {
  const records = Array.from({ length: 10_000 }, (_, index) => reference(index) + ";" + (index === 9_899 ? "x".repeat(241) : "Peça"));
  const result = parseProductCsv("Referência;Nome\n" + records.join("\n"));
  assert.equal(result.products.length, 9_999);
  assert.equal(result.products.some((product) => product.reference === reference(9_899)), false);
  assert.equal(result.products.at(-1).reference, "QA10000");
  assert.ok(result.errors.some((error) => error.includes("9901") && error.includes("240")));
});

test("Field lengths and invalid control characters are checked before import", () => {
  const fields = [["Nome", 240], ["Categoria", 240], ["Tecido", 240], ["Cores", 500], ["Tamanhos", 500], ["Coleção", 240], ["Observações", 4000]];
  for (const [heading, maximum] of fields) {
    const valid = parseProductCsv("Referência;" + heading + "\nA1;" + "x".repeat(maximum));
    assert.equal(valid.products.length, 1, heading + " accepts its limit");
    const invalid = parseProductCsv("Referência;" + heading + "\nA1;" + "x".repeat(maximum + 1));
    assert.equal(invalid.products.length, 0, heading + " rejects over-limit text");
    assert.ok(invalid.errors.length > 0);
  }
  assert.equal(parseProductCsv("Referência\n" + "R".repeat(80)).products.length, 1);
  assert.equal(parseProductCsv("Referência\n" + "R".repeat(81)).products.length, 0);
  const control = parseProductCsv("Referência;Observações\nA1;Texto\u0001inválido");
  assert.equal(control.products.length, 0);
  assert.ok(control.errors.length > 0);
});

test("Malformed headers and unterminated quoted values never become import rows", () => {
  for (const source of ["Nome;Tecido\nPolo;Suedine", "Referência;Ref\nA1;A1", 'Referência;Nome\nA1;"Polo']) {
    const result = parseProductCsv(source);
    assert.equal(result.products.length, 0);
    assert.ok(result.errors.length > 0);
  }
});

if (!process.argv.includes("--parser-only")) {
  const { importCsvBatches, emptyCsvCheckpoint } = loadTs("components/catalog/csv-batch-import.ts");

  test("All 10,000 products reach sequential bounded requests in order, with monotonic confirmed progress", async () => {
    const source = products(10_000);
    const received = [];
    const progress = [];
    let active = 0;
    let maximumActive = 0;
    const result = await importCsvBatches(source, {
      sendBatch: async (batch) => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        assert.ok(batch.length > 0 && batch.length <= 100);
        received.push(...batch);
        await Promise.resolve();
        active -= 1;
        const created = Math.floor(batch.length * 0.6);
        return { created, updated: batch.length - created, total: batch.length };
      },
      onProgress: (checkpoint) => progress.push({ ...checkpoint }),
    });
    assert.equal(CSV_IMPORT_BATCH_ROWS, 100);
    assert.equal(result.status, "complete");
    assert.equal(result.done, 10_000);
    assert.equal(result.created, 6_000);
    assert.equal(result.updated, 4_000);
    assert.equal(result.countsExact, true);
    assert.equal(maximumActive, 1);
    assert.deepEqual(received, source);
    assert.equal(new Set(received.map((product) => product.reference)).size, 10_000);
    assert.equal(progress[0].done, 0);
    assert.equal(progress.at(-1).done, 10_000);
    assert.ok(progress.every((checkpoint, index) => index === 0 || checkpoint.done >= progress[index - 1].done));
  });

  test("The final partial request is sent and included in totals", async () => {
    const sizes = [];
    const result = await importCsvBatches(products(225), {
      sendBatch: async (batch) => {
        sizes.push(batch.length);
        return { created: batch.length, updated: 0, total: batch.length };
      },
    });
    assert.deepEqual(sizes, [100, 100, 25]);
    assert.equal(result.status, "complete");
    assert.equal(result.done, 225);
    assert.equal(result.created, 225);
  });

  test("Stop preserves confirmed progress and resume only sends remaining products", async () => {
    const source = products(405);
    const received = [];
    let stop = false;
    const sendBatch = async (batch) => {
      received.push(...batch.map((product) => product.reference));
      return { created: batch.length, updated: 0, total: batch.length };
    };
    const paused = await importCsvBatches(source, {
      sendBatch,
      shouldStop: () => stop,
      onProgress: (checkpoint) => { if (checkpoint.done >= 200) stop = true; },
    });
    assert.equal(paused.status, "stopped");
    assert.equal(paused.done, 200);
    assert.equal(received.length, 200);
    const checkpoint = { done: paused.done, created: paused.created, updated: paused.updated, countsExact: paused.countsExact };
    const originalCheckpoint = { ...checkpoint };
    const completed = await importCsvBatches(source, { checkpoint, sendBatch });
    assert.equal(completed.status, "complete");
    assert.equal(completed.done, 405);
    assert.equal(completed.created, 405);
    assert.deepEqual(received, source.map((product) => product.reference));
    assert.deepEqual(checkpoint, originalCheckpoint, "Caller's checkpoint is not mutated");
  });

  test("An already stopped import performs no writes", async () => {
    let calls = 0;
    const result = await importCsvBatches(products(1), {
      shouldStop: () => true,
      sendBatch: async () => { calls += 1; return { created: 1, updated: 0, total: 1 }; },
    });
    assert.equal(result.status, "stopped");
    assert.equal(result.done, 0);
    assert.equal(calls, 0);
    assert.deepEqual(emptyCsvCheckpoint(), { done: 0, created: 0, updated: 0, countsExact: true });
  });

  test("A failed unconfirmed request is retried without skipping records or claiming exact creation counts", async () => {
    const source = products(300);
    const persisted = new Map();
    const requests = [];
    let fail = true;
    const sendBatch = async (batch) => {
      requests.push(batch.map((product) => product.reference));
      let created = 0;
      for (const product of batch) {
        if (!persisted.has(product.reference)) created += 1;
        persisted.set(product.reference, product);
      }
      if (fail && requests.length === 2) throw new Error("Response lost after server write");
      return { created, updated: batch.length - created, total: batch.length };
    };
    const progress = [];
    const failed = await importCsvBatches(source, { sendBatch, onProgress: (checkpoint) => progress.push({ ...checkpoint }) });
    assert.equal(failed.status, "failed");
    assert.equal(failed.done, 100);
    assert.equal(failed.countsExact, false);
    assert.equal(progress.at(-1).done, 100);
    assert.equal(progress.at(-1).countsExact, false);
    assert.equal(persisted.size, 200, "The server may have persisted an unconfirmed request");
    fail = false;
    const completed = await importCsvBatches(source, { checkpoint: failed, sendBatch });
    assert.equal(completed.status, "complete");
    assert.equal(completed.done, 300);
    assert.equal(completed.countsExact, false);
    assert.deepEqual(requests[2], requests[1], "Resume retries the unconfirmed request");
    assert.deepEqual([...persisted.keys()], source.map((product) => product.reference));
    assert.equal(persisted.size, 300);
  });

  test("An invalid server acknowledgement does not advance progress or send the next request", async () => {
    let calls = 0;
    const result = await importCsvBatches(products(200), {
      sendBatch: async () => { calls += 1; return { created: 99, updated: 0, total: 99 }; },
    });
    assert.equal(result.status, "failed");
    assert.equal(result.done, 0);
    assert.equal(result.countsExact, false);
    assert.equal(calls, 1);
  });

  test("An over-limit request or invalid resume checkpoint fails before transport", async () => {
    let calls = 0;
    const sendBatch = async (batch) => { calls += 1; return { created: batch.length, updated: 0, total: batch.length }; };
    await assert.rejects(() => importCsvBatches(products(10_001), { sendBatch }), RangeError);
    await assert.rejects(() => importCsvBatches(products(10), { sendBatch, checkpoint: { done: 11, created: 11, updated: 0, countsExact: true } }), RangeError);
    assert.equal(calls, 0);
  });
}

let failures = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    console.log("PASS " + name);
  } catch (error) {
    failures += 1;
    console.error("FAIL " + name);
    console.error(error);
  }
}
console.log((tests.length - failures) + "/" + tests.length + " CSV import checks passed.");
if (failures) process.exitCode = 1;
