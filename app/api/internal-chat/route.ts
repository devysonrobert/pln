import { env } from "cloudflare:workers";
import { apiResult, CatalogError, getActor, readJson } from "@/lib/catalog-auth";
import { CHAT_TTL_MS, chatCursor, chatPeer, chatText } from "@/lib/internal-chat";

export const dynamic = "force-dynamic";

type Employee = { employeeId: string; displayName: string; tenantId: string };
type Message = { id: number; senderId: string; text: string; createdAt: number };

async function chatSession(request: Request) {
  const actor = getActor(request);
  if (actor === "local-preview") throw new CatalogError("Chat indisponível nesta prévia.", 403);
  const db = env.DB;
  if (!db) throw new CatalogError("Chat ainda não provisionado.", 503);
  let self: Employee | null;
  try {
    self = await db.prepare("SELECT employee_id employeeId, display_name displayName, tenant_id tenantId FROM pln_chat_employee WHERE actor_id = ? AND active = 1").bind(actor).first<Employee>();
  } catch (error) {
    if (error instanceof Error && /no such table: pln_chat_employee/i.test(error.message))
      throw new CatalogError("Chat ainda não provisionado.", 503);
    throw error;
  }
  if (!self) throw new CatalogError("Sua conta não está habilitada para o chat interno.", 403);
  return { db, self };
}

const peerQuery = "SELECT employee_id FROM pln_chat_employee WHERE employee_id = ? AND tenant_id = ? AND active = 1";

async function verifyPeer(db: D1Database, self: Employee, peerId: string) {
  if (peerId === self.employeeId || !await db.prepare(peerQuery).bind(peerId, self.tenantId).first()) {
    throw new CatalogError("Funcionário indisponível.", 404);
  }
  return [self.employeeId, peerId].sort();
}

export async function GET(request: Request) {
  return apiResult(async () => {
    const { db, self } = await chatSession(request);
    const query = new URL(request.url).searchParams;
    const peer = query.get("peerId");
    if (peer === null) {
      const roster = await db.prepare(
        "SELECT employee_id employeeId, display_name displayName, last_seen FROM pln_chat_employee WHERE tenant_id = ? AND active = 1 AND employee_id <> ? AND EXISTS (SELECT 1 FROM pln_chat_employee AS caller WHERE caller.tenant_id = ? AND caller.employee_id = ? AND caller.active = 1) ORDER BY display_name LIMIT 250"
      ).bind(self.tenantId, self.employeeId, self.tenantId, self.employeeId).all<{ employeeId: string; displayName: string; last_seen: number | null }>();
      return {
        self: { employeeId: self.employeeId, displayName: self.displayName },
        people: roster.results.map(({ employeeId, displayName, last_seen }) => ({
          employeeId, displayName, online: last_seen !== null && last_seen > Date.now() - CHAT_TTL_MS,
        })),
      };
    }
    const after = query.get("after");
    if (after !== null && query.has("before")) throw new CatalogError("Use apenas um cursor.", 400);
    const cursor = chatCursor(after ?? query.get("before"));
    const [a, b] = await verifyPeer(db, self, chatPeer(peer));
    if (after !== null) {
      const delta = await db.prepare(
        "SELECT id, sender_id senderId, body text, created_at createdAt FROM pln_chat_message WHERE tenant_id = ? AND pair_a = ? AND pair_b = ? AND id > ? AND (SELECT COUNT(*) FROM pln_chat_employee WHERE tenant_id = ? AND employee_id IN (?, ?) AND active = 1) = 2 ORDER BY id ASC LIMIT 100"
      ).bind(self.tenantId, a, b, cursor, self.tenantId, a, b).all<Message>();
      return { messages: delta.results, nextBefore: null };
    }
    const page = await db.prepare(
      "SELECT id, sender_id senderId, body text, created_at createdAt FROM pln_chat_message WHERE tenant_id = ? AND pair_a = ? AND pair_b = ? AND id < ? AND (SELECT COUNT(*) FROM pln_chat_employee WHERE tenant_id = ? AND employee_id IN (?, ?) AND active = 1) = 2 ORDER BY id DESC LIMIT 51"
    ).bind(self.tenantId, a, b, cursor, self.tenantId, a, b).all<Message>();
    const messages = page.results.slice(0, 50).reverse();
    return { messages, nextBefore: page.results.length > 50 ? messages[0].id : null };
  });
}

export async function POST(request: Request) {
  return apiResult(async () => {
    const { db, self } = await chatSession(request);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
      throw new CatalogError("Envie JSON.", 415);
    }
    const body = await readJson(request, { maxBytes: 12_000 });
    if (body.action === "heartbeat") {
      const result = await db.prepare(
        "UPDATE pln_chat_employee SET last_seen = ? WHERE tenant_id = ? AND employee_id = ? AND active = 1"
      ).bind(Date.now(), self.tenantId, self.employeeId).run();
      if (result.meta.changes !== 1) throw new CatalogError("Conta indisponível.", 403);
      return { ok: true };
    }
    if (body.action !== "send") throw new CatalogError("Ação inválida.", 400);
    const messageText = chatText(body.text);
    const [a, b] = await verifyPeer(db, self, chatPeer(body.peerId));
    const message = await db.prepare(
      "INSERT INTO pln_chat_message (tenant_id, pair_a, pair_b, sender_id, body, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM pln_chat_employee WHERE tenant_id = ? AND employee_id IN (?, ?) AND active = 1) = 2 RETURNING id, sender_id senderId, body text, created_at createdAt"
    ).bind(self.tenantId, a, b, self.employeeId, messageText, Date.now(), self.tenantId, a, b).first<Message>();
    if (!message) throw new CatalogError("Funcionário indisponível.", 404);
    return { message };
  });
}
