(() => {
  "use strict";
  const C = window.SSA_CONFIG;
  const db = window.supabase.createClient(C.url, C.key, { auth: { persistSession: false } });
  const $ = (id) => document.getElementById(id);

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v === false || v == null) continue; if (k === "class") el.className = v; else el.setAttribute(k, v === true ? "" : v); }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }

  let closesAt = null, cells = null;

  async function load() {
    const { data, error } = await db.rpc("get_ballot");
    if (error || !data || !data.categories) {
      $("catlist").replaceChildren(h("li", {}, h("div", { class: "notice bad" }, "We couldn't load the categories. Check your connection and ", h("a", { href: "." }, "try again"), ".")));
      return;
    }
    closesAt = data.closes_at ? new Date(data.closes_at) : null;
    $("catlist").replaceChildren(...data.categories.map((c, i) =>
      h("li", {}, h("a", { class: "rowbtn", href: "vote/#" + i },
        h("span", { class: "n" }, String(i + 1).padStart(2, "0")), h("span", { class: "t" }, c.name), h("span", { class: "d" }, c.description)))));
    tick();
  }

  function tick() {
    const cd = $("cd"), note = $("closing");
    if (!closesAt) { cd.hidden = true; note.hidden = true; return; }
    const ms = closesAt - Date.now();
    $("start").hidden = ms <= 0;
    const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" }).format(closesAt);
    note.hidden = false;
    if (ms <= 0) { cd.hidden = true; note.textContent = "Voting closed on " + when + " CET."; return; }
    if (!cells) {
      cells = ["days", "hours", "minutes", "seconds"].map((l) => ({ l, b: h("b", { class: "num" }, "00") }));
      cd.replaceChildren(...cells.map((c) => h("div", {}, c.b, h("span", {}, c.l))));
    }
    cd.hidden = false;
    const s = Math.floor(ms / 1000);
    [Math.floor(s / 86400), Math.floor(s % 86400 / 3600), Math.floor(s % 3600 / 60), s % 60].forEach((n, i) => { const t = String(n).padStart(2, "0"); if (cells[i].b.textContent !== t) cells[i].b.textContent = t; });
    note.replaceChildren("Voting closes ", h("b", {}, when + " CET"), ".");
  }
  setInterval(() => { if (closesAt) tick(); }, 1000);
  load();
})();
