/*
 * RED Web Studio booking widget.
 * On the salon's website:
 *   <script src="https://BOOKING-HOST/widget.js" data-salon="willow-thames" defer></script>
 *   <button data-rb-book>Book now</button>              (optional: data-rb-service="cut-f" data-rb-staff="emma")
 * or from code: RedBooking.open({ service: "cut-f" }).
 * Everything renders inside a Shadow DOM, so the salon's own CSS and ours never clash.
 */
(function () {
  "use strict";
  const script = document.currentScript || document.querySelector("script[data-salon]");
  const SALON = script && script.dataset.salon;
  const API = new URL(script.src).origin;
  if (!SALON) return console.error("RED booking: add data-salon to the script tag");

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const pounds = (p) => `£${(p / 100).toFixed(p % 100 ? 2 : 0)}`;
  const dur = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);
  const niceDate = (d, o) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...(o || { weekday: "long", day: "numeric", month: "long" }) });
  const depositFor = (rule, price) => { if (!rule) return 0; let d = 0; for (const [f, a] of rule) if (price >= f) d = a; return Math.min(d, price); };
  const canDo = (st, id) => !st.services || st.services.includes(id);

  async function api(path, opts) {
    const res = await fetch(API + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong. Please try again."), { status: res.status });
    return data;
  }

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .ov { position: fixed; inset: 0; background: rgba(20,18,16,.5); display: none; justify-content: flex-end; z-index: 2147483000;
    font-family: var(--rb-font); color: #1d1916; font-size: 15px; line-height: 1.45; }
  .ov.open { display: flex; }
  .panel { background: #fbf8f3; width: 100%; max-width: 480px; height: 100%; display: flex; flex-direction: column; animation: slide .3s ease both; }
  @keyframes slide { from { transform: translateX(40px); opacity: 0; } }
  .head { display: flex; align-items: center; gap: 10px; padding: 18px 20px; border-bottom: 1px solid #e4dccf; }
  .head h3 { flex: 1; margin: 0; font-size: 20px; font-weight: 600; }
  .head small { display: block; font-size: 12px; color: #706860; font-weight: 400; }
  .icon { width: 38px; height: 38px; border-radius: 50%; border: 1px solid #e4dccf; background: #fff; cursor: pointer; font-size: 18px; color: inherit; }
  .bar { height: 3px; background: #e4dccf; } .bar i { display: block; height: 100%; background: var(--rb-accent); transition: width .3s; }
  .body { flex: 1; overflow-y: auto; padding: 20px; }
  .foot { border-top: 1px solid #e4dccf; padding: 14px 20px; display: flex; gap: 12px; align-items: center; background: #fff; }
  .foot .sum { flex: 1; font-size: 13px; color: #706860; } .foot .sum b { display: block; color: #1d1916; font-size: 14px; }
  .btn { background: var(--rb-accent); color: #fff; border: 0; border-radius: 999px; padding: 12px 22px; font: inherit; font-weight: 600; cursor: pointer; }
  .btn:disabled { opacity: .45; cursor: default; }
  .btn.ghost { background: #fff; color: #1d1916; border: 1px solid #d8cfc2; }
  .cat { font-size: 12px; letter-spacing: .12em; text-transform: uppercase; color: #706860; margin: 18px 0 8px; } .cat:first-child { margin-top: 0; }
  .opt { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; background: #fff; border: 1px solid #e4dccf;
    border-radius: 12px; padding: 13px 14px; margin-bottom: 8px; font: inherit; color: inherit; cursor: pointer; }
  .opt:hover { border-color: var(--rb-accent); } .opt .g { flex: 1; } .opt .t { font-weight: 600; } .opt .s { font-size: 13px; color: #706860; }
  .av { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; flex: none; }
  .days { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 6px; margin-bottom: 14px; }
  .day { flex: none; width: 56px; padding: 8px 0; border-radius: 12px; border: 1px solid #e4dccf; background: #fff; font: inherit; color: inherit; cursor: pointer; text-align: center; }
  .day small { display: block; font-size: 11px; color: #706860; } .day b { font-size: 18px; }
  .day.sel { background: var(--rb-accent); border-color: var(--rb-accent); color: #fff; } .day.sel small { color: #fff; }
  .day:disabled { opacity: .35; cursor: default; }
  .grp h5 { margin: 14px 0 8px; font-size: 13px; color: #706860; font-weight: 600; }
  .slots { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 8px; }
  .slot { padding: 10px 0; border-radius: 10px; border: 1px solid #e4dccf; background: #fff; font: inherit; color: inherit; cursor: pointer; }
  .slot.sel { background: var(--rb-accent); border-color: var(--rb-accent); color: #fff; }
  .recap { background: #f3ede4; border-radius: 12px; padding: 14px 16px; margin-bottom: 18px; }
  .recap div { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; } .recap span { color: #706860; } .recap b { text-align: right; }
  label.f { display: block; font-size: 13px; font-weight: 600; margin: 12px 0 5px; }
  input[type=text], input[type=tel], input[type=email], textarea { width: 100%; padding: 11px 12px; border: 1px solid #d8cfc2; border-radius: 10px; font: inherit; background: #fff; color: inherit; }
  .chk { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; color: #4f4842; margin: 10px 0; } .chk input { margin-top: 3px; accent-color: var(--rb-accent); }
  .err { color: #b0413e; font-size: 14px; min-height: 20px; margin: 8px 0 0; }
  .hp { position: absolute; left: -9999px; width: 1px; height: 1px; overflow: hidden; }
  .center { text-align: center; padding: 30px 0 10px; }
  .tick { width: 72px; height: 72px; border-radius: 50%; border: 2px solid var(--rb-accent); color: var(--rb-accent); display: grid; place-items: center; font-size: 32px; margin: 0 auto 14px; }
  .center h4 { font-size: 26px; margin: 0 0 6px; } .muted { color: #706860; }
  .links { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin-top: 16px; }
  .links a { color: inherit; font-size: 14px; }
  .spin { width: 28px; height: 28px; border: 3px solid #e4dccf; border-top-color: var(--rb-accent); border-radius: 50%; animation: r 1s linear infinite; margin: 40px auto; }
  @keyframes r { to { transform: rotate(360deg); } }
  @media (max-width: 520px) { .panel { max-width: none; } }`;

  const host = document.createElement("div");
  host.setAttribute("data-red-booking", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${CSS}</style>
    <div class="ov" part="overlay" role="dialog" aria-modal="true" aria-labelledby="rb-title">
      <div class="panel">
        <div class="head"><button class="icon" id="back" aria-label="Back">‹</button><h3 id="rb-title"></h3><button class="icon" id="close" aria-label="Close">×</button></div>
        <div class="bar"><i id="prog"></i></div>
        <div class="body" id="body"></div>
        <div class="foot" id="foot"></div>
      </div>
    </div>`;
  const $ = (id) => root.getElementById(id);
  const ov = root.querySelector(".ov"), body = $("body"), foot = $("foot");

  let cfg = null, cfgPromise = null;
  const S = {};
  const STEPS = ["Choose a service", "Choose a stylist", "Pick a time", "Your details"];

  function loadConfig() {
    cfgPromise = cfgPromise || api(`/api/salons/${SALON}`).then((c) => {
      cfg = c;
      host.style.setProperty("--rb-accent", c.accent || "#1d1916");
      host.style.setProperty("--rb-font", getComputedStyle(document.body).fontFamily || "system-ui, sans-serif");
      return c;
    });
    return cfgPromise;
  }

  function show() { ov.classList.add("open"); document.documentElement.style.overflow = "hidden"; }
  function close() { ov.classList.remove("open"); document.documentElement.style.overflow = ""; }
  function title(t, small) { $("rb-title").innerHTML = `${esc(t)}<small>${esc(cfg ? cfg.name : "")}${small ? ` · ${esc(small)}` : ""}</small>`; }
  function progress(step) { $("prog").style.width = `${(step / 5) * 100}%`; $("back").style.visibility = step <= 4 && S.history && S.history.length ? "visible" : "hidden"; }
  function loading() { body.innerHTML = `<div class="spin"></div>`; foot.style.display = "none"; }
  function footer(label, enabled, onNext) {
    const sv = S.service && cfg.services.find((s) => s.id === S.service);
    const bits = [];
    if (sv) bits.push(`<b>${esc(sv.name)} · ${pounds(sv.price_pence)}</b>`);
    if (S.slot) bits.push(`${niceDate(S.date, { weekday: "short", day: "numeric", month: "short" })} at ${hhmm(S.slot.start)} with ${esc(staffName(S.slot.staff))}`);
    foot.innerHTML = `<div class="sum">${bits.join("") || "&nbsp;"}</div>${label ? `<button class="btn" id="next" ${enabled ? "" : "disabled"}>${esc(label)}</button>` : ""}`;
    foot.style.display = bits.length || label ? "" : "none";
    if (label) $("next").onclick = onNext;
  }
  const staffName = (id) => (cfg.staff.find((s) => s.id === id) || {}).name || "";

  async function open(opts = {}) {
    show(); loading(); progress(1); $("rb-title").textContent = "Book";
    try { await loadConfig(); } catch (e) { body.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    Object.assign(S, { service: opts.service || null, staff: opts.staff || "any", date: null, slot: null, history: [] });
    if (S.service && !cfg.services.some((s) => s.id === S.service)) S.service = null;
    go(S.service ? (S.staff === "any" ? 2 : 3) : 1, true);
  }

  function go(step, fresh) {
    if (!fresh && S.step) S.history.push(S.step);
    S.step = step; progress(step); body.scrollTop = 0;
    ({ 1: stepService, 2: stepStaff, 3: stepTime, 4: stepDetails })[step]();
  }
  function back() { const p = S.history.pop(); if (p) { S.step = p; progress(p); ({ 1: stepService, 2: stepStaff, 3: stepTime, 4: stepDetails })[p](); } }

  function stepService() {
    title(STEPS[0]);
    const usable = cfg.services.filter((s) => S.staff === "any" || canDo(cfg.staff.find((x) => x.id === S.staff) || {}, s.id));
    const cats = [...new Set(usable.map((s) => s.category))];
    body.innerHTML = cats.map((c) => `<div class="cat">${esc(c)}</div>` + usable.filter((s) => s.category === c).map((s) => `
      <button class="opt" data-s="${esc(s.id)}"><div class="g"><div class="t">${esc(s.name)}</div><div class="s">${dur(s.duration_min)}</div></div><b>${pounds(s.price_pence)}</b></button>`).join("")).join("");
    body.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => { S.service = b.dataset.s; S.slot = null; go(S.staff === "any" ? 2 : 3); });
    footer(null);
  }

  function stepStaff() {
    title(STEPS[1]);
    const list = cfg.staff.filter((s) => canDo(s, S.service));
    body.innerHTML = `<button class="opt" data-st="any"><div class="av" style="background:#bdb2a4">★</div><div class="g"><div class="t">Anyone available</div><div class="s">Most availability</div></div></button>` +
      list.map((s) => `<button class="opt" data-st="${esc(s.id)}"><div class="av" style="background:${esc(s.color)}">${esc(s.name[0])}</div><div class="g"><div class="t">${esc(s.name)}</div><div class="s">${esc(s.role || "")}</div></div></button>`).join("");
    body.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { S.staff = b.dataset.st; S.slot = null; S.date = null; go(3); });
    footer(null);
  }

  async function stepTime() {
    title(STEPS[2]); loading();
    try {
      const q = `service=${encodeURIComponent(S.service)}&staff=${encodeURIComponent(S.staff)}`;
      if (!S.days || S.daysKey !== q) { S.days = (await api(`/api/salons/${SALON}/days?${q}`)).days; S.daysKey = q; }
      if (!S.date || !S.days.some((d) => d.date === S.date && d.slots)) S.date = (S.days.find((d) => d.slots) || S.days[0] || {}).date;
      const slots = S.date ? (await api(`/api/salons/${SALON}/slots?${q}&date=${S.date}`)).slots : [];
      if (S.step !== 3) return;
      const groups = [["Morning", 0, 720], ["Afternoon", 720, 1020], ["Evening", 1020, 1440]]
        .map(([l, a, z]) => [l, slots.filter((s) => s.start >= a && s.start < z)]).filter(([, s]) => s.length);
      body.innerHTML = `<div class="days">${S.days.map((d) => `<button class="day ${d.date === S.date ? "sel" : ""}" data-d="${d.date}" ${d.slots ? "" : "disabled"}>
          <small>${niceDate(d.date, { weekday: "short" })}</small><b>${Number(d.date.slice(8))}</b></button>`).join("")}</div>
        <div class="muted">${S.date ? niceDate(S.date) : ""}</div>
        ${groups.length ? groups.map(([l, s]) => `<div class="grp"><h5>${l}</h5><div class="slots">${s.map((x) =>
          `<button class="slot ${S.slot && S.slot.start === x.start ? "sel" : ""}" data-t="${x.start}" data-who="${esc(x.staff)}">${hhmm(x.start)}</button>`).join("")}</div></div>`).join("")
          : `<p class="muted">No times left on this day. Try another date.</p>`}`;
      const sel = body.querySelector(".day.sel"); if (sel) sel.scrollIntoView({ inline: "center", block: "nearest" });
      body.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => { S.date = b.dataset.d; S.slot = null; stepTime(); });
      body.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => {
        S.slot = { start: Number(b.dataset.t), staff: b.dataset.who };
        body.querySelectorAll(".slot").forEach((x) => x.classList.toggle("sel", x === b));
        footer("Continue", true, () => go(4));
      });
      footer("Continue", !!S.slot, () => go(4));
    } catch (e) { body.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }

  function stepDetails() {
    title(STEPS[3]);
    const sv = cfg.services.find((s) => s.id === S.service);
    const dep = depositFor(cfg.deposit_rule, sv.price_pence);
    body.innerHTML = `
      <div class="recap">
        <div><span>Service</span><b>${esc(sv.name)}</b></div>
        <div><span>When</span><b>${niceDate(S.date, { weekday: "short", day: "numeric", month: "short" })}, ${hhmm(S.slot.start)}</b></div>
        <div><span>With</span><b>${esc(staffName(S.slot.staff))}</b></div>
        <div><span>Price</span><b>${pounds(sv.price_pence)}</b></div>
        ${dep ? `<div><span>Deposit now</span><b>${pounds(dep)}, rest in the salon</b></div>` : ""}
      </div>
      <form id="f" novalidate>
        <label class="f" for="n">Full name</label><input id="n" type="text" autocomplete="name">
        <label class="f" for="p">Mobile number</label><input id="p" type="tel" autocomplete="tel" placeholder="07…">
        <label class="f" for="e">Email (optional)</label><input id="e" type="email" autocomplete="email">
        <label class="f" for="o">Anything we should know? (optional)</label><textarea id="o" rows="2"></textarea>
        <div class="hp" aria-hidden="true"><input id="company" tabindex="-1" autocomplete="off"></div>
        <label class="chk"><input type="checkbox" id="new"> This is my first visit</label>
        <label class="chk"><input type="checkbox" id="rem" checked> Remind me the day before</label>
        <label class="chk"><input type="checkbox" id="agree"> ${dep
          ? `I agree to the cancellation policy: the deposit is refunded if I cancel at least ${cfg.cancel_hours} hours before.`
          : `I agree to give at least ${cfg.cancel_hours} hours' notice if I need to cancel.`}</label>
        <p class="err" id="err"></p>
      </form>`;
    footer(dep ? `Pay ${pounds(dep)} deposit` : "Confirm booking", true, submit);
  }

  async function submit() {
    const v = (id) => $(id).value.trim();
    const err = $("err");
    if (v("n").length < 2) return (err.textContent = "Please enter your name.");
    if (v("p").replace(/\D/g, "").length < 10) return (err.textContent = "Please enter a valid mobile number.");
    if (!$("agree").checked) return (err.textContent = "Please accept the cancellation policy.");
    const btn = $("next"); btn.disabled = true; btn.textContent = "One moment…"; err.textContent = "";
    try {
      const r = await api(`/api/salons/${SALON}/bookings`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service: S.service, staff: S.slot.staff, date: S.date, start: S.slot.start, name: v("n"), phone: v("p"),
          email: v("e"), notes: v("o"), company: v("company"), new_client: $("new").checked, reminder: $("rem").checked, agree: true,
          return_url: location.href }),
      });
      if (r.checkout_url) { location.href = r.checkout_url; return; }
      done(r.id, r.token);
    } catch (e) {
      err.textContent = e.message; btn.disabled = false; btn.textContent = "Try again";
      if (e.status === 409) { S.slot = null; setTimeout(() => go(3), 1400); }
    }
  }

  async function done(id, token, cancelledPayment) {
    show(); loading(); progress(5); $("back").style.visibility = "hidden";
    try {
      await loadConfig();
      let b, tries = 0;
      do {
        b = await api(`/api/bookings/${id}?t=${encodeURIComponent(token)}`);
        if (b.status !== "pending" || cancelledPayment) break;
        await new Promise((r) => setTimeout(r, 1500));
      } while (++tries < 8);
      const manage = `${API}/manage?b=${id}&t=${encodeURIComponent(token)}`;
      if (b.status === "confirmed") {
        title("You're booked in!");
        body.innerHTML = `<div class="center"><div class="tick">✓</div><h4>See you soon</h4>
          <p class="muted">${niceDate(b.date)} at <b>${hhmm(b.start_min)}</b></p></div>
          <div class="recap"><div><span>Service</span><b>${esc(b.service)}</b></div><div><span>With</span><b>${esc(b.staff)}</b></div>
          ${b.deposit_status === "paid" ? `<div><span>Deposit paid</span><b>${pounds(b.deposit_pence)}</b></div><div><span>To pay in salon</span><b>${pounds(b.price_pence - b.deposit_pence)}</b></div>`
            : `<div><span>Price</span><b>${pounds(b.price_pence)}</b></div>`}
          <div><span>Where</span><b>${esc(b.salon.address || "")}</b></div></div>
          <div class="links"><a href="${API}/api/bookings/${id}/calendar.ics?t=${encodeURIComponent(token)}">Add to calendar</a><a href="${manage}" target="_blank" rel="noopener">View or cancel</a></div>
          <p class="muted" style="font-size:13px;margin-top:18px">Save the "View or cancel" link: it's how you change your booking.</p>`;
      } else if (b.status === "pending" && !cancelledPayment) {
        title("Almost there");
        body.innerHTML = `<div class="center"><h4>Checking your payment…</h4><p class="muted">This can take a minute. <a href="${manage}">Check again</a></p></div>`;
      } else {
        title("Not booked");
        body.innerHTML = `<div class="center"><h4>Your booking isn't confirmed</h4><p class="muted">The deposit wasn't paid, so the time has been released.</p></div>`;
        if (b.status === "pending") api(`/api/bookings/${id}/cancel?t=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => {});
        footer("Book again", true, () => open());
        return;
      }
      footer("Done", true, close);
    } catch (e) { body.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }

  $("close").onclick = close;
  $("back").onclick = back;
  ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && ov.classList.contains("open")) close(); });
  document.addEventListener("click", (e) => {
    const t = e.target.closest && e.target.closest("[data-rb-book]");
    if (!t) return;
    e.preventDefault();
    open({ service: t.dataset.rbService, staff: t.dataset.rbStaff });
  });

  function init() {
    document.body.appendChild(host);
    const q = new URLSearchParams(location.search);
    if (q.get("rb") && q.get("rt")) {
      const id = q.get("rb"), token = q.get("rt"), cancelled = q.get("rc") === "1";
      ["rb", "rt", "rc"].forEach((k) => q.delete(k));
      history.replaceState(null, "", location.pathname + (q.toString() ? `?${q}` : "") + location.hash);
      done(id, token, cancelled);
    } else if (script.dataset.autoOpen !== undefined) open();
  }
  window.RedBooking = { open };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
