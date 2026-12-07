// Salon dashboard: talks to /api/owner/* on the same origin (login cookie).
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const pounds = (p) => `£${((p || 0) / 100).toFixed((p || 0) % 100 ? 2 : 0)}`;
  const dur = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);
  const niceDate = (d, o) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...(o || { weekday: "long", day: "numeric", month: "long" }) });
  const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
  const PPM = 1.5;

  let me = null, cfg = null, cur = null, dayData = null;
  const modal = $("modal"), card = $("modal-card");

  async function api(path, opts = {}) {
    const res = await fetch(path, { credentials: "same-origin", ...opts,
      headers: opts.body ? { "Content-Type": "application/json" } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !path.endsWith("/login")) { showLogin(); throw new Error("Please log in."); }
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }
  function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2800); }
  function close() { modal.classList.remove("open"); }

  function showLogin() { $("app").hidden = true; $("login").hidden = false; close(); }
  $("login-form").onsubmit = async (e) => {
    e.preventDefault(); $("l-err").textContent = "";
    try {
      await api("/api/owner/login", { method: "POST", body: { email: $("l-email").value, password: $("l-pass").value } });
      $("l-pass").value = ""; start();
    } catch (err) { $("l-err").textContent = err.message; }
  };
  $("logout").onclick = async () => { await api("/api/owner/logout", { method: "POST", body: {} }).catch(() => {}); showLogin(); };

  async function start() {
    me = await api("/api/owner/me");
    cfg = me.salon;
    document.documentElement.style.setProperty("--accent", cfg.accent || "#1d1916");
    document.title = `${cfg.name} · dashboard`;
    $("salon-name").textContent = cfg.name;
    $("who").textContent = me.owner.name || me.owner.email;
    cur = cur || me.today;
    const notes = [];
    if (!me.deposits_ready) notes.push("Deposits are off: online bookings are confirmed without a deposit until card payments are connected.");
    if (!me.sms_ready) notes.push("Text reminders are off: use the WhatsApp button on each booking to send a reminder.");
    $("notices").innerHTML = notes.map((n) => `<div class="notice">${esc(n)}</div>`).join("");
    $("login").hidden = true; $("app").hidden = false;
    render();
  }

  const staffById = (id) => cfg.staff.find((s) => s.id === id) || { name: "?", color: "#888" };
  const hoursOn = (d) => { const h = cfg.hours[String(weekday(d))]; return Array.isArray(h) ? h : null; };

  async function render() {
    $("day-title").textContent = cur === me.today ? `Today · ${niceDate(cur, { weekday: "short", day: "numeric", month: "short" })}` : niceDate(cur);
    $("pick").value = cur;
    try { dayData = await api(`/api/owner/day?date=${cur}`); } catch (e) { return; }
    const { stats, month, bookings } = dayData;
    $("month").innerHTML = `
      <div><small>${niceDate(cur, { month: "long" })}: booked online</small><b>${month.online}</b></div>
      <div><small>Deposits secured</small><b>${pounds(month.deposits_pence)}</b></div>
      <div><small>Commission saved</small><b>${pounds(month.saved_pence)}</b></div>
      <p>${month.new_online} new client${month.new_online === 1 ? "" : "s"} booked online this month. Through a booking marketplace app, about ${Math.round(month.marketplace_fee * 100)}% of each first bill would have gone in commission.</p>`;
    $("stats").innerHTML = `
      <div class="stat"><small>Appointments</small><b>${stats.appointments}</b></div>
      <div class="stat"><small>Expected takings</small><b>${pounds(stats.takings_pence)}</b></div>
      <div class="stat"><small>Booked online</small><b>${Math.round(stats.online_share * 100)}%</b></div>
      <div class="stat"><small>Next 7 days</small><b>${stats.next_7_days}</b></div>`;

    const h = hoursOn(cur);
    const wd = weekday(cur);
    const staff = cfg.staff.filter((s) => s.days.includes(wd) || bookings.some((b) => b.staff_id === s.id));
    if (!h || !staff.length) { $("cal").innerHTML = `<div class="closed">The salon is closed on this day.</div>`; return; }
    const height = (h[1] - h[0]) * PPM;
    const cols = `56px repeat(${staff.length}, minmax(0, 1fr))`;
    const lines = `repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px ${60 * PPM}px)`;
    let times = "";
    for (let m = Math.ceil(h[0] / 60) * 60; m < h[1]; m += 60) times += `<span style="top:${(m - h[0]) * PPM}px">${hhmm(m)}</span>`;
    const colHtml = staff.map((s) => `
      <div class="col" data-staff="${esc(s.id)}" style="height:${height}px;background:${lines};background-position:0 ${((60 - (h[0] % 60)) % 60) * PPM}px">
        ${bookings.filter((b) => b.staff_id === s.id).map((b) => `
          <div class="appt ${b.kind === "block" ? "block" : ""} ${b.status === "pending" ? "pending" : ""}" data-id="${esc(b.id)}"
            style="top:${(b.start_min - h[0]) * PPM + 1}px;height:${Math.max(b.duration_min * PPM - 2, 18)}px;background:${esc(s.color)}">
            ${b.kind === "block" ? `<b>${esc(b.name || "Blocked")}</b>${hhmm(b.start_min)}–${hhmm(b.start_min + b.duration_min)}`
              : `${b.source === "online" ? '<span class="tag" title="Booked online"></span>' : ""}<b>${hhmm(b.start_min)} ${esc(b.name)}</b>${esc(b.service || "")}${b.status === "pending" ? " · waiting for deposit" : ""}`}
          </div>`).join("")}
      </div>`).join("");
    const now = new Date(), nm = now.getHours() * 60 + now.getMinutes();
    const nowLine = cur === me.today && nm >= h[0] && nm <= h[1] ? `<div class="now" style="top:${(nm - h[0]) * PPM}px"></div>` : "";
    $("cal").innerHTML = `
      <div class="cal-head" style="grid-template-columns:${cols}"><div></div>${staff.map((s) => `<div><span class="dot" style="background:${esc(s.color)}"></span>${esc(s.name)}</div>`).join("")}</div>
      <div class="cal-body" style="grid-template-columns:${cols};position:relative"><div class="times" style="height:${height}px">${times}</div>${colHtml}
        <div style="position:absolute;left:56px;right:0;top:0">${nowLine}</div></div>`;
    $("cal").querySelectorAll(".col").forEach((c) => c.addEventListener("click", (e) => {
      if (e.target !== c) return;
      openNew({ staff: c.dataset.staff, start: h[0] + Math.floor(e.offsetY / PPM / 15) * 15 });
    }));
    $("cal").querySelectorAll(".appt").forEach((a) => a.addEventListener("click", () => openView(a.dataset.id)));
  }

  function timeOptions(sel) {
    const h = hoursOn(cur) || [540, 1080];
    let o = "";
    for (let m = h[0]; m < h[1]; m += 15) o += `<option value="${m}" ${m === sel ? "selected" : ""}>${hhmm(m)}</option>`;
    return o;
  }

  function openNew({ staff, start } = {}) {
    if (!hoursOn(cur)) return toast("The salon is closed on this day.");
    const working = cfg.staff.filter((s) => s.days.includes(weekday(cur)));
    if (!working.length) return toast("Nobody works on this day.");
    staff = staff || working[0].id; start = start ?? hoursOn(cur)[0];
    let mode = "booking";
    const draw = () => {
      card.innerHTML = `<h3>${mode === "booking" ? "New booking" : "Block time"}</h3>
        <div class="seg"><button data-m="booking" class="${mode === "booking" ? "on" : ""}">Booking</button><button data-m="block" class="${mode === "block" ? "on" : ""}">Block time</button></div>
        <div class="row2">
          <div class="field"><label>With</label><select id="n-staff">${cfg.staff.map((s) => `<option value="${esc(s.id)}" ${s.id === staff ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></div>
          <div class="field"><label>Start</label><select id="n-start">${timeOptions(start)}</select></div>
        </div>
        ${mode === "booking" ? `
          <div class="field"><label>Service</label><select id="n-svc">${cfg.services.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} · ${dur(s.duration_min)} · ${pounds(s.price_pence)}</option>`).join("")}</select></div>
          <div class="field"><label>Client name</label><input id="n-name"></div>
          <div class="field"><label>Mobile</label><input id="n-phone" type="tel"></div>
          <label class="chk"><input type="checkbox" id="n-new"> New client</label>`
        : `<div class="row2"><div class="field"><label>Duration</label><select id="n-dur">${[15, 30, 45, 60, 90, 120, 240, 480].map((d) => `<option value="${d}" ${d === 60 ? "selected" : ""}>${dur(d)}</option>`).join("")}</select></div>
           <div class="field"><label>Reason</label><input id="n-reason" placeholder="Lunch, training…"></div></div>`}
        <p class="err" id="n-err"></p>
        <div class="actions"><button class="btn ghost small" id="n-cancel">Cancel</button><button class="btn small" id="n-save">Save</button></div>`;
      card.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => { staff = $("n-staff").value; start = Number($("n-start").value); mode = b.dataset.m; draw(); });
      $("n-cancel").onclick = close;
      $("n-save").onclick = async () => {
        const body = { kind: mode, date: cur, staff: $("n-staff").value, start: Number($("n-start").value) };
        if (mode === "booking") Object.assign(body, { service: $("n-svc").value, name: $("n-name").value, phone: $("n-phone").value, new_client: $("n-new").checked });
        else Object.assign(body, { duration: Number($("n-dur").value), reason: $("n-reason").value });
        try { await api("/api/owner/bookings", { method: "POST", body }); close(); render(); toast(mode === "booking" ? "Booking added." : "Time blocked. It won't show online."); }
        catch (e) { $("n-err").textContent = e.message; }
      };
    };
    draw(); modal.classList.add("open");
  }

  function openView(id) {
    const b = dayData.bookings.find((x) => x.id === id);
    if (!b) return;
    const st = staffById(b.staff_id);
    if (b.kind === "block") {
      card.innerHTML = `<h3>${esc(b.name)}</h3><div class="recap"><div><span>With</span><b>${esc(st.name)}</b></div>
        <div><span>Time</span><b>${hhmm(b.start_min)}–${hhmm(b.start_min + b.duration_min)}</b></div></div>
        <div class="actions"><button class="btn ghost small" id="v-close">Close</button><button class="btn danger small" id="v-del">Remove block</button></div>`;
    } else {
      const dep = b.deposit_status === "paid" ? `${pounds(b.deposit_pence)} paid online` : b.deposit_status === "pending" ? "waiting for payment" : b.deposit_status === "refunded" ? "refunded" : "none";
      card.innerHTML = `<h3>${esc(b.name)}</h3>
        <div class="recap">
          <div><span>Service</span><b>${esc(b.service)}</b></div>
          <div><span>When</span><b>${niceDate(b.date, { weekday: "short", day: "numeric", month: "short" })}, ${hhmm(b.start_min)}–${hhmm(b.start_min + b.duration_min)}</b></div>
          <div><span>With</span><b>${esc(st.name)}</b></div>
          <div><span>Price</span><b>${pounds(b.price_pence)}</b></div>
          <div><span>Deposit</span><b>${dep}</b></div>
          ${b.new_client ? `<div><span>Client</span><b>New client</b></div>` : ""}
          <div><span>Mobile</span><b>${b.phone ? `<a href="tel:${esc(b.phone)}">${esc(b.phone)}</a>` : "–"}</b></div>
          ${b.email ? `<div><span>Email</span><b>${esc(b.email)}</b></div>` : ""}
          <div><span>Booked</span><b>${b.source === "online" ? "Online" : "By the salon"}</b></div>
          ${b.notes ? `<div><span>Notes</span><b>${esc(b.notes)}</b></div>` : ""}
          ${b.reminder_sent ? `<div><span>Reminder</span><b>Sent</b></div>` : ""}
        </div>
        ${b.deposit_status === "paid" ? `<label class="chk"><input type="checkbox" id="v-refund"> Refund the deposit if I cancel</label>` : ""}
        <p class="err" id="v-err"></p>
        <div class="actions">
          ${b.phone ? `<button class="btn ghost small" id="v-remind">${me.sms_ready ? "Send reminder text" : "WhatsApp reminder"}</button>` : ""}
          <button class="btn danger small" id="v-del">Cancel booking</button>
          <button class="btn small" id="v-close">Close</button>
        </div>`;
      const r = $("v-remind");
      if (r) r.onclick = async () => {
        if (!me.sms_ready && b.wa) { window.open(b.wa, "_blank", "noopener"); return; }
        try { const res = await api(`/api/owner/bookings/${b.id}/remind`, { method: "POST", body: {} });
          if (res.wa) window.open(res.wa, "_blank", "noopener"); else toast(res.sent ? "Reminder sent." : "Could not send the text."); }
        catch (e) { $("v-err").textContent = e.message; }
      };
    }
    $("v-close").onclick = close;
    $("v-del").onclick = () => confirmCancel(b);
    modal.classList.add("open");
  }

  function confirmCancel(b) {
    const refund = !!($("v-refund") && $("v-refund").checked);
    const what = b.kind === "block" ? "Remove this block?" : `Cancel ${esc(b.name)}'s booking? The time becomes free online again.${refund ? " The deposit will be refunded." : ""}`;
    card.innerHTML = `<h3>Are you sure?</h3><p>${what}</p><p class="err" id="c-err"></p>
      <div class="actions"><button class="btn ghost small" id="c-no">Go back</button><button class="btn danger small" id="c-yes">${b.kind === "block" ? "Remove" : "Cancel booking"}</button></div>`;
    $("c-no").onclick = () => openView(b.id);
    $("c-yes").onclick = async () => {
      try { const r = await api(`/api/owner/bookings/${b.id}/cancel`, { method: "POST", body: { refund } }); close(); render();
        toast(b.kind === "block" ? "Block removed." : r.refunded ? "Cancelled and deposit refunded." : "Booking cancelled."); }
      catch (e) { $("c-err").textContent = e.message; }
    };
  }

  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  $("prev").onclick = () => { cur = addDays(cur, -1); render(); };
  $("next").onclick = () => { cur = addDays(cur, 1); render(); };
  $("today").onclick = () => { cur = me.today; render(); };
  $("pick").onchange = (e) => { if (e.target.value) { cur = e.target.value; render(); } };
  $("add-btn").onclick = () => openNew();
  setInterval(() => { if (!$("app").hidden && !modal.classList.contains("open") && document.visibilityState === "visible") render(); }, 60000);

  start().catch(() => showLogin());
})();
