// RED Web Studio booking system: one Worker and one D1 database for every salon.
//   Public API  /api/salons/:id/...   used by the booking widget on the salon's own website (CORS open)
//   Client API  /api/bookings/:id     view / cancel / calendar, protected by a secret token in the link
//   Owner API   /api/owner/...        salon dashboard, protected by a login cookie
//   Stripe      /api/stripe/webhook   deposit paid / checkout expired
import { localNow, addDays, isDate, localToUtc, hhmm } from "./time.js";
import { freeSlots, depositFor, canDo, openingHours } from "./slots.js";
import { verifyPassword, randomToken, sha256, readCookie, sessionCookie, SESSION_COOKIE, SESSION_DAYS } from "./auth.js";
import { stripeReady, createDepositCheckout, getCheckout, expireCheckout, refundDeposit, verifyWebhook } from "./stripe.js";
import { smsReady, sendSms, toE164, waLink, confirmationText, reminderText } from "./notify.js";

const MARKETPLACE_FEE = 0.2; // typical commission a booking marketplace takes on a new client (for the dashboard)
const HOLD_MIN = 35;         // a slot waiting for its deposit is held this long
const CHECKOUT_MIN = 31;     // Stripe needs at least 30 minutes
const MAX_OPEN_PER_PHONE = 3;
const DAY_STRIP = 42;

/* ---------------- helpers ---------------- */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

async function readJson(request) {
  if (!(request.headers.get("Content-Type") || "").includes("application/json")) fail(415, "Send JSON");
  try { return await request.json(); } catch { fail(400, "Invalid JSON"); }
}

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const nowIso = () => new Date().toISOString();
const parse = (s, fallback = null) => { try { return s == null ? fallback : JSON.parse(s); } catch { return fallback; } };
const sameText = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length &&
  [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

/* ---------------- data access ---------------- */

async function loadSalon(env, id) {
  if (!/^[a-z0-9-]{2,60}$/.test(id || "")) return null;
  const salon = await env.DB.prepare("SELECT * FROM salons WHERE id = ? AND active = 1").bind(id).first();
  if (!salon) return null;
  const [staff, services] = await Promise.all([
    env.DB.prepare("SELECT * FROM staff WHERE salon_id = ? AND active = 1 ORDER BY sort, name").bind(id).all(),
    env.DB.prepare("SELECT * FROM services WHERE salon_id = ? AND active = 1 ORDER BY sort, name").bind(id).all(),
  ]);
  return {
    ...salon,
    hours: parse(salon.hours, {}),
    deposit_rule: parse(salon.deposit_rule),
    staff: staff.results.map((s) => ({ ...s, days: parse(s.days, []), services: parse(s.services) })),
    services: services.results,
  };
}

const ACTIVE = "(status = 'confirmed' OR (status = 'pending' AND hold_until > ?))";

async function busyBetween(env, salonId, from, to) {
  const r = await env.DB.prepare(
    `SELECT date, staff_id, start_min, duration_min FROM bookings WHERE salon_id = ? AND date >= ? AND date <= ? AND ${ACTIVE}`,
  ).bind(salonId, from, to, nowIso()).all();
  return r.results;
}

// Inserts only if nobody else holds an overlapping slot for that person, in one atomic statement.
async function insertIfFree(env, b) {
  const cols = Object.keys(b);
  const sql = `INSERT INTO bookings (${cols.join(", ")})
    SELECT ${cols.map(() => "?").join(", ")}
    WHERE NOT EXISTS (SELECT 1 FROM bookings WHERE salon_id = ? AND date = ? AND staff_id = ? AND ${ACTIVE}
      AND start_min < ? AND ? < start_min + duration_min)`;
  const r = await env.DB.prepare(sql).bind(...cols.map((c) => b[c]),
    b.salon_id, b.date, b.staff_id, nowIso(), b.start_min + b.duration_min, b.start_min).run();
  return r.meta.changes === 1;
}

const getBooking = (env, id) => env.DB.prepare("SELECT * FROM bookings WHERE id = ?").bind(id).first();

function publicConfig(salon, env) {
  const deposits = stripeReady(env, salon) && Array.isArray(salon.deposit_rule);
  return {
    id: salon.id, name: salon.name, phone: salon.phone, address: salon.address, accent: salon.accent,
    hours: salon.hours, cancel_hours: salon.cancel_hours, max_days_ahead: salon.max_days_ahead,
    deposit_rule: deposits ? salon.deposit_rule : null,
    services: salon.services.map((s) => ({ id: s.id, category: s.category, name: s.name, duration_min: s.duration_min, price_pence: s.price_pence })),
    staff: salon.staff.map((s) => ({ id: s.id, name: s.name, role: s.role, color: s.color, days: s.days, services: s.services })),
  };
}

/* ---------------- public booking API ---------------- */

async function salonConfig(env, salon) {
  return json(publicConfig(salon, env), 200, { ...CORS, "Cache-Control": "public, max-age=60" });
}

function pickService(salon, id) {
  const s = salon.services.find((x) => x.id === id);
  if (!s) fail(400, "Unknown service");
  return s;
}

async function salonDays(env, salon, url) {
  const service = pickService(salon, url.searchParams.get("service"));
  const staffId = url.searchParams.get("staff") || "any";
  const now = localNow(salon.timezone);
  const last = addDays(now.date, Math.min(DAY_STRIP, salon.max_days_ahead) - 1);
  const busy = await busyBetween(env, salon.id, now.date, last);
  const days = [];
  for (let date = now.date; date <= last; date = addDays(date, 1)) {
    const n = freeSlots({ salon, staff: salon.staff, service, date, staffId, busy: busy.filter((b) => b.date === date), now }).length;
    days.push({ date, slots: n });
  }
  return json({ days }, 200, CORS);
}

async function salonSlots(env, salon, url) {
  const service = pickService(salon, url.searchParams.get("service"));
  const date = url.searchParams.get("date");
  if (!isDate(date)) fail(400, "Bad date");
  const staffId = url.searchParams.get("staff") || "any";
  const busy = await busyBetween(env, salon.id, date, date);
  const slots = freeSlots({ salon, staff: salon.staff, service, date, staffId, busy, now: localNow(salon.timezone) });
  return json({ date, slots }, 200, CORS);
}

function safeReturnUrl(raw, fallback) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return fallback;
    for (const k of ["rb", "rt", "rc"]) u.searchParams.delete(k);
    u.hash = "";
    return u.toString();
  } catch { return fallback; }
}
const withParams = (base, params) => { const u = new URL(base); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v); return u.toString(); };

async function createBooking(request, env, ctx, salon, url) {
  const body = await readJson(request);
  if (str(body.company, 50)) fail(400, "Could not book"); // honeypot field, hidden from people
  const service = pickService(salon, body.service);
  const member = salon.staff.find((s) => s.id === body.staff);
  if (!member || !canDo(member, service.id)) fail(400, "Choose a stylist");
  const date = body.date, start = Number(body.start);
  if (!isDate(date) || !Number.isInteger(start)) fail(400, "Choose a time");
  const name = str(body.name, 80), email = str(body.email, 120), notes = str(body.notes, 500);
  const phone = toE164(body.phone);
  if (name.length < 2) fail(400, "Please enter your name.");
  if (!phone) fail(400, "Please enter a valid mobile number.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Please check your email address.");
  if (body.agree !== true) fail(400, "Please accept the cancellation policy.");

  const now = localNow(salon.timezone);
  const busy = await busyBetween(env, salon.id, date, date);
  const ok = freeSlots({ salon, staff: salon.staff, service, date, staffId: member.id, busy, now }).some((s) => s.start === start);
  if (!ok) fail(409, "Sorry, that time was just taken. Please choose another.");

  const open = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM bookings WHERE salon_id = ? AND client_phone = ? AND date >= ? AND ${ACTIVE}`,
  ).bind(salon.id, phone, now.date, nowIso()).first();
  if (open.n >= MAX_OPEN_PER_PHONE) fail(429, `You already have ${open.n} upcoming bookings. Please call the salon to book more.`);

  const deposit = stripeReady(env, salon) ? depositFor(salon.deposit_rule, service.price_pence) : 0;
  const id = crypto.randomUUID();
  const token = randomToken(16);
  const booking = {
    id, salon_id: salon.id, kind: "booking", status: deposit ? "pending" : "confirmed", date, start_min: start,
    duration_min: service.duration_min, staff_id: member.id, service_id: service.id, client_name: name, client_phone: phone,
    client_email: email || null, notes: notes || null, new_client: body.new_client ? 1 : 0, wants_reminder: body.reminder === false ? 0 : 1,
    source: "online", price_pence: service.price_pence, deposit_pence: deposit, deposit_status: deposit ? "pending" : null,
    hold_until: deposit ? new Date(Date.now() + HOLD_MIN * 60000).toISOString() : null, manage_token: token,
  };
  if (!(await insertIfFree(env, booking))) fail(409, "Sorry, that time was just taken. Please choose another.");

  if (!deposit) {
    ctx.waitUntil(sendConfirmation(env, salon, booking, url.origin));
    return json({ id, token, status: "confirmed" }, 201, CORS);
  }

  const back = safeReturnUrl(body.return_url, `${url.origin}/book/${salon.id}`);
  try {
    const session = await createDepositCheckout(env, {
      account: salon.stripe_account, amountPence: deposit, email,
      description: `Deposit: ${service.name}, ${salon.name}, ${date} ${hhmm(start)}`,
      successUrl: withParams(back, { rb: id, rt: token }), cancelUrl: withParams(back, { rb: id, rt: token, rc: "1" }),
      bookingId: id, expiresAt: new Date(Date.now() + CHECKOUT_MIN * 60000),
    });
    await env.DB.prepare("UPDATE bookings SET stripe_session = ? WHERE id = ?").bind(session.id, id).run();
    return json({ id, token, status: "pending", checkout_url: session.url }, 201, CORS);
  } catch (e) {
    console.error(e);
    await env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ? WHERE id = ?").bind(nowIso(), id).run();
    fail(502, "Card payments are not available right now. Please call the salon.");
  }
}

/* ---------------- deposits ---------------- */

// Marks a paid booking confirmed. If its slot was somehow taken meanwhile, refunds instead.
async function confirmPaid(env, booking, salon) {
  const r = await env.DB.prepare(
    `UPDATE bookings SET status = 'confirmed', deposit_status = 'paid', hold_until = NULL
     WHERE id = ? AND status = 'pending' AND NOT EXISTS (
       SELECT 1 FROM bookings o WHERE o.id != bookings.id AND o.salon_id = bookings.salon_id AND o.date = bookings.date
         AND o.staff_id = bookings.staff_id AND (o.status = 'confirmed' OR (o.status = 'pending' AND o.hold_until > ?))
         AND o.start_min < bookings.start_min + bookings.duration_min AND bookings.start_min < o.start_min + o.duration_min)`,
  ).bind(booking.id, nowIso()).run();
  if (r.meta.changes === 1) return "confirmed";
  const fresh = await getBooking(env, booking.id);
  if (fresh.status === "confirmed") return "confirmed";
  await refundDeposit(env, salon.stripe_account, booking.stripe_session);
  await env.DB.prepare("UPDATE bookings SET status = 'cancelled', deposit_status = 'refunded', cancelled_at = ? WHERE id = ?")
    .bind(nowIso(), booking.id).run();
  return "refunded";
}

async function stripeWebhook(request, env, ctx) {
  const payload = await request.text();
  if (!(await verifyWebhook(payload, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET))) fail(400, "Bad signature");
  const event = JSON.parse(payload);
  const session = event.data?.object || {};
  const id = session.metadata?.booking_id;
  const booking = id && (await getBooking(env, id));
  if (!booking || booking.stripe_session !== session.id) return json({ ignored: true });
  const salon = await loadSalon(env, booking.salon_id);
  if (event.type === "checkout.session.completed" && session.payment_status === "paid" && booking.status === "pending") {
    if ((await confirmPaid(env, booking, salon)) === "confirmed") {
      ctx.waitUntil(sendConfirmation(env, salon, { ...booking, deposit_status: "paid" }, new URL(request.url).origin));
    }
  } else if (event.type === "checkout.session.expired" && booking.status === "pending") {
    await env.DB.prepare("UPDATE bookings SET status = 'cancelled', deposit_status = NULL, cancelled_at = ? WHERE id = ? AND status = 'pending'")
      .bind(nowIso(), booking.id).run();
  }
  return json({ received: true });
}

async function sendConfirmation(env, salon, booking, origin) {
  if (!salon.sms_enabled) return;
  const service = salon.services.find((s) => s.id === booking.service_id);
  const member = salon.staff.find((s) => s.id === booking.staff_id);
  const manageUrl = `${origin}/manage?b=${booking.id}&t=${booking.manage_token}`;
  await sendSms(env, booking.client_phone, confirmationText({ salon, booking, serviceName: service?.name, staffName: member?.name, manageUrl }));
}

/* ---------------- client: view / cancel / calendar ---------------- */

async function clientBooking(env, id, url) {
  const b = await getBooking(env, id);
  if (!b || !sameText(url.searchParams.get("t") || "", b.manage_token || "")) fail(404, "Booking not found");
  const salon = await loadSalon(env, b.salon_id);
  return { b, salon };
}

function hoursUntil(salon, b) {
  return (localToUtc(b.date, b.start_min, salon.timezone).getTime() - Date.now()) / 3600000;
}

async function clientView(env, id, url) {
  let { b, salon } = await clientBooking(env, id, url);
  // Webhooks can lag a few seconds behind the redirect: ask Stripe directly.
  if (b.status === "pending" && b.stripe_session && stripeReady(env, salon)) {
    try {
      const s = await getCheckout(env, salon.stripe_account, b.stripe_session);
      if (s.payment_status === "paid") { await confirmPaid(env, b, salon); b = await getBooking(env, id); }
    } catch (e) { console.error(e); }
  }
  const service = salon.services.find((s) => s.id === b.service_id) || {};
  const member = salon.staff.find((s) => s.id === b.staff_id) || {};
  const left = hoursUntil(salon, b);
  return json({
    id: b.id, status: b.status, holding: b.status === "pending" && b.hold_until > nowIso(),
    salon: { id: salon.id, name: salon.name, address: salon.address, phone: salon.phone, accent: salon.accent, cancel_hours: salon.cancel_hours },
    service: service.name, staff: member.name, date: b.date, start_min: b.start_min, duration_min: b.duration_min,
    price_pence: b.price_pence, deposit_pence: b.deposit_pence, deposit_status: b.deposit_status, client_name: b.client_name,
    can_cancel: b.status === "confirmed" && left > 0, refundable: b.deposit_status === "paid" && left >= salon.cancel_hours,
  }, 200, CORS);
}

async function clientCancel(env, id, url) {
  const { b, salon } = await clientBooking(env, id, url);
  if (b.status === "cancelled") return json({ status: "cancelled" }, 200, CORS);
  if (b.status === "pending") {
    await env.DB.prepare("UPDATE bookings SET status = 'cancelled', deposit_status = NULL, cancelled_at = ? WHERE id = ?").bind(nowIso(), id).run();
    if (b.stripe_session && stripeReady(env, salon)) {
      try { await expireCheckout(env, salon.stripe_account, b.stripe_session); } catch (e) { console.error(e); }
    }
    return json({ status: "cancelled", refunded: false }, 200, CORS);
  }
  const left = hoursUntil(salon, b);
  if (left <= 0) fail(400, "This appointment has already started.");
  let refunded = false;
  if (b.deposit_status === "paid" && left >= salon.cancel_hours) {
    await refundDeposit(env, salon.stripe_account, b.stripe_session);
    refunded = true;
  }
  await env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ?, deposit_status = ? WHERE id = ?")
    .bind(nowIso(), refunded ? "refunded" : b.deposit_status, id).run();
  return json({ status: "cancelled", refunded }, 200, CORS);
}

async function clientIcs(env, id, url) {
  const { b, salon } = await clientBooking(env, id, url);
  const service = salon.services.find((s) => s.id === b.service_id) || {};
  const t = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const start = localToUtc(b.date, b.start_min, salon.timezone);
  const end = new Date(start.getTime() + b.duration_min * 60000);
  const clean = (s) => String(s || "").replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, " ");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//RED Web Studio//Booking//EN", "BEGIN:VEVENT",
    `UID:${b.id}@red-booking`, `DTSTAMP:${t(new Date())}`, `DTSTART:${t(start)}`, `DTEND:${t(end)}`,
    `SUMMARY:${clean(`${service.name} at ${salon.name}`)}`, `LOCATION:${clean(salon.address)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  return new Response(ics, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="booking.ics"`, ...CORS } });
}

/* ---------------- owner login ---------------- */

const DUMMY_HASH = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

async function ownerLogin(request, env, url) {
  const body = await readJson(request);
  const email = str(body.email, 120).toLowerCase(), password = typeof body.password === "string" ? body.password : "";
  const owner = await env.DB.prepare("SELECT * FROM owners WHERE email = ?").bind(email).first();
  if (owner?.locked_until && owner.locked_until > nowIso()) fail(429, "Too many attempts. Try again in 15 minutes.");
  const good = await verifyPassword(password, owner?.password_hash || DUMMY_HASH);
  if (!owner || !good) {
    if (owner) {
      const n = owner.failed_logins + 1;
      await env.DB.prepare("UPDATE owners SET failed_logins = ?, locked_until = ? WHERE email = ?")
        .bind(n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 15 * 60000).toISOString() : null, email).run();
    }
    fail(401, "Wrong email or password.");
  }
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare("UPDATE owners SET failed_logins = 0, locked_until = NULL WHERE email = ?").bind(email),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(nowIso()),
    env.DB.prepare("INSERT INTO sessions (token_hash, email, salon_id, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256(token), email, owner.salon_id, new Date(Date.now() + SESSION_DAYS * 86400000).toISOString()),
  ]);
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(token, url.protocol === "https:") });
}

async function ownerSession(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  return env.DB.prepare("SELECT s.email, s.salon_id, o.name FROM sessions s JOIN owners o ON o.email = s.email WHERE s.token_hash = ? AND s.expires_at > ?")
    .bind(await sha256(token), nowIso()).first();
}

async function ownerLogout(request, env, url) {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(null, url.protocol === "https:") });
}

/* ---------------- owner dashboard API ---------------- */

function bookingForOwner(b, salon) {
  const service = salon.services.find((s) => s.id === b.service_id);
  return {
    id: b.id, kind: b.kind, status: b.status, date: b.date, start_min: b.start_min, duration_min: b.duration_min, staff_id: b.staff_id,
    service_id: b.service_id, service: service?.name || null, name: b.client_name, phone: b.client_phone, email: b.client_email,
    notes: b.notes, new_client: !!b.new_client, source: b.source, price_pence: b.price_pence, deposit_pence: b.deposit_pence,
    deposit_status: b.deposit_status, reminder_sent: !!b.reminder_sent_at, created_at: b.created_at,
    wa: b.kind === "booking" ? waLink(b.client_phone, reminderText({ salon, booking: b, serviceName: service?.name })) : null,
  };
}

async function ownerMe(env, salon, who) {
  return json({ owner: { email: who.email, name: who.name }, salon: publicConfig(salon, env),
    deposits_ready: stripeReady(env, salon), sms_ready: smsReady(env) && !!salon.sms_enabled, today: localNow(salon.timezone).date });
}

async function ownerDay(env, salon, url) {
  const date = url.searchParams.get("date");
  if (!isDate(date)) fail(400, "Bad date");
  const month = date.slice(0, 7);
  const [day, monthRows, week] = await Promise.all([
    env.DB.prepare(`SELECT * FROM bookings WHERE salon_id = ? AND date = ? AND ${ACTIVE} ORDER BY start_min`).bind(salon.id, date, nowIso()).all(),
    env.DB.prepare(`SELECT source, new_client, price_pence, deposit_pence, deposit_status FROM bookings
      WHERE salon_id = ? AND kind = 'booking' AND status = 'confirmed' AND date >= ? AND date <= ?`).bind(salon.id, `${month}-01`, `${month}-31`).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE salon_id = ? AND kind = 'booking' AND status = 'confirmed' AND date >= ? AND date < ?`)
      .bind(salon.id, date, addDays(date, 7)).first(),
  ]);
  const appts = day.results.filter((b) => b.kind === "booking" && b.status === "confirmed");
  const online = monthRows.results.filter((b) => b.source === "online");
  const newOnline = online.filter((b) => b.new_client);
  return json({
    date, open: openingHours(salon, date), bookings: day.results.map((b) => bookingForOwner(b, salon)),
    stats: {
      appointments: appts.length,
      takings_pence: appts.reduce((s, b) => s + (b.price_pence || 0), 0),
      online_share: appts.length ? appts.filter((b) => b.source === "online").length / appts.length : 0,
      next_7_days: week.n,
    },
    month: {
      online: online.length,
      deposits_pence: online.reduce((s, b) => s + (b.deposit_status === "paid" ? b.deposit_pence : 0), 0),
      new_online: newOnline.length,
      saved_pence: Math.round(newOnline.reduce((s, b) => s + (b.price_pence || 0), 0) * MARKETPLACE_FEE),
      marketplace_fee: MARKETPLACE_FEE,
    },
  });
}

async function ownerCreate(request, env, salon) {
  const body = await readJson(request);
  const date = body.date, start = Number(body.start);
  if (!isDate(date) || !Number.isInteger(start)) fail(400, "Choose a day and time");
  const member = salon.staff.find((s) => s.id === body.staff);
  if (!member) fail(400, "Choose a stylist");
  const h = openingHours(salon, date);
  let entry;
  if (body.kind === "block") {
    const dur = Number(body.duration);
    if (!Number.isInteger(dur) || dur < 5 || dur > 720) fail(400, "Bad duration");
    entry = { kind: "block", duration_min: dur, client_name: str(body.reason, 60) || "Blocked", source: "salon" };
  } else {
    const service = pickService(salon, body.service);
    if (!canDo(member, service.id)) fail(400, `${member.name} doesn't offer this service.`);
    const name = str(body.name, 80);
    if (!name) fail(400, "Please add the client's name.");
    entry = { kind: "booking", duration_min: service.duration_min, service_id: service.id, client_name: name,
      client_phone: toE164(body.phone) || str(body.phone, 30) || null, price_pence: service.price_pence, source: "salon",
      new_client: body.new_client ? 1 : 0 };
  }
  if (h && start + entry.duration_min > h[1]) fail(400, "That runs past closing time.");
  const b = { id: crypto.randomUUID(), salon_id: salon.id, status: "confirmed", date, start_min: start, staff_id: member.id,
    manage_token: randomToken(16), ...entry };
  if (!(await insertIfFree(env, b))) fail(409, "That clashes with another booking.");
  return json({ booking: bookingForOwner(b, salon) }, 201);
}

async function ownerCancel(request, env, salon, id) {
  const body = await readJson(request);
  const b = await getBooking(env, id);
  if (!b || b.salon_id !== salon.id) fail(404, "Not found");
  let refunded = false;
  if (body.refund && b.deposit_status === "paid") {
    await refundDeposit(env, salon.stripe_account, b.stripe_session);
    refunded = true;
  }
  if (b.status === "pending" && b.stripe_session && stripeReady(env, salon)) {
    try { await expireCheckout(env, salon.stripe_account, b.stripe_session); } catch (e) { console.error(e); }
  }
  await env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ?, deposit_status = ? WHERE id = ?")
    .bind(nowIso(), refunded ? "refunded" : b.deposit_status, id).run();
  return json({ ok: true, refunded });
}

async function ownerRemind(env, salon, id) {
  const b = await getBooking(env, id);
  if (!b || b.salon_id !== salon.id || b.kind !== "booking") fail(404, "Not found");
  const service = salon.services.find((s) => s.id === b.service_id);
  const text = reminderText({ salon, booking: b, serviceName: service?.name });
  if (smsReady(env) && salon.sms_enabled) {
    const r = await sendSms(env, b.client_phone, text);
    if (r.sent) await env.DB.prepare("UPDATE bookings SET reminder_sent_at = ? WHERE id = ?").bind(nowIso(), id).run();
    return json({ sent: r.sent });
  }
  return json({ sent: false, wa: waLink(b.client_phone, text) });
}

/* ---------------- reminders (cron) ---------------- */

async function sendReminders(env) {
  await env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ? WHERE status = 'pending' AND hold_until < ?")
    .bind(nowIso(), new Date(Date.now() - 3600000).toISOString()).run();
  if (!smsReady(env)) return;
  const salons = await env.DB.prepare("SELECT id, timezone FROM salons WHERE active = 1 AND sms_enabled = 1").all();
  for (const row of salons.results) {
    const now = localNow(row.timezone);
    if (now.minutes < 10 * 60 || now.minutes >= 20 * 60) continue; // only send in the daytime, the day before
    const salon = await loadSalon(env, row.id);
    const due = await env.DB.prepare(`SELECT * FROM bookings WHERE salon_id = ? AND date = ? AND kind = 'booking' AND status = 'confirmed'
      AND wants_reminder = 1 AND reminder_sent_at IS NULL`).bind(row.id, addDays(now.date, 1)).all();
    for (const b of due.results) {
      const service = salon.services.find((s) => s.id === b.service_id);
      const r = await sendSms(env, b.client_phone, reminderText({ salon, booking: b, serviceName: service?.name }));
      if (r.sent) await env.DB.prepare("UPDATE bookings SET reminder_sent_at = ? WHERE id = ?").bind(nowIso(), b.id).run();
    }
  }
}

/* ---------------- router ---------------- */

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;
  let m;

  if (method === "OPTIONS" && (path.startsWith("/api/salons/") || path.startsWith("/api/bookings/"))) return new Response(null, { status: 204, headers: CORS });

  if ((m = path.match(/^\/book\/([a-z0-9-]+)$/)) && method === "GET") {
    // "/book" (not "/book.html", which the assets layer would redirect, losing the salon id from the address bar)
    const page = await env.ASSETS.fetch(new Request(new URL("/book", url), { headers: request.headers }));
    return new Response(page.body, { status: page.status, headers: page.headers });
  }

  if ((m = path.match(/^\/api\/salons\/([a-z0-9-]+)(\/[a-z]+)?$/))) {
    const salon = await loadSalon(env, m[1]);
    if (!salon) fail(404, "Salon not found");
    const sub = m[2] || "";
    if (method === "GET" && sub === "") return salonConfig(env, salon);
    if (method === "GET" && sub === "/days") return salonDays(env, salon, url);
    if (method === "GET" && sub === "/slots") return salonSlots(env, salon, url);
    if (method === "POST" && sub === "/bookings") return createBooking(request, env, ctx, salon, url);
  }

  if ((m = path.match(/^\/api\/bookings\/([0-9a-f-]{36})(\/[a-z.]+)?$/))) {
    const sub = m[2] || "";
    if (method === "GET" && sub === "") return clientView(env, m[1], url);
    if (method === "POST" && sub === "/cancel") return clientCancel(env, m[1], url);
    if (method === "GET" && sub === "/calendar.ics") return clientIcs(env, m[1], url);
  }

  if (path === "/api/stripe/webhook" && method === "POST") return stripeWebhook(request, env, ctx);

  if (path.startsWith("/api/owner/")) {
    // The dashboard is served from this same origin; refuse writes started from other sites.
    if (method !== "GET") {
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin) fail(403, "Forbidden");
    }
    if (path === "/api/owner/login" && method === "POST") return ownerLogin(request, env, url);
    if (path === "/api/owner/logout" && method === "POST") return ownerLogout(request, env, url);
    const who = await ownerSession(request, env);
    if (!who) fail(401, "Please log in.");
    const salon = await loadSalon(env, who.salon_id);
    if (!salon) fail(404, "Salon not found");
    if (path === "/api/owner/me" && method === "GET") return ownerMe(env, salon, who);
    if (path === "/api/owner/day" && method === "GET") return ownerDay(env, salon, url);
    if (path === "/api/owner/bookings" && method === "POST") return ownerCreate(request, env, salon);
    if ((m = path.match(/^\/api\/owner\/bookings\/([0-9a-f-]{36})\/(cancel|remind)$/)) && method === "POST") {
      return m[2] === "cancel" ? ownerCancel(request, env, salon, m[1]) : ownerRemind(env, salon, m[1]);
    }
  }

  if (path.startsWith("/api/")) fail(404, "Not found");
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      const isPublic = new URL(request.url).pathname.match(/^\/api\/(salons|bookings)\//);
      return json({ error: status === 500 ? "Something went wrong. Please try again." : e.message }, status, isPublic ? CORS : {});
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendReminders(env));
  },
};
