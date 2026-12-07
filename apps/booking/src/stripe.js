// Stripe Connect: deposits are direct charges on the salon's own Stripe account,
// so the money never passes through RED Web Studio. Plain fetch, no SDK.

const API = "https://api.stripe.com/v1";

function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function call(env, method, path, account, body) {
  const res = await fetch(`${env.STRIPE_API_BASE || API}${path}`, { // STRIPE_API_BASE: local tests only
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Stripe-Account": account,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body ? form(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Stripe ${path}: ${data.error?.message || res.status}`);
  return data;
}

export const stripeReady = (env, salon) => Boolean(env.STRIPE_SECRET_KEY && salon.stripe_account);

export function createDepositCheckout(env, { account, amountPence, description, email, successUrl, cancelUrl, bookingId, expiresAt }) {
  return call(env, "POST", "/checkout/sessions", account, {
    mode: "payment",
    success_url: successUrl,
    cancel_url: cancelUrl,
    customer_email: email || undefined,
    expires_at: Math.floor(expiresAt.getTime() / 1000),
    client_reference_id: bookingId,
    metadata: { booking_id: bookingId },
    payment_intent_data: { metadata: { booking_id: bookingId }, description },
    line_items: { 0: { quantity: 1, price_data: { currency: "gbp", unit_amount: amountPence, product_data: { name: description } } } },
  });
}

export const getCheckout = (env, account, id) => call(env, "GET", `/checkout/sessions/${encodeURIComponent(id)}`, account);

export const expireCheckout = (env, account, id) => call(env, "POST", `/checkout/sessions/${encodeURIComponent(id)}/expire`, account, {});

export async function refundDeposit(env, account, sessionId) {
  const s = await getCheckout(env, account, sessionId);
  if (!s.payment_intent) throw new Error("No payment to refund");
  return call(env, "POST", "/refunds", account, { payment_intent: s.payment_intent });
}

// Checks the Stripe-Signature header (HMAC-SHA256 of "timestamp.payload"), allowing 5 minutes of clock skew.
export async function verifyWebhook(payload, header, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")).filter((p) => p.length === 2).map(([k, v]) => [k, v]));
  const sigs = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length || Math.abs(nowSec - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`));
  const hex = [...new Uint8Array(mac)].map((x) => x.toString(16).padStart(2, "0")).join("");
  return sigs.some((s) => s.length === hex.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ hex.charCodeAt(i)), 0) === 0);
}
