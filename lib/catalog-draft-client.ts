/** Browser-only durable drafts. Imported safely during SSR; storage is opened on demand. */
const DATABASE_NAME = "pln-catalog-drafts";
const DATABASE_VERSION = 1;
const STORE_NAME = "drafts";
const KEY_PREFIX = "pln:catalog-draft:v1:";
const SESSION_KEY = "pln:catalog-draft:tab-session:v1";
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

type StoredDraft = {
  id: string;
  tabSession: string;
  scope: string;
  key: string;
  updatedAt: number;
  value: unknown;
};

class DraftStorageError extends Error {
  constructor(message: string) { super(message); this.name = "DraftStorageError"; }
}

let opening: Promise<IDBDatabase> | undefined;
let queue: Promise<unknown> = Promise.resolve();

/** FIFO includes reads and deletes: a write already requested cannot resurrect a deleted draft. */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work, work);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

function storageError(cause: unknown): Error {
  if (cause instanceof DraftStorageError) return cause;
  if (cause instanceof DOMException && cause.name === "QuotaExceededError") {
    return new DraftStorageError("Não há espaço disponível no navegador para preservar este rascunho. Mantenha esta tela aberta e libere espaço antes de continuar.");
  }
  return new DraftStorageError("Não foi possível preservar o rascunho nesta sessão. Mantenha esta tela aberta e verifique se o armazenamento do navegador está permitido.");
}

function browserSession(): string {
  if (typeof window === "undefined") throw new DraftStorageError("Abra o catálogo no navegador para recuperar o rascunho.");
  try {
    let session = window.sessionStorage.getItem(SESSION_KEY);
    if (!session || !/^[a-zA-Z0-9_-]{16,128}$/.test(session)) {
      session = window.crypto.randomUUID();
      window.sessionStorage.setItem(SESSION_KEY, session);
    }
    return session;
  } catch (cause) { throw storageError(cause); }
}

function scopeFromKey(key: string): string {
  if (!key.startsWith(KEY_PREFIX)) throw new DraftStorageError("A identificação do rascunho é inválida.");
  const suffix = key.slice(KEY_PREFIX.length);
  const separator = suffix.indexOf(":");
  if (separator < 1 || separator === suffix.length - 1 || /[\u0000-\u001f]/.test(suffix)) {
    throw new DraftStorageError("A identificação do rascunho é inválida.");
  }
  return suffix.slice(0, separator);
}

function openDatabase(): Promise<IDBDatabase> {
  if (opening) return opening;
  if (typeof window === "undefined" || !window.indexedDB) {
    return Promise.reject(new DraftStorageError("O armazenamento de rascunhos está indisponível neste navegador. Mantenha esta tela aberta para não perder a seleção."));
  }
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let settled = false;
    const fail = (cause: unknown) => {
      if (settled) return;
      settled = true; window.clearTimeout(timeout); reject(storageError(cause));
    };
    const timeout = window.setTimeout(() => fail(new DraftStorageError("O navegador demorou para abrir o armazenamento do rascunho. Mantenha esta tela aberta e tente novamente.")), 10_000);
    request.onupgradeneeded = () => {
      const database = request.result;
      const store = database.objectStoreNames.contains(STORE_NAME)
        ? request.transaction!.objectStore(STORE_NAME)
        : database.createObjectStore(STORE_NAME, { keyPath: "id" });
      if (!store.indexNames.contains("tabSession")) store.createIndex("tabSession", "tabSession", { unique: false });
    };
    request.onerror = () => fail(request.error);
    request.onblocked = () => fail(new DraftStorageError("Outra aba está impedindo a atualização dos rascunhos. Feche a aba antiga e tente novamente, mantendo esta seleção aberta."));
    request.onsuccess = () => {
      if (settled) { request.result.close(); return; }
      settled = true; window.clearTimeout(timeout);
      const database = request.result;
      database.onversionchange = () => { database.close(); opening = undefined; };
      database.onclose = () => { opening = undefined; };
      resolve(database);
    };
  });
  opening = promise;
  void promise.catch(() => { if (opening === promise) opening = undefined; });
  return promise;
}

function transaction<T>(database: IDBDatabase, mode: IDBTransactionMode, work: (store: IDBObjectStore, setResult: (value: T) => void) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let result: T;
    let active: IDBTransaction;
    try { active = database.transaction(STORE_NAME, mode); }
    catch (cause) { opening = undefined; reject(storageError(cause)); return; }
    active.oncomplete = () => resolve(result);
    active.onerror = () => reject(storageError(active.error));
    active.onabort = () => reject(storageError(active.error));
    try { work(active.objectStore(STORE_NAME), value => { result = value; }); }
    catch (cause) { try { active.abort(); } catch { /* already closed */ } reject(storageError(cause)); }
  });
}

function recordId(session: string, key: string): string { return session + "|" + key; }

/** Recover only the current tab's draft for the explicitly authenticated owner scope. */
export async function readCatalogDraft<T>(key: string): Promise<T | null> {
  const scope = scopeFromKey(key), tabSession = browserSession();
  return serial(async () => {
    try {
      const database = await openDatabase();
      const record = await transaction<StoredDraft | undefined>(database, "readonly", (store, done) => {
        const request = store.get(recordId(tabSession, key));
        request.onsuccess = () => done(request.result as StoredDraft | undefined);
      });
      if (record) {
        if (record.tabSession !== tabSession || record.scope !== scope || record.key !== key) {
          throw new DraftStorageError("O rascunho encontrado não pertence a esta sessão.");
        }
        if (record.updatedAt < Date.now() - RETENTION_MS) {
          await transaction<void>(database, "readwrite", (store, done) => { store.delete(record.id); done(undefined); });
          return null;
        }
        return record.value as T;
      }
      // Compatibility for a small draft written by the initial sessionStorage implementation.
      const legacy = window.sessionStorage.getItem(key);
      if (!legacy) return null;
      let value: T;
      try { value = JSON.parse(legacy) as T; }
      catch { throw new DraftStorageError("O rascunho antigo não pôde ser lido. Descarte-o para iniciar uma nova seleção."); }
      const migrated: StoredDraft = { id: recordId(tabSession, key), tabSession, scope, key, updatedAt: Date.now(), value };
      await transaction<void>(database, "readwrite", (store, done) => { store.put(migrated); done(undefined); });
      window.sessionStorage.removeItem(key);
      return value;
    } catch (cause) { throw storageError(cause); }
  });
}

/** Resolves only after IndexedDB confirms the transaction, including pending save identity. */
export async function writeCatalogDraft<T>(key: string, value: T): Promise<void> {
  const scope = scopeFromKey(key), tabSession = browserSession();
  let snapshot: T;
  try { snapshot = structuredClone(value); }
  catch { throw new DraftStorageError("O rascunho contém dados que não puderam ser preservados. Mantenha a seleção aberta e tente novamente."); }
  return serial(async () => {
    try {
      const database = await openDatabase();
      const record: StoredDraft = { id: recordId(tabSession, key), tabSession, scope, key, updatedAt: Date.now(), value: snapshot };
      await transaction<void>(database, "readwrite", (store, done) => { store.put(record); done(undefined); });
      window.sessionStorage.removeItem(key);
    } catch (cause) { throw storageError(cause); }
  });
}

export async function deleteCatalogDraft(key: string): Promise<void> {
  scopeFromKey(key);
  const tabSession = browserSession();
  return serial(async () => {
    try {
      const database = await openDatabase();
      await transaction<void>(database, "readwrite", (store, done) => { store.delete(recordId(tabSession, key)); done(undefined); });
      window.sessionStorage.removeItem(key);
    } catch (cause) { throw storageError(cause); }
  });
}

/** Account switches clear this tab's other-owner drafts; another tab's drafts are untouched. */
export async function clearOtherCatalogDrafts(scope: string): Promise<void> {
  if (!scope || scope.includes(":") || /[\u0000-\u001f]/.test(scope)) throw new DraftStorageError("A sessão do rascunho não está identificada.");
  const tabSession = browserSession();
  return serial(async () => {
    try {
      const database = await openDatabase();
      await transaction<void>(database, "readwrite", (store, done) => {
        const request = store.index("tabSession").openCursor(IDBKeyRange.only(tabSession));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) { done(undefined); return; }
          const record = cursor.value as StoredDraft;
          if (record.scope !== scope || record.updatedAt < Date.now() - RETENTION_MS) cursor.delete();
          cursor.continue();
        };
      });
      for (let index = window.sessionStorage.length - 1; index >= 0; index--) {
        const key = window.sessionStorage.key(index);
        if (key?.startsWith(KEY_PREFIX) && !key.startsWith(KEY_PREFIX + scope + ":")) window.sessionStorage.removeItem(key);
      }
    } catch (cause) { throw storageError(cause); }
  });
}
