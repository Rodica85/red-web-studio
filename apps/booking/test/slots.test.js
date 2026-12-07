import { test } from "node:test";
import assert from "node:assert/strict";
import { freeSlots, depositFor, canDo } from "../src/slots.js";
import { localNow, localToUtc, addDays, isDate } from "../src/time.js";

const salon = {
  hours: { 2: [540, 1080] }, // Tuesdays 09:00–18:00
  min_notice_min: 60,
  max_days_ahead: 60,
};
const staff = [
  { id: "emma", days: [2], services: null },
  { id: "tom", days: [2], services: ["cut-m"] },
];
const cut = { id: "cut-m", duration_min: 30 };
const colour = { id: "bal", duration_min: 180 };
const TUE = "2026-12-08";
const before = { date: "2026-12-01", minutes: 600 };

test("open day lists every 15 minutes until the service fits before closing", () => {
  const s = freeSlots({ salon, staff, service: colour, date: TUE, staffId: "emma", busy: [], now: before });
  assert.equal(s[0].start, 540);
  assert.equal(s.at(-1).start, 1080 - 180);
});

test("closed day has no slots", () => {
  assert.deepEqual(freeSlots({ salon, staff, service: cut, date: "2026-12-07", staffId: "any", busy: [], now: before }), []);
});

test("a booking blocks overlapping times for that person only", () => {
  const busy = [{ staff_id: "emma", start_min: 600, duration_min: 60 }];
  const emma = freeSlots({ salon, staff, service: cut, date: TUE, staffId: "emma", busy, now: before }).map((x) => x.start);
  assert.ok(!emma.includes(600) && !emma.includes(645) && !emma.includes(585));
  assert.ok(emma.includes(570) && emma.includes(660));
  const any = freeSlots({ salon, staff, service: cut, date: TUE, staffId: "any", busy, now: before });
  assert.equal(any.find((x) => x.start === 600).staff, "tom");
});

test("staff who don't offer a service are never offered", () => {
  const s = freeSlots({ salon, staff, service: colour, date: TUE, staffId: "tom", busy: [], now: before });
  assert.deepEqual(s, []);
  assert.equal(canDo(staff[0], "bal"), true);
});

test("same-day bookings need the minimum notice", () => {
  const now = { date: TUE, minutes: 13 * 60 + 5 };
  const s = freeSlots({ salon, staff, service: cut, date: TUE, staffId: "emma", busy: [], now });
  assert.equal(s[0].start, 14 * 60 + 15);
});

test("past dates and dates beyond the window are not bookable", () => {
  assert.deepEqual(freeSlots({ salon, staff, service: cut, date: TUE, staffId: "emma", busy: [], now: { date: "2026-12-09", minutes: 0 } }), []);
  assert.deepEqual(freeSlots({ salon, staff, service: cut, date: TUE, staffId: "emma", busy: [], now: { date: "2026-09-01", minutes: 0 } }), []);
});

test("deposit rules", () => {
  const rule = [[0, 1000], [6000, 2000]];
  assert.equal(depositFor(rule, 4800), 1000);
  assert.equal(depositFor(rule, 6000), 2000);
  assert.equal(depositFor(rule, 800), 800);
  assert.equal(depositFor(null, 5000), 0);
});

test("UK time: GMT in winter, BST in summer", () => {
  assert.deepEqual(localNow("Europe/London", new Date("2026-12-08T09:30:00Z")), { date: "2026-12-08", minutes: 570 });
  assert.deepEqual(localNow("Europe/London", new Date("2026-07-08T23:30:00Z")), { date: "2026-07-09", minutes: 30 });
  assert.equal(localToUtc("2026-07-09", 600, "Europe/London").toISOString(), "2026-07-09T09:00:00.000Z");
  assert.equal(localToUtc("2026-12-08", 600, "Europe/London").toISOString(), "2026-12-08T10:00:00.000Z");
});

test("date helpers", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(isDate("2026-02-30"), false);
  assert.equal(isDate("2026-02-28"), true);
});
