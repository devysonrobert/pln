-- Apply manually in an authorized D1 staging database before enabling internal chat.
CREATE TABLE IF NOT EXISTS pln_chat_employee (
  employee_id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 100),
  active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0, 1)),
  last_seen INTEGER,
  UNIQUE(tenant_id, employee_id)
);
CREATE INDEX IF NOT EXISTS pln_chat_employee_roster ON pln_chat_employee(tenant_id, active, display_name);
CREATE TABLE IF NOT EXISTS pln_chat_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  pair_a TEXT NOT NULL,
  pair_b TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
  created_at INTEGER NOT NULL,
  CHECK(pair_a < pair_b),
  CHECK(sender_id IN (pair_a, pair_b)),
  FOREIGN KEY (tenant_id, pair_a) REFERENCES pln_chat_employee(tenant_id, employee_id),
  FOREIGN KEY (tenant_id, pair_b) REFERENCES pln_chat_employee(tenant_id, employee_id)
);
CREATE INDEX IF NOT EXISTS pln_chat_message_page ON pln_chat_message(tenant_id, pair_a, pair_b, id);
