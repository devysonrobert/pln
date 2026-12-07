import assert from "node:assert/strict";
import { Miniflare } from "miniflare";

// Real runtime, intercepted outbound transport and synthetic data only.
const origin = "https://bridge.test";
const received = [];
const worker = new Miniflare({
  modules: true, port: 0, compatibilityDate: "2026-05-15",
  outboundService: async (request) => {
    const url = new URL(request.url);
    received.push({ origin: url.origin, path: url.pathname, body: await request.text() });
    if (url.pathname === "/redirect") return new Response(null, { status: 307, headers: { location: "https://other.test/never" } });
    return new Response(null, { status: 401 });
  },
  script: `export default { async fetch(incoming) {
    const mode = new URL(incoming.url).pathname === "/old" ? "error" : "manual";
    const path = new URL(incoming.url).pathname === "/redirect" ? "/redirect" : "/status";
    try {
      const response = await fetch("https://bridge.test" + path, { method: "POST", redirect: mode, body: "{}" });
      await response.body?.cancel();
      if (response.status >= 300 && response.status < 400) return Response.json({ result: "blocked_redirect" });
      return Response.json({ result: response.status });
    } catch (error) { return Response.json({ result: error.name }); }
  } };`,
});
async function probe(path) {
  return (await (await worker.dispatchFetch("http://diagnostic.test" + path)).json()).result;
}
try {
  assert.equal(await probe("/old"), "TypeError");
  assert.deepEqual(received, []);
  assert.equal(await probe("/status"), 401);
  assert.equal(await probe("/redirect"), "blocked_redirect");
  assert.deepEqual(received, [
    { origin, path: "/status", body: "{}" },
    { origin, path: "/redirect", body: "{}" },
  ]);
  console.log("3/3 real workerd redirect regression scenarios passed.");
} finally { await worker.dispose(); }
