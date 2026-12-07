(() => {
  "use strict";
  const C = window.SSA_CONFIG;
  const db = window.supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true, storage: window.sessionStorage } });
  const app = document.getElementById("app");
  const PAGE = 500;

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
  let toastTimer;
  function toast(msg) {
    document.querySelectorAll(".toast").forEach((t) => t.remove());
    const t = h("div", { class: "toast", role: "status" }, msg);
    document.body.append(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 3500);
  }
  let refreshTimer = null;

  // ---------- login ----------
  function showLogin(message) {
    clearInterval(refreshTimer);
    const email = h("input", { class: "input", id: "em", type: "email", autocomplete: "username", required: true, enterkeyhint: "next" });
    const pw = h("input", { class: "input", id: "pw", type: "password", autocomplete: "current-password", required: true, enterkeyhint: "go" });
    const eye = h("button", { class: "btn sm", type: "button", "aria-pressed": "false", on: { click: () => { const s = pw.type === "password"; pw.type = s ? "text" : "password"; eye.textContent = s ? "Hide" : "Show"; eye.setAttribute("aria-pressed", String(s)); } } }, "Show");
    const err = h("p", { class: "err", role: "alert" }, message || "");
    const go = h("button", { class: "btn primary", type: "submit" }, "Sign in");
    const form = h("form", { novalidate: true },
      h("div", {}, h("h1", { style: "font-size:2.2rem" }, "Admin")),
      h("div", { class: "field" }, h("label", { for: "em" }, "Email"), email),
      h("div", { class: "field" }, h("label", { for: "pw" }, "Password"), h("div", { class: "pwrow" }, pw, eye)),
      err, go);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!email.value.trim() || !pw.value) { err.textContent = "Enter your email and password."; return; }
      go.disabled = true; go.textContent = "Signing in…"; err.textContent = "";
      const { data, error } = await db.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
      go.disabled = false; go.textContent = "Sign in";
      if (error) { err.textContent = error.status === 429 ? "Too many attempts. Wait a minute and try again." : "That email or password is wrong."; return; }
      if (!isAdmin(data.session)) { await db.auth.signOut(); err.textContent = "This account is not an admin."; return; }
      showDash();
    });
    app.replaceChildren(h("div", { class: "login" }, form));
    email.focus();
  }

  // ---------- dashboard ----------
  const D = { cats: [], names: {}, results: null, votes: [], more: false, q: "", closes: "" };

  async function fetchVotes(from) {
    return db.from("votes").select("id,voter,category,nominee,created_at").order("created_at", { ascending: false }).range(from, from + PAGE - 1);
  }

  async function loadAll() {
    const [ballot, res, votes] = await Promise.all([db.rpc("get_ballot"), db.rpc("admin_results"), fetchVotes(0)]);
    const bad = ballot.error || res.error || votes.error;
    if (bad) throw bad;
    D.cats = ballot.data.categories; D.closes = ballot.data.closes_at || "";
    D.names = {}; D.cats.forEach((c) => c.nominees.forEach((n) => (D.names[n.id] = n.name)));
    D.results = res.data; D.votes = votes.data; D.more = votes.data.length === PAGE;
  }

  async function showDash() {
    app.replaceChildren(h("div", { class: "wrap top" }, h("div", { class: "skel", style: "width:100%" })));
    try { await loadAll(); } catch (e) {
      if (e && (e.code === "42501" || e.status === 401 || e.status === 403)) { await db.auth.signOut(); return showLogin("This account is not an admin."); }
      app.replaceChildren(h("div", { class: "wrap" }, h("div", { class: "notice bad", style: "margin-top:24px" }, "We couldn't load the dashboard. Check your connection and try again."), h("p", { style: "margin-top:12px" }, h("button", { class: "btn", on: { click: showDash } }, "Try again"))));
      return;
    }
    draw();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(refresh, 30000);
  }

  async function refresh() {
    try { await loadAll(); draw(); } catch (e) { toast("Refresh failed. Showing the last data."); }
  }

  function name(id) { return D.names[id] || id; }
  const catName = (id) => (D.cats.find((c) => c.id === id) || { name: id }).name;

  function groupVoters() {
    const m = new Map();
    for (const v of D.votes) {
      const k = v.voter.trim().toLowerCase();
      if (!m.has(k)) m.set(k, { voter: v.voter.trim(), rows: [], last: v.created_at });
      m.get(k).rows.push(v);
    }
    return [...m.values()];
  }

  function timeLeft() {
    if (!D.closes) return "No close time";
    const ms = new Date(D.closes) - Date.now();
    if (ms <= 0) return "Closed";
    const d = Math.floor(ms / 864e5), hr = Math.floor(ms % 864e5 / 36e5), mi = Math.floor(ms % 36e5 / 6e4);
    return d + "d " + hr + "h " + mi + "m";
  }

  function draw() {
    const open = document.activeElement && document.activeElement.id;
    const R = D.results;
    const byCat = {};
    for (const r of R.rows) (byCat[r.category] = byCat[r.category] || []).push(r);

    const leaders = D.cats.map((c) => {
      const rows = (byCat[c.id] || []).sort((a, b) => b.n - a.n);
      const total = rows.reduce((s, r) => s + r.n, 0);
      const top = rows.slice(0, 5);
      return h("div", { class: "lbc" },
        h("h3", {}, c.name, h("small", {}, total + (total === 1 ? " vote" : " votes"))),
        top.length ? h("ol", {}, top.map((r) => h("li", {}, h("span", {}, name(r.nominee)), h("span", { class: "num" }, r.n), h("span", { class: "t" }, h("i", { style: "width:" + Math.round(r.n / top[0].n * 100) + "%" }))))) : h("p", { class: "muted" }, "No votes in this category yet."));
    });

    const voters = groupVoters().filter((g) => !D.q || g.voter.toLowerCase().includes(D.q.toLowerCase()));
    const search = h("input", { class: "input", id: "vq", type: "search", placeholder: "Search voter", "aria-label": "Search voter", value: D.q, enterkeyhint: "search", on: { input: (e) => { D.q = e.target.value; draw(); } } });

    const tbody = voters.length
      ? voters.map((g) => h("tr", {},
          h("td", { class: "id" }, g.voter),
          h("td", { class: "r num" }, g.rows.length + " / " + D.cats.length),
          h("td", { class: "num" }, fmt.format(new Date(g.last))),
          h("td", {}, h("details", {}, h("summary", {}, "Choices"), h("ul", {}, g.rows.map((r) => h("li", {}, catName(r.category) + ": ", h("b", {}, name(r.nominee))))))),
          h("td", { class: "r" }, h("button", { class: "btn danger sm", on: { click: () => askRemove(g) } }, "Remove"))))
      : [h("tr", {}, h("td", { colspan: 5, class: "muted" }, D.q ? "No voter matches \"" + D.q + "\". Clear the search to see everyone." : "No votes yet. They show up here as people vote."))];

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

    app.replaceChildren(
      h("div", { class: "wrap" },
        h("div", { class: "top" },
          h("div", {}, h("h1", {}, "Results")),
          h("div", { class: "row" }, h("button", { class: "btn sm", on: { click: refresh } }, "Refresh"), h("button", { class: "btn sm", on: { click: exportCsv } }, "Export CSV"), h("button", { class: "btn link", on: { click: async () => { await db.auth.signOut(); showLogin(); } } }, "Sign out"))),
        h("div", { class: "kpis" },
          kpi(R.voters, "voters"), kpi(R.votes, "votes cast"), kpi(timeLeft(), "until close"), kpi(D.cats.length, "categories")),
        h("section", {}, h("h2", {}, "Leaders"), h("div", { class: "lb" }, leaders)),
        h("section", {}, h("h2", {}, "Voters"), h("div", { class: "toolbar" }, search),
          h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Voter"), h("th", { class: "r" }, "Picks"), h("th", {}, "Last vote"), h("th", {}, "Choices"), h("th", {}))), h("tbody", {}, tbody))),
          D.more ? h("p", { style: "margin-top:12px" }, h("button", { class: "btn", on: { click: loadMore } }, "Load older votes")) : null),
        h("section", {}, h("h2", {}, "Nominees"), h("p", { class: "muted", style: "margin-bottom:12px" }, "Removing a nominee hides them from the ballot. Votes they already got stay in the results."), h("div", { class: "lb" }, D.cats.map(nomCard))),
        h("section", { style: "padding-bottom:96px" }, h("h2", {}, "Settings"),
          h("div", { class: "forms" },
            h("div", { class: "card" }, h("h3", {}, "Voting closes"), h("div", { class: "field" }, h("label", { for: "cl" }, "Date and time (your timezone)"), closeInput, h("span", { class: "hint" }, "The database refuses votes after this moment.")), h("div", {}, saveClose)),
            h("div", { class: "card" }, h("h3", {}, "Your password"), h("div", { class: "field" }, h("label", { for: "np" }, "New password"), pw1, h("span", { class: "hint" }, "At least 12 characters. A password manager helps.")), pwErr, h("div", {}, pwBtn)))))
    );
    if (open === "vq") { const el = document.getElementById("vq"); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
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
    return h("div", { class: "lbc" },
      h("h3", {}, c.name, h("small", {}, c.nominees.length + " nominees")),
      h("details", {}, h("summary", {}, "Edit nominees"),
        h("ul", { style: "list-style:none;padding:0;display:grid;gap:4px" }, c.nominees.map((n) => h("li", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px" },
          h("span", { style: "overflow-wrap:anywhere" }, n.name),
          h("span", { class: "row", style: "flex-wrap:nowrap" },
            h("button", { class: "btn link", on: { click: () => askRename(n) } }, "Rename"),
            h("button", { class: "btn danger sm", on: { click: () => removeNominee(c, n) } }, "Remove"))))),
        h("div", { class: "row", style: "margin-top:12px;flex-wrap:nowrap" }, inp, add)));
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
      const v = input.value.trim();
      if (v.length < 2) { toast("Name needs at least 2 characters."); return; }
      ok.disabled = true;
      const { error } = await db.from("nominees").update({ name: v }).eq("id", n.id);
      dlg.close();
      if (error) { toast("We couldn't rename them. Try again."); return; }
      toast("Renamed."); refresh();
    });
    document.body.append(dlg); dlg.showModal(); input.select();
  }

  const kpi = (v, l) => h("div", { class: "kpi" }, h("b", {}, v), h("span", {}, l));
  function toLocalInput(iso) { if (!iso) return ""; const d = new Date(iso); const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()); }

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
    const csv = ["voter,category,nominee,created_at", ...all.map((v) => [v.voter, catName(v.category), name(v.nominee), v.created_at].map(esc).join(","))].join("\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "shoresmp-votes.csv" });
    document.body.append(a); a.click(); a.remove(); toast("CSV saved.");
  }

  db.auth.getSession().then(({ data }) => (isAdmin(data.session) ? showDash() : showLogin()));
})();
