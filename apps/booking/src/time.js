// Salon-local dates and times. Workers run in UTC, salons don't.

const fmtCache = new Map();
function formatter(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }));
  }
  return fmtCache.get(tz);
}

// { date: "YYYY-MM-DD", minutes } for the given instant, in the salon's time zone.
export function localNow(tz, at = new Date()) {
  const p = Object.fromEntries(formatter(tz).formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

export const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;

export const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

export function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Local date + minutes -> real instant (handles BST/GMT).
export function localToUtc(date, minutes, tz) {
  const [y, m, d] = date.split("-").map(Number);
  const wanted = Date.UTC(y, m - 1, d, 0, minutes);
  let t = wanted;
  for (let i = 0; i < 3; i++) {
    const l = localNow(tz, new Date(t));
    const [ly, lm, ld] = l.date.split("-").map(Number);
    const diff = wanted - Date.UTC(ly, lm - 1, ld, 0, l.minutes);
    if (diff === 0) break;
    t += diff;
  }
  return new Date(t);
}

export const pad = (n) => String(n).padStart(2, "0");
export const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
