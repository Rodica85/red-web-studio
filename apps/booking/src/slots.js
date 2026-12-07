// Availability rules, kept free of database code so they can be unit tested.
import { addDays, weekday } from "./time.js";

export const STEP_MIN = 15;

export const overlaps = (aStart, aDur, bStart, bDur) => aStart < bStart + bDur && bStart < aStart + aDur;

export const canDo = (member, serviceId) => !member.services || member.services.includes(serviceId);

export function openingHours(salon, date) {
  const h = salon.hours[String(weekday(date))];
  return Array.isArray(h) ? h : null;
}

// Deposit in pence for a service price, from rules like [[0,1000],[6000,2000]].
export function depositFor(rule, pricePence) {
  if (!Array.isArray(rule)) return 0;
  let dep = 0;
  for (const [from, amount] of rule) if (pricePence >= from) dep = amount;
  return Math.min(dep, pricePence);
}

// Is `date` inside the bookable window (today .. today + max_days_ahead)?
export function inWindow(salon, date, now) {
  return date >= now.date && date <= addDays(now.date, salon.max_days_ahead);
}

/**
 * Free start times for one service on one day.
 * staffId: a staff id or "any". busy: [{ staff_id, start_min, duration_min }] already taken that day.
 * now: { date, minutes } in salon time. Returns [{ start, staff }]; for "any", the first free person.
 */
export function freeSlots({ salon, staff, service, date, staffId, busy, now }) {
  const h = openingHours(salon, date);
  if (!h || !service || !inWindow(salon, date, now)) return [];
  const day = weekday(date);
  const pool = staff.filter((s) => (staffId === "any" || s.id === staffId) && s.days.includes(day) && canDo(s, service.id));
  const earliest = date === now.date ? now.minutes + salon.min_notice_min : -1;
  const out = [];
  for (let t = h[0]; t + service.duration_min <= h[1]; t += STEP_MIN) {
    if (t < earliest) continue;
    const free = pool.find((s) => !busy.some((b) => b.staff_id === s.id && overlaps(t, service.duration_min, b.start_min, b.duration_min)));
    if (free) out.push({ start: t, staff: free.id });
  }
  return out;
}
