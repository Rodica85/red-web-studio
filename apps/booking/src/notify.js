// Client messages. SMS goes out through Twilio when its secrets are set;
// otherwise the dashboard offers a WhatsApp link with the message already written.
import { hhmm } from "./time.js";

export const smsReady = (env) => Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM);

// UK mobile "07700 900123" -> "+447700900123". Returns null if it doesn't look like a phone number.
export function toE164(phone) {
  let d = String(phone || "").replace(/[^\d+]/g, "");
  if (d.startsWith("00")) d = `+${d.slice(2)}`;
  if (d.startsWith("0")) d = `+44${d.slice(1)}`;
  if (!d.startsWith("+")) d = `+${d}`;
  return /^\+\d{10,15}$/.test(d) ? d : null;
}

export function waLink(phone, text) {
  const n = toE164(phone);
  return n ? `https://wa.me/${n.slice(1)}?text=${encodeURIComponent(text)}` : null;
}

const niceDate = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const pounds = (p) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
const first = (name) => String(name || "").trim().split(/\s+/)[0] || "there";

export function confirmationText({ salon, booking, serviceName, staffName, manageUrl }) {
  const dep = booking.deposit_pence && booking.deposit_status === "paid" ? ` Deposit ${pounds(booking.deposit_pence)} paid.` : "";
  return `Hi ${first(booking.client_name)}, you're booked in at ${salon.name}: ${serviceName} with ${staffName}, ${niceDate(booking.date)} at ${hhmm(booking.start_min)}.${dep} To view or cancel: ${manageUrl}`;
}

export function reminderText({ salon, booking, serviceName }) {
  return `Hi ${first(booking.client_name)}, a reminder from ${salon.name}: ${serviceName} on ${niceDate(booking.date)} at ${hhmm(booking.start_min)}. See you then!`;
}

export async function sendSms(env, to, body) {
  const num = toE164(to);
  if (!smsReady(env) || !num) return { sent: false };
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: num, From: env.TWILIO_FROM, Body: body }),
  });
  if (!res.ok) console.error("sms failed", res.status, await res.text());
  return { sent: res.ok };
}
