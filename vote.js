(() => {
  "use strict";
  const C = window.SSA_CONFIG;
  const db = window.supabase.createClient(C.url, C.key, { auth: { persistSession: false } });
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (id) => document.getElementById(id);
  const DONE_KEY = "ssa_done";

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

  const S = { ballot: null, step: "name", name: "", picks: {}, error: "" };
  let closesAt = null, dir = 1;
  const isClosed = () => closesAt && Date.now() >= closesAt.getTime();

  function flatHead(name) {
    const ok = /^[A-Za-z0-9_]{3,16}$/.test(name);
    const letter = () => h("span", { class: "av ltr", "aria-hidden": "true" }, name.trim().charAt(0));
    if (!ok) return letter();
    const img = h("img", { class: "av", src: "https://mc-heads.net/avatar/" + encodeURIComponent(name) + "/96", alt: "", width: "72", height: "72", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.replaceWith(letter()), { once: true });
    return img;
  }

  // Live 3D busts: the club's bendy rig (elbows really bend) drawn on one shared WebGL context.
  // idle: breathes and follows the pointer, glances around when it rests. hover: shy, hands over the face, trembling.
  // picked: the Urara cheek-cup dance. Everyone else stops watching the pointer once a pick exists.
  const live = [];
  let svLoad = null, loopId = 0, pointer = null, lastMove = 0;
  addEventListener("pointermove", (e) => { pointer = { x: e.clientX, y: e.clientY }; lastMove = performance.now(); }, { passive: true });
  function loadSV() {
    if (window.ShoreBust) return Promise.resolve(window.ShoreBust);
    if (svLoad) return svLoad;
    svLoad = new Promise((ok, fail) => { const s = document.createElement("script"); s.src = "vendor/bust3d.js"; s.async = true; s.onload = () => (window.ShoreBust ? ok(window.ShoreBust) : fail()); s.onerror = fail; document.head.append(s); });
    return svLoad;
  }
  function avatar(name, size) {
    return h("span", { class: "bust", style: "--bs:" + size + "px", "data-name": name }, flatHead(name));
  }
  function disposeBusts() { live.forEach((b) => { try { b.b.dispose(); } catch (e) { /* ignore */ } }); live.length = 0; }
  function mountBusts() {
    if (!window.WebGLRenderingContext) return;
    const slots = [...$("slide").querySelectorAll(".bust")].filter((s) => /^[A-Za-z0-9_]{3,16}$/.test(s.dataset.name));
    if (!slots.length) return;
    loadSV().then((lib) => {
      slots.forEach((slot) => {
        const size = slot.offsetWidth || 96, dpr = Math.min(devicePixelRatio || 1, 2);
        const cv = document.createElement("canvas"); cv.width = cv.height = Math.round(size * dpr); cv.setAttribute("aria-hidden", "true");
        lib.create(cv, slot.dataset.name).then((b) => {
          if (!slot.isConnected) { b.dispose(); return; }
          slot.replaceChildren(cv); slot.classList.add("is-3d");
          const card = slot.closest(".pc");
          const e = { b, slot, hover: false, picked: !!card && card.getAttribute("aria-pressed") === "true" };
          slot._b = e; live.push(e);
          if (card) { const on = () => (e.hover = true), off = () => (e.hover = false); card.addEventListener("pointerenter", on); card.addEventListener("pointerleave", off); card.addEventListener("focus", on); card.addEventListener("blur", off); }
          if (!loopId) loopId = requestAnimationFrame(step);
        }).catch(() => { /* the flat head stays */ });
      });
    }).catch(() => { /* flat heads stay */ });
  }
  function nod() { /* the picked bust dances for as long as it is picked */ }
  function step(now) {
    loopId = 0;
    if (!live.length) return;
    if (!document.hidden) {
      const anyPicked = live.some((x) => x.picked);
      const fresh = now - lastMove < 3500;
      for (const e of live) {
        const r = e.slot.getBoundingClientRect();
        let state = "idle", aim = null;
        if (reduce) state = "still";
        else if (e.picked) state = "dance";
        else if (anyPicked) state = "still";
        else if (e.hover) state = "shy";
        if (state === "idle" && pointer && fresh) aim = { x: Math.max(-1, Math.min(1, (pointer.x - (r.left + r.width / 2)) / (innerWidth * 0.45))), y: Math.max(-1, Math.min(1, (pointer.y - (r.top + r.height / 2)) / (innerHeight * 0.45))) };
        e.b.update(now, state, aim);
      }
    }
    loopId = requestAnimationFrame(step);
  }

  async function load() {
    $("slide").replaceChildren(h("div", { class: "skel" }));
    const { data, error } = await db.rpc("get_ballot");
    if (error || !data || !data.categories) {
      $("slide").replaceChildren(h("h2", {}, "We couldn't load the ballot"), h("p", { class: "muted" }, "Check your connection and try again."), h("div", {}, h("button", { class: "btn primary", on: { click: load } }, "Try again")));
      $("bar").replaceChildren();
      return;
    }
    S.ballot = data; closesAt = data.closes_at ? new Date(data.closes_at) : null;
    const jump = parseInt(location.hash.slice(1), 10);
    if (localStorage.getItem(DONE_KEY)) S.step = "done";
    else if (!isNaN(jump) && jump >= 0 && jump < data.categories.length) S.pendingJump = jump;
    render(1);
  }

  function seg() {
    const n = S.ballot.categories.length;
    const cur = typeof S.step === "number" ? S.step : S.step === "review" || S.step === "done" ? n : -1;
    const bar = $("seg");
    bar.replaceChildren(...S.ballot.categories.map((c, i) => h("i", { class: i < cur ? "on" : i === cur ? "cur" : "" })));
    bar.setAttribute("aria-valuenow", String(Math.max(0, cur)));
  }

  function render(d) {
    dir = d || 1;
    seg(); disposeBusts();
    const slide = $("slide"), bar = $("bar");
    bar.replaceChildren();
    slide.className = "slide";
    if (S.step === "done") renderDone(slide);
    else if (isClosed()) { slide.replaceChildren(h("h2", {}, "Voting is closed"), h("p", { class: "muted" }, "Thanks to everyone who took part.")); }
    else if (S.step === "name") renderName(slide, bar);
    else if (S.step === "review") renderReview(slide, bar);
    else renderCategory(slide, bar);
    enter(slide); mountBusts();
    if (S.step !== "name") { const hd = slide.querySelector("h2"); if (hd) { hd.setAttribute("tabindex", "-1"); hd.focus({ preventScroll: true }); } }
  }

  function enter(slide) {
    if (reduce || !window.anime) return;
    const items = [...slide.querySelectorAll("[data-in]")];
    const cards = [...slide.querySelectorAll(".pc, .pk")];
    anime.set(items.concat(cards), { opacity: 0 });
    anime.set(items, { translateX: 36 * dir });
    anime.set(cards, { translateY: 24, scale: 0.94 });
    const tl = anime.timeline({ easing: "easeOutCubic", duration: 560 });
    tl.add({ targets: items, opacity: 1, translateX: 0, delay: anime.stagger(90) })
      .add({ targets: cards, opacity: 1, translateY: 0, scale: 1, duration: 480, delay: anime.stagger(70) }, "-=380");
  }

  function renderName(slide, bar) {
    const input = h("input", { class: "input", id: "nm", value: S.name, autocomplete: "username", autocapitalize: "off", spellcheck: "false", maxlength: "40", placeholder: "Your Discord username", enterkeyhint: "go", "aria-describedby": "nmerr" });
    const err = h("p", { class: "err", id: "nmerr", role: "alert" }, S.error);
    const btn = h("button", { class: "btn primary" }, "Let's go");
    const go = async () => {
      const v = input.value.trim(); S.name = v;
      if (v.length < 2) { err.textContent = "Type your Discord username so we can keep it to one ballot each."; input.setAttribute("aria-invalid", "true"); return; }
      btn.disabled = true; btn.textContent = "Checking…";
      const { data, error } = await db.rpc("check_voter", { p_voter: v });
      btn.disabled = false; btn.textContent = "Let's go";
      if (error) { err.textContent = "We couldn't check your name. Check your connection and try again."; return; }
      if (data) { err.textContent = "This Discord name has already voted."; input.setAttribute("aria-invalid", "true"); return; }
      S.error = ""; S.step = S.pendingJump != null ? S.pendingJump : 0; S.pendingJump = null; render(1);
    };
    btn.addEventListener("click", go);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    slide.replaceChildren(h("div", { class: "who" },
      h("p", { class: "lead", "data-in": "" }, "Step 1 of " + (S.ballot.categories.length + 1)),
      h("h2", { "data-in": "" }, "Who's voting?"),
      h("div", { class: "field", "data-in": "" }, h("label", { class: "sr", for: "nm" }, "Discord username"), input, err),
      h("p", { class: "muted", "data-in": "" }, "One ballot per Discord name. You can't change your votes after you submit."),
      h("div", { "data-in": "" }, btn)));
    input.focus({ preventScroll: true });
  }

  function renderCategory(slide, bar) {
    const cats = S.ballot.categories, i = S.step, c = cats[i], last = i === cats.length - 1;
    slide.classList.add("two");
    const next = h("button", { class: "btn primary" }, "");
    const sync = () => { next.textContent = S.picks[c.id] ? (last ? "Review ballot" : "Next") : (last ? "Review without a pick" : "Skip"); };
    const go = () => { S.step = last ? "review" : i + 1; render(1); };
    const back = () => { S.step = i === 0 ? "name" : i - 1; render(-1); };
    next.addEventListener("click", go);
    const cards = c.nominees.map((n) => {
      const b = h("button", { class: "pc", type: "button", "aria-pressed": String(S.picks[c.id] === n.id) },
        avatar(n.name, 104), h("span", { class: "nm" }, n.name), h("span", { class: "tag" }, S.picks[c.id] === n.id ? "Your pick" : ""));
      b.addEventListener("click", () => {
        const was = S.picks[c.id] === n.id;
        if (was) delete S.picks[c.id]; else S.picks[c.id] = n.id;
        cardsEl.querySelectorAll(".pc").forEach((el, k) => { const on = c.nominees[k].id === S.picks[c.id]; el.setAttribute("aria-pressed", String(on)); el.querySelector(".tag").textContent = on ? "Your pick" : ""; const bs = el.querySelector(".bust"); if (bs && bs._b) bs._b.picked = on; });
        if (!was) { nod(b.querySelector(".bust")); if (!reduce && window.anime) anime({ targets: b, scale: [1, 1.08, 1], duration: 380, easing: "easeOutBack" }); }
        sync();
      });
      return b;
    });
    const cardsEl = h("div", { class: "cards" }, cards);
    slide.replaceChildren(
      h("div", { class: "side" },
        h("div", { class: "num", "aria-hidden": "true", "data-in": "" }, String(i + 1).padStart(2, "0")),
        h("h2", { "data-in": "" }, c.name),
        h("p", { class: "lead", "data-in": "" }, c.description)),
      cardsEl);
    sync();
    bar.replaceChildren(h("button", { class: "btn link", on: { click: back } }, "Back"), h("span", { class: "hint" }, "Arrow keys move between categories"), next);
    S.nav = { go, back };
  }

  function renderReview(slide, bar) {
    const cats = S.ballot.categories, picked = Object.keys(S.picks).length;
    const err = h("p", { class: "err", role: "alert" }, S.error);
    const send = h("button", { class: "btn primary" }, "Submit votes");
    send.addEventListener("click", async () => {
      if (!picked) { err.textContent = "Pick at least one nominee before you submit."; return; }
      send.disabled = true; send.textContent = "Sending…"; err.textContent = "";
      const { error } = await db.rpc("submit_ballot", { p_voter: S.name, p_votes: S.picks });
      if (error) {
        send.disabled = false; send.textContent = "Submit votes";
        err.textContent = error.code === "P0001" ? error.message : "We couldn't send your votes. Check your connection and try again. Nothing was saved.";
        return;
      }
      localStorage.setItem(DONE_KEY, "1"); S.step = "done"; render(1); confetti();
    });
    const rows = cats.map((c, i) => {
      const n = c.nominees.find((x) => x.id === S.picks[c.id]);
      return h("button", { class: "pk" + (n ? "" : " none"), type: "button", on: { click: () => { S.step = i; render(-1); } } },
        n ? avatar(n.name, 48) : h("span", { class: "av ltr", "aria-hidden": "true" }, "–"),
        h("span", {}, h("small", {}, c.name), h("b", {}, n ? n.name : "No pick, tap to choose")));
    });
    slide.replaceChildren(
      h("div", { class: "side" }, h("div", { class: "num", "aria-hidden": "true", "data-in": "" }, String(picked).padStart(2, "0")), h("h2", { "data-in": "" }, "Check your ballot"), h("p", { class: "lead", "data-in": "" }, "Voting as " + S.name + ". " + picked + " of " + cats.length + " picked. You can't change your votes after you submit."), err),
      h("div", { class: "picks" }, rows));
    slide.classList.add("two");
    bar.replaceChildren(h("button", { class: "btn link", on: { click: () => { S.step = cats.length - 1; render(-1); } } }, "Back"), h("span", { class: "hint" }, "Tap any row to change it"), send);
    S.nav = null;
  }

  function renderDone(slide) {
    slide.replaceChildren(h("div", { class: "who" },
      h("div", { class: "num", "aria-hidden": "true", "data-in": "" }, "GG"),
      h("h2", { "data-in": "" }, "Thanks for voting!"),
      h("p", { class: "lead", "data-in": "" }, "Your ballot is in. Results come after voting closes."),
      h("div", { class: "row", "data-in": "" }, h("a", { class: "btn primary", href: C.discord, target: "_blank", rel: "noopener noreferrer" }, "Join the Discord"), h("a", { class: "btn", href: "./" }, "Back to the awards"))));
    S.nav = null;
  }

  function confetti() {
    if (reduce || !window.anime) return;
    const st = $("stage"), cols = ["#25b6f0", "#f8fbff", "#5cc8f4", "#cfe0f3"];
    const bits = Array.from({ length: 48 }, (_, i) => h("i", { class: "bit", style: "left:" + (10 + Math.random() * 80) + "%;top:-20px;background:" + cols[i % cols.length] }));
    bits.forEach((b) => st.append(b));
    anime({ targets: bits, translateY: () => innerHeight + 40, translateX: () => anime.random(-120, 120), rotate: () => anime.random(-540, 540), opacity: [1, 0.9, 0], duration: () => anime.random(1600, 2800), delay: anime.stagger(25), easing: "easeInQuad", complete: () => bits.forEach((b) => b.remove()) });
  }

  addEventListener("keydown", (e) => {
    if (!S.nav || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === "ArrowRight") S.nav.go(); else if (e.key === "ArrowLeft") S.nav.back();
  });

  load();
})();
