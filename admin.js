(() => {
  "use strict";
  const C = window.SSA_CONFIG;
  const db = window.supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true, storage: window.sessionStorage } });
  const app = document.getElementById("app");
  const PAGE = 500;
  const VIEWS = [["overview", "Overview"], ["results", "Results"], ["voters", "Voters"], ["nominees", "Nominees"], ["settings", "Settings"]];

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === "class") el.className = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const isAdmin = (s) => s && s.user && s.user.app_metadata && s.user.app_metadata.role === "admin";
  const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const num = new Intl.NumberFormat();
  let toastTimer, refreshTimer = null, clockTimer = null, email = "";

  function toast(msg) {
    document.querySelectorAll(".toast").forEach((t) => t.remove());
    const t = h("div", { class: "toast", role: "status" }, msg);
    document.body.append(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 3500);
  }
  function ago(iso) {
    const s = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 1000));
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + " min ago";
    if (s < 86400) return Math.floor(s / 3600) + " h ago";
    return Math.floor(s / 86400) + " d ago";
  }

  // ---------- login ----------
  function showLogin(message) {
    clearInterval(refreshTimer); clearInterval(clockTimer);
    const em = h("input", { class: "input", id: "em", type: "email", autocomplete: "username", required: true, enterkeyhint: "next" });
    const pw = h("input", { class: "input", id: "pw", type: "password", autocomplete: "current-password", required: true, enterkeyhint: "go" });
    const eye = h("button", { class: "btn sm", type: "button", "aria-pressed": "false", on: { click: () => { const s = pw.type === "password"; pw.type = s ? "text" : "password"; eye.textContent = s ? "Hide" : "Show"; eye.setAttribute("aria-pressed", String(s)); } } }, "Show");
    const err = h("p", { class: "err", role: "alert" }, message || "");
    const go = h("button", { class: "btn primary", type: "submit" }, "Sign in");
    const form = h("form", { novalidate: true },
      h("div", { class: "brandrow" }, h("img", { src: "assets/shore-mark.webp", alt: "", width: "40", height: "40" }), h("h1", {}, "Awards admin")),
      h("div", { class: "field" }, h("label", { for: "em" }, "Email"), em),
      h("div", { class: "field" }, h("label", { for: "pw" }, "Password"), h("div", { class: "pwrow" }, pw, eye)),
      err, go);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!em.value.trim() || !pw.value) { err.textContent = "Enter your email and password."; return; }
      go.disabled = true; go.textContent = "Signing in…"; err.textContent = "";
      const { data, error } = await db.auth.signInWithPassword({ email: em.value.trim(), password: pw.value });
      go.disabled = false; go.textContent = "Sign in";
      if (error) { err.textContent = error.status === 429 ? "Too many attempts. Wait a minute and try again." : "That email or password is wrong."; return; }
      if (!isAdmin(data.session)) { await db.auth.signOut(); err.textContent = "This account is not an admin."; return; }
      email = data.session.user.email; showDash();
    });
    app.replaceChildren(h("div", { class: "a-login" }, form));
    em.focus();
  }

  // ---------- data ----------
  const D = { cats: [], names: {}, results: null, votes: [], more: false, q: "", closes: "" };
  const fetchVotes = (from) => db.from("votes").select("id,voter,category,nominee,created_at").order("created_at", { ascending: false }).range(from, from + PAGE - 1);

  async function loadAll() {
    const [ballot, res, votes] = await Promise.all([db.rpc("get_ballot"), db.rpc("admin_results"), fetchVotes(0)]);
    const bad = ballot.error || res.error || votes.error;
    if (bad) throw bad;
    D.cats = ballot.data.categories; D.closes = ballot.data.closes_at || "";
    D.names = {}; D.cats.forEach((c) => c.nominees.forEach((n) => (D.names[n.id] = n.name)));
    D.results = res.data; D.votes = votes.data; D.more = votes.data.length === PAGE;
  }
  const name = (id) => D.names[id] || id;
  const catName = (id) => (D.cats.find((c) => c.id === id) || { name: id }).name;

  function groupVoters() {
    const m = new Map();
    for (const v of D.votes) {
      const k = v.voter.trim().toLowerCase();
      if (!m.has(k)) m.set(k, { voter: v.voter.trim(), rows: [], last: v.created_at, first: v.created_at });
      const g = m.get(k); g.rows.push(v); if (v.created_at < g.first) g.first = v.created_at;
    }
    return [...m.values()];
  }

  // 24 hourly buckets ending now, and the same for the 24 hours before.
  function buckets(times) {
    const now = Date.now(), H = 3600e3, cur = new Array(24).fill(0), prev = new Array(24).fill(0);
    for (const iso of times) {
      const age = now - new Date(iso).getTime();
      if (age < 0) continue;
      if (age < 24 * H) cur[23 - Math.floor(age / H)] += 1;
      else if (age < 48 * H) prev[23 - Math.floor((age - 24 * H) / H)] += 1;
    }
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    return { cur, prevArr: prev, total: sum(cur), prev: sum(prev) };
  }
  function delta(cur, prev, ok) {
    if (!ok) return null;
    if (!prev && !cur) return h("span", { class: "pill flat" }, "no change");
    if (!prev) return h("span", { class: "pill" }, "+" + cur + " new");
    const p = Math.round((cur - prev) / prev * 100);
    return h("span", { class: "pill" + (p < 0 ? " down" : p === 0 ? " flat" : "") }, (p > 0 ? "+" : "") + p + "%");
  }
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v); return el; };
  let gid = 0;
  function mono(pts) {
    // Monotone cubic curve (no overshoot), same idea as d3's curveMonotoneX.
    const n = pts.length;
    if (n < 2) return "";
    const dx = [], dy = [], m = [];
    for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; dy[i] = pts[i + 1][1] - pts[i][1]; m[i] = dy[i] / dx[i]; }
    const t = [m[0]];
    for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    t[n - 1] = m[n - 2];
    for (let i = 0; i < n - 1; i++) {
      if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
      const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
      if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
    }
    let d = "M" + pts[0][0].toFixed(1) + " " + pts[0][1].toFixed(1);
    for (let i = 0; i < n - 1; i++) {
      const h3 = dx[i] / 3;
      d += " C" + (pts[i][0] + h3).toFixed(1) + " " + (pts[i][1] + t[i] * h3).toFixed(1) + " " + (pts[i + 1][0] - h3).toFixed(1) + " " + (pts[i + 1][1] - t[i + 1] * h3).toFixed(1) + " " + pts[i + 1][0].toFixed(1) + " " + pts[i + 1][1].toFixed(1);
    }
    return d;
  }
  // Area chart: smooth filled line for now, dashed line for the period before, dashed grid, crosshair with dots and a tooltip.
  function area(cur, prev, labels, unit, tall) {
    const W = 400, Hh = tall ? 180 : 104, pad = 4, max = Math.max(1, ...cur, ...prev);
    const x = (i) => pad + i * (W - pad * 2) / (cur.length - 1), y = (v) => Hh - pad - (v / max) * (Hh - pad * 2 - 8);
    const id = "g" + (++gid);
    const pts = (a) => a.map((v, i) => [x(i), y(v)]);
    const box = h("div", { class: "chart" + (tall ? " tall" : ""), role: "img", "aria-label": unit + ", " + cur.length + " points, highest " + max });
    const s = svg("svg", { viewBox: "0 0 " + W + " " + Hh, preserveAspectRatio: "none" });
    const defs = svg("defs"), lg = svg("linearGradient", { id, x1: "0", y1: "0", x2: "0", y2: "1" });
    lg.append(svg("stop", { offset: "0", "stop-color": "#fafafa", "stop-opacity": "0.28" }), svg("stop", { offset: "0.7", "stop-color": "#fafafa", "stop-opacity": "0.04" }), svg("stop", { offset: "1", "stop-color": "#fafafa", "stop-opacity": "0" }));
    defs.append(lg); s.append(defs);
    for (let k = 1; k <= 3; k++) s.append(svg("line", { x1: 0, x2: W, y1: Hh * k / 4, y2: Hh * k / 4, class: "grid" }));
    if (prev && prev.some((v) => v)) s.append(svg("path", { d: mono(pts(prev)), class: "prev", "vector-effect": "non-scaling-stroke" }));
    const curD = mono(pts(cur));
    s.append(svg("path", { d: curD + " L" + x(cur.length - 1) + " " + Hh + " L" + x(0) + " " + Hh + " Z", fill: "url(#" + id + ")" }));
    s.append(svg("path", { d: curD, class: "cur", "vector-effect": "non-scaling-stroke" }));
    const cross = h("i", { class: "cross", hidden: true }), dot = h("i", { class: "dot", hidden: true }), tip = h("div", { class: "tip", hidden: true });
    const axis = h("div", { class: "axis", "aria-hidden": "true" }, h("span", {}, labels[0]), h("span", {}, labels[Math.floor(labels.length / 2)]), h("span", {}, "Now"));
    box.append(s, cross, dot, tip);
    const wrap = h("div", { class: "chartwrap" }, box, axis);
    box.addEventListener("pointermove", (e) => {
      const r = box.getBoundingClientRect(), i = Math.max(0, Math.min(cur.length - 1, Math.round((e.clientX - r.left) / r.width * (cur.length - 1))));
      const left = i / (cur.length - 1) * 100;
      cross.style.left = left + "%"; cross.hidden = false;
      dot.style.left = left + "%"; dot.style.top = (y(cur[i]) / Hh * 100) + "%"; dot.hidden = false;
      tip.hidden = false; tip.style.left = Math.min(r.width - 132, Math.max(0, left / 100 * r.width - 66)) + "px";
      tip.replaceChildren(h("b", {}, labels[i]), h("span", {}, h("em", {}, "Now"), cur[i]), prev ? h("span", {}, h("em", {}, "Before"), prev[i]) : null);
    });
    box.addEventListener("pointerleave", () => { cross.hidden = true; dot.hidden = true; tip.hidden = true; });
    return wrap;
  }
    function bars(values, labels, unit) {
    const max = Math.max(1, ...values);
    return h("div", { class: "bars", role: "img", "aria-label": unit + ", highest " + max }, values.map((v, i) => h("i", { class: v === max && v > 0 ? "hi" : "", style: "height:" + Math.max(4, Math.round(v / max * 100)) + "%", title: labels[i] + ": " + v })));
  }
    function timeLeft() {
    if (!D.closes) return "No close time";
    const ms = new Date(D.closes) - Date.now();
    if (ms <= 0) return "Closed";
    const d = Math.floor(ms / 864e5), hr = Math.floor(ms % 864e5 / 36e5), mi = Math.floor(ms % 36e5 / 6e4);
    return d > 0 ? d + "d " + hr + "h" : hr + "h " + mi + "m";
  }

  // ---------- shell ----------
  const view = () => { const v = location.hash.slice(1); return VIEWS.some((x) => x[0] === v) ? v : "overview"; };

  function showDash() {
    app.replaceChildren(h("div", { class: "a-main" }, h("div", { class: "skel", style: "height:160px" })));
    loadAll().then(() => {
      draw();
      clearInterval(refreshTimer); refreshTimer = setInterval(refresh, 30000);
      clearInterval(clockTimer); clockTimer = setInterval(() => { const el = document.getElementById("tl"); if (el) el.textContent = timeLeft(); }, 30000);
    }).catch(async (e) => {
      if (e && (e.code === "42501" || e.status === 401 || e.status === 403)) { await db.auth.signOut(); return showLogin("This account is not an admin."); }
      app.replaceChildren(h("div", { class: "a-main" }, h("div", { class: "notice bad" }, "We couldn't load the dashboard. Check your connection and try again."), h("p", { style: "margin-top:12px" }, h("button", { class: "btn", on: { click: showDash } }, "Try again"))));
    });
  }
  async function refresh() { try { await loadAll(); draw(); } catch (e) { toast("Refresh failed. Showing the last data."); } }
  addEventListener("hashchange", () => { if (D.results) draw(); window.scrollTo(0, 0); });

  function draw() {
    const v = view(), focusId = document.activeElement && document.activeElement.id;
    const nav = h("nav", { class: "a-nav", "aria-label": "Sections" }, VIEWS.map(([id, label]) =>
      h("a", { href: "admin/#" + id, "aria-current": id === v ? "page" : null }, label, id === "voters" ? h("span", { class: "count" }, num.format(D.results.voters)) : null)));
    const side = h("aside", { class: "a-side" },
      h("a", { class: "a-brand", href: "admin/" }, h("img", { src: "assets/shore-mark.webp", alt: "", width: "36", height: "36" }), h("span", {}, "Streamer Awards", h("small", {}, "Admin"))),
      nav,
      h("div", { class: "a-who" }, h("span", {}, email), h("button", { class: "btn sm", on: { click: async () => { await db.auth.signOut(); showLogin(); } } }, "Sign out")));
    const body = v === "overview" ? overview() : v === "results" ? results() : v === "voters" ? voters() : v === "nominees" ? nominees() : settings();
    const search = h("input", { class: "input search", id: "gq", type: "search", placeholder: "Search voters", "aria-label": "Search voters", value: D.q, enterkeyhint: "search", on: { input: (e) => { D.q = e.target.value; if (view() !== "voters") location.hash = "voters"; else draw(); } } });
    const top = h("div", { class: "a-bar" }, search, h("div", { class: "acts" }, h("button", { class: "btn sm", on: { click: refresh } }, "Refresh"), h("button", { class: "btn sm", on: { click: exportCsv } }, "Export CSV"), h("button", { class: "btn sm link", on: { click: async () => { await db.auth.signOut(); showLogin(); } } }, "Sign out")));
    app.replaceChildren(h("div", { class: "a-shell" }, side, h("main", { class: "a-main" }, top, body)));
    if (focusId === "gq") { const el = document.getElementById("gq"); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }

  const head = (t, p) => h("div", { class: "a-head" }, h("h1", {}, t), p ? h("p", {}, p) : null);

  // ---------- views ----------
  function overview() {
    const R = D.results, hr = new Date().getHours();
    const greet = hr < 5 ? "Good night" : hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
    const oldest = D.votes.length ? new Date(D.votes[D.votes.length - 1].created_at).getTime() : Date.now();
    const complete = !D.more || oldest < Date.now() - 48 * 3600e3;
    const hrLabels = Array.from({ length: 24 }, (_, i) => (i === 23 ? "Last hour" : (23 - i) + "-" + (24 - i) + " h ago"));
    const vb = buckets(D.votes.map((x) => x.created_at));
    const gv = groupVoters(), nb = buckets(gv.map((g) => g.first));
    const perCat = D.cats.map((c) => (R.rows.filter((r) => r.category === c.id).reduce((s, r) => s + r.n, 0)));
    const avg = R.voters ? (R.votes / R.voters).toFixed(1) : "0.0";
    const kpi = (t, value, pill, chart, foot) => h("div", { class: "a-card kpi2" }, h("span", { class: "t" }, t), h("div", { class: "v" }, h("b", {}, value), pill), chart, h("div", { class: "kfoot" }, foot));
    const first = D.votes.length ? new Date(D.votes[D.votes.length - 1].created_at).getTime() : Date.now();
    const end = D.closes ? new Date(D.closes).getTime() : first, span = Math.max(1, end - first);
    const pct = Math.max(0, Math.min(100, Math.round((Date.now() - first) / span * 100)));
    const kpis = h("div", { class: "a-kpis" },
      kpi("Votes cast", num.format(R.votes), delta(vb.total, vb.prev, complete), area(vb.cur, vb.prevArr, hrLabels, "Votes per hour"), [h("span", {}, "By hour"), h("span", { class: "num" }, "Previous " + vb.prev)]),
      kpi("Voters", num.format(R.voters), delta(nb.total, nb.prev, complete), area(nb.cur, nb.prevArr, hrLabels, "New voters per hour"), [h("span", {}, "New by hour"), h("span", { class: "num" }, "Previous " + nb.prev)]),
      kpi("Picks per ballot", avg, null, bars(perCat, D.cats.map((c) => c.name), "Votes by category"), [h("span", {}, "Votes by category"), h("span", { class: "num" }, "of " + D.cats.length)]),
      kpi("Time left", h("span", { id: "tl" }, timeLeft()), null, h("div", { class: "meter", role: "img", "aria-label": pct + " percent of the voting period has passed" }, h("i", { style: "width:" + pct + "%" })), [h("span", {}, D.closes ? "Closes " + fmt.format(new Date(D.closes)) : "No close time"), h("a", { href: "admin/#settings" }, "Change")]));

    const lead = D.cats.map((c) => {
      const rows = R.rows.filter((r) => r.category === c.id).sort((a, b) => b.n - a.n);
      const total = rows.reduce((s, r) => s + r.n, 0), top = rows[0];
      return h("div", { class: "lead-row" }, h("span", { class: "cat" }, c.name),
        h("div", { class: "who" }, top ? h("b", {}, name(top.nominee)) : h("span", { class: "muted" }, "No votes yet"), top ? h("div", { class: "t2" }, h("i", { style: "width:" + Math.round(top.n / total * 100) + "%" })) : null),
        h("span", { class: "n" }, top ? top.n : "–"));
    });
    const recent = D.votes.slice(0, 8);
    const feed = recent.length
      ? h("ul", { class: "feed" }, recent.map((x) => h("li", {}, h("span", {}, h("b", {}, x.voter), " voted ", h("b", {}, name(x.nominee))), h("time", { datetime: x.created_at }, ago(x.created_at)), h("small", {}, catName(x.category)))))
      : h("p", { class: "empty" }, "No votes yet. They show up here as people vote.");
    return h("div", {}, head(greet + ".", "Here is how the awards stand right now."), kpis,
      h("div", { class: "a-grid" },
        h("section", { class: "a-card" }, h("h2", {}, "Leaders", h("a", { href: "admin/#results" }, "All results")), lead),
        h("section", { class: "a-card" }, h("h2", {}, "Latest votes", h("a", { href: "admin/#voters" }, "All voters")), feed)));
  }

  function results() {
    const R = D.results;
    return h("div", {}, head("Results", R.votes + " votes from " + R.voters + " voters."),
      h("div", { class: "lb2" }, D.cats.map((c) => {
        const rows = R.rows.filter((r) => r.category === c.id).sort((a, b) => b.n - a.n), top = rows.slice(0, 5), total = rows.reduce((s, r) => s + r.n, 0);
        return h("section", { class: "a-card" }, h("h2", {}, c.name, h("span", { class: "muted", style: "font-size:var(--t-0);font-weight:400" }, total + (total === 1 ? " vote" : " votes"))),
          top.length ? h("ol", {}, top.map((r) => h("li", {}, h("span", {}, name(r.nominee)), h("span", { class: "num" }, r.n), h("span", { class: "t2" }, h("i", { style: "width:" + Math.round(r.n / top[0].n * 100) + "%" }))))) : h("p", { class: "empty" }, "No votes in this category yet."));
      })));
  }

  function voters() {
    const list = groupVoters().filter((g) => !D.q || g.voter.toLowerCase().includes(D.q.toLowerCase()));
    const tbody = list.length
      ? list.map((g) => h("tr", {},
          h("td", { class: "id" }, g.voter),
          h("td", { class: "r num" }, g.rows.length + " / " + D.cats.length),
          h("td", { class: "num" }, fmt.format(new Date(g.last))),
          h("td", {}, h("details", {}, h("summary", {}, "Choices"), h("ul", {}, g.rows.map((r) => h("li", {}, catName(r.category) + ": ", h("b", {}, name(r.nominee))))))),
          h("td", { class: "r" }, h("button", { class: "btn danger sm", on: { click: () => askRemove(g) } }, "Remove"))))
      : [h("tr", {}, h("td", { colspan: 5, class: "muted" }, D.q ? "No voter matches \"" + D.q + "\". Clear the search to see everyone." : "No votes yet. They show up here as people vote."))];
    return h("div", {}, head("Voters", D.results.voters + " voters. Removing a voter deletes all of their votes."),
      h("div", { class: "a-table" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Voter"), h("th", { class: "r" }, "Picks"), h("th", {}, "Last vote"), h("th", {}, "Choices"), h("th", {}))), h("tbody", {}, tbody))),
      D.more ? h("p", { style: "margin-top:12px" }, h("button", { class: "btn", on: { click: loadMore } }, "Load older votes")) : null);
  }

  function nominees() {
    return h("div", {}, head("Nominees", "Removing a nominee hides them from the ballot. Votes they already got stay in the results."), h("div", { class: "a-two" }, D.cats.map(nomCard)));
  }
  function nomCard(c) {
    const inp = h("input", { class: "input", "aria-label": "New nominee for " + c.name, placeholder: "Add nominee", maxlength: "40", enterkeyhint: "go" });
    const add = h("button", { class: "btn sm" }, "Add");
    const doAdd = async () => {
      const v = inp.value.trim();
      if (v.length < 2) { toast("Type the nominee name first."); return; }
      add.disabled = true;
      const id = "x" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
      let e = (await db.from("nominees").insert({ id, name: v })).error;
      if (!e) e = (await db.from("category_nominees").insert({ category_id: c.id, nominee_id: id })).error;
      add.disabled = false;
      if (e) { toast("We couldn't add " + v + ". Try again."); return; }
      toast("Added " + v + "."); refresh();
    };
    add.addEventListener("click", doAdd);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") doAdd(); });
    return h("section", { class: "a-card" }, h("h2", {}, c.name, h("span", { class: "muted", style: "font-size:var(--t-0);font-weight:400" }, c.nominees.length + " nominees")),
      h("details", {}, h("summary", {}, "Edit nominees"),
        h("ul", { class: "nomlist" }, c.nominees.map((n) => h("li", {}, h("span", {}, n.name), h("span", { class: "row" }, h("button", { class: "btn link", on: { click: () => askRename(n) } }, "Rename"), h("button", { class: "btn danger sm", on: { click: () => removeNominee(c, n) } }, "Remove"))))),
        h("div", { class: "row", style: "flex-wrap:nowrap" }, inp, add)));
  }
  async function removeNominee(c, n) {
    const { error } = await db.from("category_nominees").delete().eq("category_id", c.id).eq("nominee_id", n.id);
    if (error) { toast("We couldn't remove " + n.name + ". Try again."); return; }
    toast("Removed " + n.name + " from " + c.name + "."); refresh();
  }
  function askRename(n) {
    const input = h("input", { class: "input", value: n.name, maxlength: "40", "aria-label": "Nominee name" });
    const ok = h("button", { class: "btn primary", type: "submit" }, "Save name");
    const dlg = h("dialog", {}, h("form", { method: "dialog" }, h("h3", {}, "Rename nominee"), input, h("div", { class: "row" }, ok, h("button", { class: "btn", type: "button", on: { click: () => dlg.close() } }, "Cancel"))));
    dlg.addEventListener("close", () => dlg.remove());
    dlg.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = input.value.trim();
      if (val.length < 2) { toast("Name needs at least 2 characters."); return; }
      ok.disabled = true;
      const { error } = await db.from("nominees").update({ name: val }).eq("id", n.id);
      dlg.close();
      if (error) { toast("We couldn't rename them. Try again."); return; }
      toast("Renamed."); refresh();
    });
    document.body.append(dlg); dlg.showModal(); input.select();
  }

  function settings() {
    const closeInput = h("input", { class: "input", id: "cl", type: "datetime-local", value: toLocalInput(D.closes) });
    const saveClose = h("button", { class: "btn primary sm" }, "Save close time");
    saveClose.addEventListener("click", async () => {
      if (!closeInput.value) { toast("Pick a date and time first."); return; }
      const iso = new Date(closeInput.value).toISOString();
      saveClose.disabled = true;
      const { error } = await db.from("settings").upsert({ key: "closes_at", value: iso });
      saveClose.disabled = false;
      if (error) { toast("We couldn't save the close time. Try again."); return; }
      D.closes = iso; toast("Close time saved."); draw();
    });
    const pw1 = h("input", { class: "input", id: "np", type: "password", autocomplete: "new-password", minlength: "12", enterkeyhint: "go" });
    const pwBtn = h("button", { class: "btn sm" }, "Change password");
    const pwErr = h("p", { class: "err", role: "alert" });
    pwBtn.addEventListener("click", async () => {
      if (pw1.value.length < 12) { pwErr.textContent = "Use at least 12 characters."; return; }
      pwBtn.disabled = true; pwErr.textContent = "";
      const { error } = await db.auth.updateUser({ password: pw1.value });
      pwBtn.disabled = false;
      if (error) { pwErr.textContent = "We couldn't change the password. " + (error.message || "Try again."); return; }
      pw1.value = ""; toast("Password changed.");
    });
    return h("div", {}, head("Settings", "Signed in as " + email + "."),
      h("div", { class: "a-two" },
        h("section", { class: "a-card a-stack" }, h("h2", {}, "Voting closes"), h("div", { class: "field" }, h("label", { for: "cl" }, "Date and time (your timezone)"), closeInput, h("span", { class: "hint" }, "The database refuses votes after this moment.")), h("div", {}, saveClose)),
        h("section", { class: "a-card a-stack" }, h("h2", {}, "Your password"), h("div", { class: "field" }, h("label", { for: "np" }, "New password"), pw1, h("span", { class: "hint" }, "At least 12 characters. A password manager helps.")), pwErr, h("div", {}, pwBtn))));
  }
  function toLocalInput(iso) { if (!iso) return ""; const d = new Date(iso), p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()); }

  async function loadMore() {
    const { data, error } = await fetchVotes(D.votes.length);
    if (error) { toast("We couldn't load more votes. Try again."); return; }
    D.votes = D.votes.concat(data); D.more = data.length === PAGE; draw();
  }
  function askRemove(g) {
    const input = h("input", { class: "input", id: "rm", autocomplete: "off", "aria-label": "Type the voter name to confirm" });
    const ok = h("button", { class: "btn danger", type: "submit", disabled: true }, "Remove " + g.rows.length + " votes");
    const dlg = h("dialog", {}, h("form", { method: "dialog" },
      h("h3", {}, "Remove " + g.voter + "?"),
      h("p", { class: "muted" }, "This deletes all " + g.rows.length + " of their votes and can't be undone. Type their name to confirm."),
      input, h("div", { class: "row" }, ok, h("button", { class: "btn", type: "button", on: { click: () => dlg.close() } }, "Cancel"))));
    input.addEventListener("input", () => (ok.disabled = input.value.trim().toLowerCase() !== g.voter.toLowerCase()));
    dlg.addEventListener("close", () => dlg.remove());
    dlg.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault(); ok.disabled = true;
      const { error } = await db.from("votes").delete().in("id", g.rows.map((r) => r.id));
      dlg.close();
      if (error) { toast("We couldn't remove those votes. Try again."); return; }
      toast("Removed " + g.voter + "."); refresh();
    });
    document.body.append(dlg); dlg.showModal(); input.focus();
  }
  async function exportCsv() {
    toast("Preparing CSV…");
    let all = [], from = 0;
    for (;;) { const { data, error } = await fetchVotes(from); if (error) { toast("Export failed. Try again."); return; } all = all.concat(data); if (data.length < PAGE) break; from += PAGE; }
    const esc = (s) => { s = String(s); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const csv = ["voter,category,nominee,created_at", ...all.map((x) => [x.voter, catName(x.category), name(x.nominee), x.created_at].map(esc).join(","))].join("\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "shoresmp-votes.csv" });
    document.body.append(a); a.click(); a.remove(); toast("CSV saved.");
  }

  db.auth.getSession().then(({ data }) => { if (isAdmin(data.session)) { email = data.session.user.email; showDash(); } else showLogin(); });
})();
