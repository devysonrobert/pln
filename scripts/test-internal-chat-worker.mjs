import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: "import * as route from './app/api/internal-chat/route.ts'; export default {fetch(req){return route[req.method](req)}};", loader: "ts" },
  bundle: true, write: false, format: "esm", target: "es2022", external: ["cloudflare:workers"],
  define: { "process.env.NODE_ENV": '"production"' },
});
const worker = new Miniflare({ modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-05-15", d1Databases: ["DB"], port: 0 });
async function call(actor, params = "", body, headers = {}) {
  const h = new Headers(headers);
  if (actor) h.set("oai-authenticated-user-id", actor);
  if (body && !h.has("content-type")) h.set("content-type", "application/json");
  const response = await worker.dispatchFetch("http://chat.test/api/internal-chat" + params, {
    headers: h, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}
try {
  assert.equal((await call("one")).status, 503);
  const db = await worker.getD1Database("DB");
  const ddl = await fs.readFile("app/api/internal-chat/internal-chat-d1.sql", "utf8");
  for (const stmt of ddl.replace(/^--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean)) await db.prepare(stmt).run();
  for (const row of [["one","A","a"], ["two","A","b"], ["other","B","c"]]) {
    await db.prepare("INSERT INTO pln_chat_employee (actor_id,tenant_id,employee_id,display_name,active) VALUES (?,?,?,?,1)").bind(...row, "Synthetic " + row[2]).run();
  }
  assert.equal((await call(null)).status, 401);
  assert.equal((await call("unknown")).status, 403);
  assert.equal((await call("one", "?peerId=c")).status, 404);
  assert.deepEqual((await call("one")).body.people.map(p => p.employeeId), ["b"]);
  assert.equal((await call("two", "", {action:"heartbeat"})).status, 200);
  assert.equal((await call("one")).body.people[0].online, true);
  await db.prepare("UPDATE pln_chat_employee SET last_seen=0 WHERE employee_id='b'").run();
  assert.equal((await call("one")).body.people[0].online, false);
  assert.equal((await call("one","",{action:"send",peerId:"c",text:"Denied"})).status, 404);
  assert.equal((await call("one","",{action:"send",peerId:"b",text:"x".repeat(1001)})).status, 400);
  assert.equal((await call("one","",{action:"send",peerId:"b",text:"test"},{origin:"https://another.test"})).status,403);
  assert.equal((await call("one","",{action:"heartbeat"},{"content-type":"text/plain"})).status,415);
  const sent=await call("one","",{action:"send",peerId:"b",text:"<b>mensagem sintética</b>"});
  assert.equal(sent.status,200);
  const id=sent.body.message.id;
  assert.equal((await call("two","?peerId=a")).body.messages[0].text,"<b>mensagem sintética</b>");
  assert.equal((await call("two","?peerId=a&after="+id)).body.messages.length,0);
  assert.equal((await call("two","?peerId=a&before="+id)).body.messages.length,0);
  await db.prepare("UPDATE pln_chat_employee SET active=0 WHERE employee_id='b'").run();
  assert.equal((await call("two","?peerId=a")).status,403);
  assert.equal((await call("one","?peerId=b")).status,404);
  console.log("Chat: contrato HTTP, D1, mensagens, empresa, presença, revogação, origem e limites verificados com contas sintéticas.");
} finally { await worker.dispose(); }
