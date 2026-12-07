import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { File } from "node:buffer";
import { Worker as NodeWorker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const filename = path.join(root, "lib/portfolio-reader-client.ts");
const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
const limits = { fileBytes: 50 * 1024 * 1024 };
function client(WorkerClass, timerScale = 1, available = true) {
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, Worker: available ? WorkerClass : undefined, Error, DOMException, Map, Number,
    setTimeout: (fn, delay) => setTimeout(fn, Math.max(5, delay * timerScale)), clearTimeout,
    require: name => name.endsWith("?worker") ? { __esModule: true, default: WorkerClass } : { PORTFOLIO_LIMITS: limits },
  });
  new vm.Script(compiled, { filename }).runInContext(context);
  return module.exports.preparePortfolioFile;
}

// Run the real worker module in another Node thread. The adapter only bridges
// browser message events and File's structured-clone representation for Node.
const workerBridge = `
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const ts = require(path.join(workerData.root, "node_modules/typescript"));
const modules = new Map();
globalThis.crypto = require("node:crypto").webcrypto;
globalThis.self = { postMessage: value => parentPort.postMessage(value), onmessage: null };
function load(filename) {
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} }; modules.set(filename, module);
  const js = ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const localRequire = name => load(path.resolve(path.dirname(filename), name + ".ts"));
  new vm.Script("(function(require,module,exports){" + js + "\\n})", { filename }).runInThisContext()(localRequire, module, module.exports);
  return module.exports;
}
load(path.join(workerData.root, "lib/portfolio-worker.ts"));
parentPort.on("message", data => {
  if (data.type === "read") { const original=data.file; data.file={ name:original.name, size:original.size, arrayBuffer:()=>original.blob.arrayBuffer() }; }
  void self.onmessage({ data });
});
`;
const workers = [];
class ThreadWorker {
  constructor() {
    this.terminated = false; workers.push(this);
    this.worker = new NodeWorker(workerBridge, { eval: true, workerData: { root } });
    this.worker.on("message", data => this.onmessage?.({ data }));
    this.worker.on("error", error => this.onerror?.(error));
  }
  postMessage(data) {
    this.worker.postMessage(data.type === "read" ? { ...data, file: { name: data.file.name, size: data.file.size, blob: data.file } } : data);
  }
  terminate() { this.terminated = true; void this.worker.terminate(); }
}
class SilentWorker {
  constructor() { this.terminated = false; workers.push(this); }
  postMessage() {}
  terminate() { this.terminated = true; }
}
const base = {
  ART: "01", ARTIGO: "Camiseta", CANC: "0", CNPJ: "00000000000000", CODIGO_EMPRESA: "4",
  COL: "84", COLECAO: "Coleção QA 2026", COR: "QA001", DEP: "555", EMISSAO: "20/12/2025",
  ENTREGA: "19/08/2026", FANTASIA: "Loja QA", FATURADO: "4", GRUPO: "A100@", GRUPO_ECONOMICO: "Grupo QA",
  LIN: "1", LINHA: "Linha QA", NARRATIVA: "Produto de teste", NOME_CLIENTE: "Cliente QA", NOME_COR: "Café",
  NOME_EMPRESA: "Empresa QA", NOME_GRUPO: "Camiseta QA", NOME_REGIAO: "Sul", NOME_REPRESENTANTE: "Representante QA",
  PEDIDO: "000123", PEDIDO_CLIENTE: "PC-01", PERIODO: "QA", PRODUTO: "A100@.S.QA001", REGIAO: "1", REP: "1",
  RESERVADO: "2", SALDO: "6", SITUACAO: "0 - Liberado", TAM: "S", TIPO: "555 - Outros", UF: "SC",
  UNITARIO: "17,90", VENDIDO: "10", VALOR_SALDO: "107,40", VALOR_FATURADO: "71,60",
};
const headers = Object.keys(base);
const row = (changes = {}) => headers.map(key => ({ ...base, ...changes })[key]).join(";");
const csv = rows => `${headers.join(";")}\r\n${rows.join("\r\n")}\r\n`;
const tests = [], test = (name, run) => tests.push({ name, run });

test("real worker validates a large CSV while the main thread stays available", async () => {
  const rows = 30_000, contents = csv(Array.from({ length: rows }, (_, index) => row({ PEDIDO: String(index + 1) })));
  const file = new File([contents], "synthetic-worker.csv");
  let ticks = 0, last = performance.now(), maxGap = 0;
  const heartbeat = setInterval(() => { const now = performance.now(); maxGap = Math.max(maxGap, now - last); last = now; ticks++; }, 10);
  let reader;
  try {
    reader = await client(ThreadWorker)(file);
    const review = reader.review;
    assert.equal(review.totalRows, rows); assert.equal(review.validRows, rows); assert.equal(review.errorCount, 0);
    assert.equal(review.chunkCount, 120); assert.equal(review.chunkRowCounts.reduce((a, b) => a + b, 0), rows);
    assert.equal("records" in review, false); assert.equal(review.preview.length, 8);
    assert.equal(review.totals.balanceValueCents, rows * 10740);
    assert.ok(ticks > 10, "The main thread must keep processing events during validation");
    const first = await reader.chunkBody(0), lastBody = await reader.chunkBody(119);
    const part = JSON.parse(first), lastPart = JSON.parse(lastBody);
    assert.equal(part.records.length, 250); assert.equal(lastPart.records.length, 250);
    assert.equal(part.records[0].sourceRow, 2); assert.equal(lastPart.records.at(-1).sourceRow, rows + 1);
    assert.equal(part.records[0].values.PEDIDO, "1");
    assert.equal(lastPart.records.at(-1).values.PEDIDO, String(rows));
    assert.equal(await reader.chunkBody(0), first, "Retried chunks must retain their exact payload");
    assert.ok(Buffer.byteLength(first) <= 1_500_000);
    const reviewBytes = Buffer.byteLength(JSON.stringify(review)); assert.ok(reviewBytes < 50_000);
    console.log(JSON.stringify({ rows, reviewBytes, heartbeatTicks: ticks, maxMainThreadGapMs: Math.round(maxGap) }));
  } finally { clearInterval(heartbeat); reader?.dispose(); }
  assert.equal(workers.at(-1).terminated, true);
  await assert.rejects(reader.chunkBody(0), { name: "AbortError" });
});

test("validation errors remain reviewable and do not prepare upload chunks", async () => {
  const reader = await client(ThreadWorker)(new File([csv([row({ VENDIDO: "texto" })])], "invalid.csv"));
  try {
    assert.equal(reader.review.errorCount, 1); assert.equal(reader.review.validRows, 0); assert.equal(reader.review.chunkCount, 0);
    assert.ok(reader.review.issues.length > 0); await assert.rejects(reader.chunkBody(0), /não está disponível/);
  } finally { reader.dispose(); }
});

test("canceling a pending read terminates its worker and preserves AbortError", async () => {
  const controller = new AbortController(), prepare = client(SilentWorker);
  const promise = prepare(new File([csv([row()])], "cancel.csv"), { signal: controller.signal });
  const worker = workers.at(-1); controller.abort();
  await assert.rejects(promise, { name: "AbortError" }); assert.equal(worker.terminated, true);
  const before = workers.length;
  await assert.rejects(prepare(new File(["x"], "cancel.csv"), { signal: controller.signal }), { name: "AbortError" });
  assert.equal(workers.length, before);
});

test("a stalled or failed worker terminates with a retryable user-facing message", async () => {
  const timeout = client(SilentWorker, .0001);
  await assert.rejects(timeout(new File(["x"], "timeout.csv")), /demorou mais/); assert.equal(workers.at(-1).terminated, true);
  const pending = client(SilentWorker)(new File(["x"], "failed.csv"));
  const worker = workers.at(-1); worker.onerror(new Error("Internal diagnostic"));
  await assert.rejects(pending, /leitura em segundo plano foi interrompida/); assert.equal(worker.terminated, true);
});

test("unsupported browsers and invalid files never fall back to blocking UI parsing", async () => {
  const before = workers.length;
  await assert.rejects(client(SilentWorker, 1, false)(new File(["x"], "unsupported.csv")), /Edge ou Chrome/);
  await assert.rejects(client(SilentWorker)(new File(["x"], "wrong.xlsx")), /CSV/);
  await assert.rejects(client(SilentWorker)({ name: "huge.csv", size: limits.fileBytes + 1 }), /50 MB/);
  assert.equal(workers.length, before);
});

try {
  for (const { name, run } of tests) { await run(); console.log(`PASS ${name}`); }
  console.log(`${tests.length} worker regression tests passed.`);
} finally { for (const worker of workers) if (!worker.terminated) worker.terminate(); }
