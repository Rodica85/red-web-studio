// A tiny stand-in for Stripe, for testing the deposit flow locally without a Stripe account.
//   node test/mock-stripe.mjs            (listens on :8799, sends webhooks to the local Worker on :8787)
// Point the Worker at it with .dev.vars: STRIPE_API_BASE=http://localhost:8799/v1, STRIPE_SECRET_KEY=sk_test_mock,
// STRIPE_WEBHOOK_SECRET=whsec_mock.  /pay/<session> plays the customer paying; /pay/<session>?cancel=1 gives up.
import { createServer } from "node:http";
import { createHmac } from "node:crypto";

const PORT = 8799, WORKER = process.env.WORKER || "http://localhost:8787", SECRET = "whsec_mock";
const sessions = new Map();
let n = 0;

async function webhook(type, s) {
  const payload = JSON.stringify({ type, data: { object: s } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", SECRET).update(`${t}.${payload}`).digest("hex");
  const r = await fetch(`${WORKER}/api/stripe/webhook`, { method: "POST", headers: { "Stripe-Signature": `t=${t},v1=${sig}` }, body: payload });
  console.log("webhook", type, r.status, await r.text());
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  let body = "";
  for await (const c of req) body += c;
  const p = new URLSearchParams(body);
  const send = (status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
  console.log(req.method, url.pathname, req.headers["stripe-account"] || "");

  if (req.method === "POST" && url.pathname === "/v1/checkout/sessions") {
    const id = `cs_test_${++n}`;
    const s = { id, url: `http://localhost:${PORT}/pay/${id}`, payment_status: "unpaid", status: "open", payment_intent: null,
      metadata: { booking_id: p.get("metadata[booking_id]") }, amount_total: Number(p.get("line_items[0][price_data][unit_amount]")),
      success_url: p.get("success_url"), cancel_url: p.get("cancel_url"), account: req.headers["stripe-account"] };
    sessions.set(id, s);
    return send(200, s);
  }
  let m;
  if ((m = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)$/)) && req.method === "GET") return sessions.has(m[1]) ? send(200, sessions.get(m[1])) : send(404, { error: { message: "No such session" } });
  if ((m = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/))) { const s = sessions.get(m[1]); if (s) s.status = "expired"; return send(200, s || {}); }
  if (url.pathname === "/v1/refunds") { console.log("REFUND", p.get("payment_intent")); return send(200, { id: `re_${++n}`, payment_intent: p.get("payment_intent"), status: "succeeded" }); }
  if ((m = url.pathname.match(/^\/pay\/([^/]+)$/))) {
    const s = sessions.get(m[1]);
    if (!s) return send(404, {});
    if (url.searchParams.get("cancel")) { res.writeHead(302, { Location: s.cancel_url }); return res.end(); }
    Object.assign(s, { payment_status: "paid", status: "complete", payment_intent: `pi_test_${n}` });
    if (!url.searchParams.get("nohook")) await webhook("checkout.session.completed", s);
    res.writeHead(302, { Location: s.success_url });
    return res.end();
  }
  send(404, { error: { message: "mock: unknown route" } });
}).listen(PORT, () => console.log(`mock Stripe on :${PORT}`));
