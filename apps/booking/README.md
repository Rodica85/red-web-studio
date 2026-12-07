# RED Booking

Online booking for salons, sold as a monthly add-on (£29/month per salon). One Cloudflare Worker and one D1 database
serve every salon: adding a salon is a few rows of data, not a new project.

| Part | Where | What it does |
|---|---|---|
| Booking widget | `public/widget.js` | One `<script>` tag on the salon's own website. Service → stylist → time → details → deposit. Shadow DOM, so site CSS can't clash. |
| Hosted booking page | `/book/<salon-id>` | For salons without a website, or for an Instagram/WhatsApp link. |
| Client's booking page | `/manage?b=…&t=…` | View, cancel (deposit refunded if ≥ `cancel_hours` before), add to calendar. |
| Owner dashboard | `/admin/` | Login, day calendar per stylist, month stats (online bookings, deposits, commission saved), phone bookings, blocked time, cancel/refund, reminders. |
| API | `src/index.js` | Availability, atomic double-booking protection, deposits, webhooks, hourly cron. |

## Add it to a salon's website

```html
<script src="https://BOOKING-HOST/widget.js" data-salon="willow-thames" defer></script>
<button data-rb-book>Book now</button>
<!-- optional: preselect -->
<button data-rb-book data-rb-service="bal" data-rb-staff="priya">Book a balayage with Priya</button>
```

## Run it locally

```bash
cd apps/booking
npm install
npm run db:local                       # create tables + the sample salon
node scripts/create-owner.mjs --salon willow-thames --email you@example.test --name "Emma"
npm run dev                            # http://localhost:8787/test.html, /admin/, /book/willow-thames
npm test                               # availability, deposit and time-zone rules
```

Deposits without a Stripe account: `node test/mock-stripe.mjs` plus a `.dev.vars` file with
`STRIPE_API_BASE=http://localhost:8799/v1`, `STRIPE_SECRET_KEY=sk_test_mock`, `STRIPE_WEBHOOK_SECRET=whsec_mock`, and
`UPDATE salons SET stripe_account='acct_test_mock'` in the local database. `/pay/<session>` in the mock plays the client paying.

## Go live (first time)

1. `npx wrangler d1 create red-booking` and put the id in `wrangler.jsonc`.
2. `npx wrangler d1 execute red-booking --remote --file=schema.sql`
3. `npx wrangler deploy`. Optionally route a subdomain (e.g. `book.redwebstudio.com`) to the Worker.
4. **Deposits (Stripe Connect).** RED Web Studio's Stripe account is the platform; each salon connects its own
   Stripe account, and deposits are charged directly on it (the money goes to the salon, never through RED).
   - `npx wrangler secret put STRIPE_SECRET_KEY` (platform secret key; use the test key first)
   - In Stripe: Connect → webhook endpoint `https://BOOKING-HOST/api/stripe/webhook`, "Events on connected accounts",
     events `checkout.session.completed` and `checkout.session.expired`; then `npx wrangler secret put STRIPE_WEBHOOK_SECRET`.
   - Per salon: `UPDATE salons SET stripe_account = 'acct_…' WHERE id = '…'`.
   Until both are set, bookings are confirmed with no deposit and the dashboard says so.
5. **SMS confirmations and reminders (optional).** `wrangler secret put` `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
   `TWILIO_FROM`, then `UPDATE salons SET sms_enabled = 1 WHERE id = '…'`. Reminders go out the day before, 10:00–20:00.
   Without SMS, each booking in the dashboard has a WhatsApp button with the reminder already written.

## Add a salon

Insert a row in `salons`, its `services` and `staff` (see `seed.sql` for the format: prices in pence, times in
minutes from midnight, weekdays 0 = Sunday), then create the owner's login with
`node scripts/create-owner.mjs --salon <id> --email <email> --name <name> --remote`.

## Not built yet

- Owner self-service for services, staff and opening hours (edited in the database for now).
- Moving a booking to another time (cancel and rebook for now).
- Automatic WhatsApp messages (needs the WhatsApp Business API and approved message templates).
- Charging salons the £29/month (use a Stripe subscription in RED's own Stripe account).
