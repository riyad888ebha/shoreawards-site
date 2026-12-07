// Footer crest: the letters sit on an arc, drift on their own, and ride a canvas wave. Ported from the studio footer.
(() => {
  "use strict";
  const WORD = "shoresmp";
  const word = document.getElementById("fword"), cv = document.getElementById("fsea");
  if (!word || !cv) return;
  const ctx = cv.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const letters = [...WORD].map((ch, i) => {
    const outer = document.createElement("span"), inner = document.createElement("span");
    const deg = (i - (WORD.length - 1) / 2) * 2.6;
    const rise = 1.15 * (1 - Math.cos(deg * Math.PI / 180));
    outer.style.transform = "translateY(" + rise.toFixed(3) + "em) rotate(" + deg + "deg)";
    inner.className = "foot__letter";
    inner.textContent = ch;
    inner.style.setProperty("--dur", (3.2 + ((i * 7) % 5) * 0.55).toFixed(2) + "s");
    inner.style.setProperty("--delay", (((i * 3) % 7) * 0.19).toFixed(2) + "s");
    inner.style.setProperty("--amp", (0.03 + ((i * 5) % 4) * 0.014).toFixed(3) + "em");
    inner.style.setProperty("--tilt", ((i % 2 === 1 ? 1 : -1) * (0.5 + ((i * 11) % 3) * 0.45)) + "deg");
    outer.append(inner); word.append(outer);
    return inner;
  });

  const css = getComputedStyle(document.documentElement);
  const top = css.getPropertyValue("--sea-top").trim(), mid = css.getPropertyValue("--sea-mid").trim(), foam = css.getPropertyValue("--sea-foam").trim();
  let w = 0, h = 0, dpr = 1, xs = [], deep = "", visible = false, frame = 0;

  const surf = (x, t) => 0.36 + 0.085 * Math.sin(x * 5.2 + t * 0.55) + 0.045 * Math.sin(x * 11.3 - t * 0.8 + 1.3) + 0.018 * Math.sin(x * 23 + t * 1.4 + 0.4);

  function fit() {
    const r = cv.parentElement.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = r.width; h = r.height;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    deep = getComputedStyle(document.querySelector("footer.foot")).backgroundColor;
    letters.forEach((el) => (el.style.transform = ""));
    xs = letters.map((el) => { const q = el.getBoundingClientRect(); return (q.left + q.width / 2 - r.left) / w; });
    if (still) draw(0);
  }
  function draw(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const step = 6, pts = [];
    for (let x = -step; x <= w + step; x += step) pts.push([x, surf(x / w, t) * h]);
    const g = ctx.createLinearGradient(0, h * 0.18, 0, h);
    g.addColorStop(0, top); g.addColorStop(0.35, mid); g.addColorStop(0.8, deep); g.addColorStop(1, deep);
    ctx.beginPath(); ctx.moveTo(pts[0][0], h);
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.lineTo(w + step, h); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = foam; ctx.lineWidth = 1.5; ctx.stroke();
    if (still) return;
    for (let i = 0; i < letters.length; i++) {
      const dy = (surf(xs[i], t) - 0.36) * h * 0.55;
      const slope = ((surf(xs[i] + 0.004, t) - surf(xs[i] - 0.004, t)) / 0.008) * (h / w);
      letters[i].style.transform = "translate3d(0," + dy.toFixed(2) + "px,0) rotate(" + (Math.atan(slope) * 57.3 * 0.5).toFixed(2) + "deg)";
    }
  }
  function loop(ms) { if (!visible) return; draw(ms / 1000); frame = requestAnimationFrame(loop); }

  fit(); addEventListener("resize", fit);
  document.querySelector(".foot__crest").classList.add("is-live");
  if (still) return;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) frame = requestAnimationFrame(loop); else cancelAnimationFrame(frame); }).observe(cv.parentElement);
})();
