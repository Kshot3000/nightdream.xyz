/* NightDream: the flight.
   Scrolling the homepage is a journey. Each pinned chapter is a scene made from
   live figures, and how far you have scrolled is the time within it:
     sky     lift off from the sea, meet the moon, and pass into its shadow;
             the eclipsed disc holds the price of ADA
     orbit   the largest tokens as planets around ADA
     rain    live trades arriving as meteors on the moon's surface
     tide    a year of value locked on Cardano
   Scroll is followed with a little weight, so the camera glides between the
   steps of a mouse wheel. With reduced motion there is no flight: the first
   scene stays still and the chapters that only exist as motion are left out. */
window.FLIGHT = (function () {
  "use strict";
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (s) => document.querySelector(s);
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, k) => a + (b - a) * k;
  const pct = (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%";

  let y = 0, v = 0, stamp = 0, raf = 0, route = "overview", el = {}, H = innerHeight, W = innerWidth, lift = 0, now0 = performance.now();

  /* Where each page looks in the one sky behind the site (across, down) and how far it pans. */
  const VIEW = { overview: [0.02, 0, 1], markets: [0.16, 0.20, 0.2], activity: [-0.10, 0.62, 0.2], tvl: [-0.16, 0.36, 0.2], dex: [0.14, 0.50, 0.2], staking: [-0.06, 0.92, -0.2], governance: [0.18, 0.74, 0.2], midnight: [-0.14, 0.02, 0.2], token: [0.10, 0.14, 0.2], portfolio: [-0.18, 0.46, 0.2], watchlist: [0.04, 0.84, -0.2] };
  let pan = null;
  function night(dt) {
    const [x, d, far] = VIEW[route] || VIEW.overview, long = Math.max(1, document.documentElement.scrollHeight - H);
    const to = { x, d: clamp(d + far * (route === "overview" ? y / long : Math.min(1, y / 6000))) };
    if (!pan || reduce.matches) pan = to;
    const k = 1 - Math.exp(-dt * 2.2);
    pan = { x: mix(pan.x, to.x, k), d: mix(pan.d, to.d, k) };
    const w = el.night.offsetWidth, h = el.night.offsetHeight;
    el.night.style.transform = `translate3d(${(-pan.x * Math.max(0, w - W)).toFixed(1)}px,${(-pan.d * (h - H * 1.08) - H * 0.03).toFixed(1)}px,0)`;
    // beside dense tables the sky steps back so the figures lead
    const dim = route === "overview" ? 1 : mix(0.86, 0.42, smooth(0.05, 0.75, y / H)); if (Math.abs(dim - (night.dim || 0)) > 0.004) el.night.style.opacity = night.dim = dim;
    return Math.abs(to.d - pan.d) * h + Math.abs(to.x - pan.x) * w > 0.6;
  }

  /* one step a frame, whoever asks first */
  function step(now) {
    if (now === stamp) return;
    const dt = clamp((now - stamp) / 1000, 0.001, 0.1), to = scrollY, was = y;
    stamp = now;
    if (reduce.matches || Math.abs(to - y) > innerHeight * 2.5) { y = to; v = 0; }
    else { y += (to - y) * (1 - Math.exp(-dt * 10)); if (Math.abs(to - y) < 0.3) y = to; v = (y - was) / dt; }
  }
  /* 0…1 through a pinned chapter; below 0 before it, above 1 after it */
  function through(track) {
    const b = track.getBoundingClientRect(), stage = track.firstElementChild, span = b.height - stage.offsetHeight;
    return ((parseFloat(getComputedStyle(stage).top) || 0) - b.top - (scrollY - y)) / Math.max(1, span);
  }
  const near = (track) => { const b = track.getBoundingClientRect(); return b.height > 0 && b.top < H && b.bottom > 0; };

  /* ——— Lift off, and the eclipse ——— */
  function hero(rest, w, h) {
    const top = el.sky.getBoundingClientRect().top, flat = reduce.matches || !el.track || el.track.offsetHeight <= h + 2;
    const L = (lift = flat ? 0 : clamp(through(el.track)));
    const up = smooth(0.03, 0.62, L), go = smooth(0.05, 0.50, L), r = Math.min(w * 0.38, h * 0.29);
    let ph = rest.phase;
    if (L > 0.05) ph = mix(ph, 0.5, smooth(0.06, 0.40, L)) + 0.5 * smooth(0.46, 0.72, L) + 0.035 * smooth(0.93, 1, L);
    const m = {
      ...rest, top, busy: rest.busy || Math.abs(v) > 2 || (L > 0.66 && L < 1), phase: ph % 1,
      x: mix(rest.x, w / 2, go), y: top + mix(rest.y, h * (w > 760 ? 0.47 : 0.43), go), r: mix(rest.r, r, go),
      ecl: smooth(0.64, 0.76, L) * (1 - smooth(0.95, 1, L) * 0.5), turn: mix(rest.turn, -0.55, go),
    };
    if (L < 1 || m.y + m.r * 2.5 > 0) heroMoon = m;
    const gone = 1 - smooth(0.03, 0.20, L);
    for (const c of el.copy) { c.style.opacity = gone; c.style.transform = flat ? "" : `translateY(calc(var(--y0, 0px) - ${(L * 150).toFixed(1)}px))`; c.style.visibility = gone ? "" : "hidden"; }
    const t = smooth(0.70, 0.82, L);
    el.total.style.opacity = t; el.total.style.visibility = t ? "visible" : "hidden";
    if (t) el.total.style.transform = `translate(-50%,-50%) translate(${m.x.toFixed(1)}px,${(m.y - top).toFixed(1)}px) scale(${mix(0.86, 1, t).toFixed(3)})`;
    return { m, lift: L, up };
  }
  let heroMoon = null;

  /* ——— Tokens in orbit ——— */
  let planets = [], spin = 0, paths = {};
  function setTokens(list, icon) {
    const ada = list.find((t) => t.ticker === "ADA");
    if (ada && el.total) {
      const c = ada.ch24 >= 0 ? "up" : "down";
      el.total.innerHTML = `<small>1 ADA</small><b>${window.ND.fmt.dollar ? "$" + (+ada.price).toFixed(4) : ""}</b><span class="${c}">${pct(ada.ch24 || 0)} today</span>`;
    }
    const stable = /^(USD|DJED|IUSD|EUR)|USD[A-Z]?$/i;
    const T = list.filter((t) => t.verified && t.cg && t.ticker !== "ADA" && t.mcap > 0 && t.ch24 != null && t.image && !stable.test(t.ticker)).sort((a, b) => b.mcap - a.mcap).slice(0, W < 760 ? 8 : 11);
    const key = T.map((t) => t.id).join();
    if (key !== setTokens.key) {
      setTokens.key = key;
      const big = Math.log(T[0] ? T[0].mcap : 1), small = Math.log(T.length ? T[T.length - 1].mcap : 1);
      el.orbits.querySelectorAll(".planet").forEach((n) => n.remove());
      planets = T.map((t, i) => {
        const a = document.createElement("a"), k = (Math.log(t.mcap) - small) / (big - small || 1);
        a.className = "planet"; a.href = "#token/" + encodeURIComponent(t.id);
        a.innerHTML = `${icon(t)}<i class="shade"></i><span class="pname"><b></b><em></em></span>`;
        a.querySelector("b").textContent = t.ticker;
        el.orbits.append(a);
        return { t, i, a, shade: a.querySelector(".shade"), em: a.querySelector("em"), size: 24 + 30 * k, at: i * 2.39996 + 0.6 };
      });
    }
    T.forEach((t, i) => {
      const p = planets[i]; p.t = t;
      // heavier trading for its size turns a token faster
      p.speed = 0.05 + 0.5 * Math.min(1, Math.sqrt((t.vol || 0) / t.mcap));
      p.em.textContent = pct(t.ch24); p.em.className = t.ch24 >= 0 ? "up" : "down";
      p.a.classList.toggle("up", t.ch24 >= 0); p.a.classList.toggle("down", t.ch24 < 0);
    });
  }
  function orbit(now, dt) {
    const P = reduce.matches ? 0.5 : through(el.orbit), box = el.orbits.getBoundingClientRect(), w = box.width, h = box.height;
    spin += dt * (1 + Math.abs(v) * 0.0012);
    // from almost edge-on and close, up to a view over the whole system
    const q = smooth(-0.35, 0.75, P), tilt = mix(1.47, W < 760 ? 0.86 : 1.06, q), zoom = mix(1.9, 1, smooth(-0.3, 0.6, P)) * (1 + 1.6 * smooth(0.86, 1.25, P));
    const R = Math.min(w * (W < 760 ? 0.40 : 0.44), h * 0.56 / Math.cos(tilt * 0.92)), st = Math.sin(tilt), ct = Math.cos(tilt), roll = mix(-0.34, -0.10, q), cr = Math.cos(roll), sr = Math.sin(roll);
    const n = planets.length, fade = smooth(-0.5, -0.05, P) * (1 - smooth(1.0, 1.35, P));
    el.orbits.style.opacity = reduce.matches ? 1 : fade.toFixed(3);
    el.sun.style.transform = `translate(-50%,-50%) scale(${(zoom * 0.5 + 0.5).toFixed(3)})`;
    const D = Math.min(devicePixelRatio || 1, 2), key = w + "x" + h + D;
    if (key !== paths.key) { paths.key = key; el.paths.width = w * D; el.paths.height = h * D; }
    const pen = el.paths.getContext("2d"), ox = w * (W < 760 ? 0.5 : 0.54), oy = h * (W < 760 ? 0.6 : 0.55);
    pen.setTransform(D, 0, 0, D, ox * D, oy * D); pen.clearRect(-ox, -oy, w, h); pen.lineCap = "round";
    const place = (ang, r) => { const x0 = Math.cos(ang) * r, y0 = Math.sin(ang) * r * ct, f = 900 / (900 - Math.min(700, Math.sin(ang) * r * st)); return [(x0 * cr - y0 * sr) * f, (x0 * sr + y0 * cr) * f, f]; };
    for (const p of planets) {
      const r = R * zoom * (0.40 + 0.60 * (p.i + 0.5) / n), a = p.at + spin * p.speed * 0.55 + clamp(P, -0.5, 1.3) * (1.5 - p.i * 0.08);
      const z = Math.sin(a) * r * st, [x, yy, f] = place(a, r);
      const s = clamp(f, 0.55, 1.9) * Math.sqrt(zoom);
      p.a.style.transform = `translate(${x.toFixed(1)}px,${yy.toFixed(1)}px) translate(-50%,-50%) scale(${(s * p.size / 54).toFixed(3)})`;
      p.a.style.setProperty("--k", (1 / (s * p.size / 54)).toFixed(2));
      p.a.style.opacity = clamp(0.45 + 0.55 * (z / r + 1) * 0.9, 0, 1).toFixed(2);
      const front = z > 0 ? 3 : 1; if (p.front !== front) { p.front = front; p.a.style.zIndex = front; }
      p.shade.style.transform = `rotate(${Math.atan2(-yy, -x).toFixed(2)}rad)`; // lit from ADA's side
      // its path, and the trail it leaves along it
      pen.beginPath(); for (let j = 0; j <= 72; j++) { const q2 = place((j / 72) * 6.2832, r); if (j) pen.lineTo(q2[0], q2[1]); else pen.moveTo(q2[0], q2[1]); }
      pen.strokeStyle = "rgba(190,196,255,.17)"; pen.lineWidth = 1; pen.stroke();
      const rgb = p.t.ch24 >= 0 ? "96,232,176" : "255,132,104", n2 = 22; let was = place(a, r);
      for (let j = 1; j <= n2; j++) { const q2 = place(a - j * 0.052, r); pen.strokeStyle = `rgba(${rgb},${((1 - j / n2) ** 1.6 * 0.85).toFixed(3)})`; pen.lineWidth = (1 - j / n2) * 3.4 * was[2] + 0.4; pen.beginPath(); pen.moveTo(was[0], was[1]); pen.lineTo(q2[0], q2[1]); pen.stroke(); was = q2; }
    }
  }

  /* ——— Trades as meteors ——— */
  let trades = [], told = new Set(), turn = 0, rocks = [], dust = [], scars = [], nextRock = 0, ctx, sized = "";
  const UP = "150,240,203", DOWN = "255,150,124";
  function setTrades(list) {
    const fresh = trades.length ? list.filter((x) => x.at > trades[0].at) : [];
    trades = list.filter((x) => x.usd >= 5).slice(0, 60);
    if (fresh.length) window.SWARM.meteor(fresh[0].buy ? [.45, 1, .75] : [1, .52, .38]);
  }
  function launch(now) {
    if (!trades.length) return;
    // new ones first, then the recent ones again, never the same figure twice running
    const same = (t) => launch.was && t.pair === launch.was.pair && t.usd === launch.was.usd;
    let x = trades.find((t) => !told.has(t.id) && !same(t));
    for (let i = 0; !x && i < trades.length; i++) { const t = trades[turn++ % trades.length]; if (!same(t) || i === trades.length - 1) x = t; }
    launch.was = x;
    told.add(x.id);
    const lane = launch.lane = ((launch.lane || 0.1) + 0.618) % 1, side = lane * 2 - 1;
    rocks.push({ x, at: now, f: side * (W < 760 ? 0.42 : 0.62), d: 0.80 + 0.15 * ((turn * 0.618 + lane * 3) % 1), from: side > 0 ? -1 : 1, w: 1.5 + Math.log10(1 + x.usd) * 0.9, hit: false });
  }
  function rain(now, dt) {
    const P = through(el.rain), box = el.rocks.getBoundingClientRect(), w = box.width, h = box.height, D = Math.min(devicePixelRatio || 1, 2);
    const k = w + "x" + h + D; if (k !== sized) { sized = k; el.rocks.width = w * D; el.rocks.height = h * D; ctx = el.rocks.getContext("2d"); }
    // the moon climbs over the bottom of the screen
    const rise = smooth(-0.55, 0.25, P), r = Math.min(W < 760 ? W * 0.98 : W * 0.50, H * 1.0), drop = smooth(0.95, 1.5, P);
    const cy = h + r * mix(1.35, 0.34, rise) + drop * 60, cx = w / 2;
    const moon = { x: cx, y: box.top + cy, r, phase: 0.735, turn: -0.62 + P * 0.16, lib: [P * 0.16 - 0.08, -0.05 + P * 0.06], show: smooth(-0.75, -0.25, P), t: now / 1000, ecl: 0, near: 1, busy: Math.abs(v) > 2 };
    ctx.setTransform(D, 0, 0, D, 0, 0); ctx.clearRect(0, 0, w, h);
    if (P > -0.15 && P < 1.2 && now > nextRock) { launch(now); nextRock = now + mix(1700, 800, clamp(Math.abs(v) / 900)); }
    const spot = (o) => ({ x: cx + Math.sin(o.f) * r * o.d, y: cy - Math.cos(o.f) * r * o.d });
    ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round";
    scars = scars.filter((s) => now - s.at < 9000);
    for (const s of scars) { // ground still glowing where it was struck
      const q = (now - s.at) / 9000, p = spot(s), g = s.w * 5 * (1 - q * 0.4);
      ctx.globalAlpha = (1 - q) * 0.8; ctx.drawImage(glow(s.rgb), p.x - g, p.y - g * 0.42, g * 2, g * 0.84);
    }
    rocks = rocks.filter((m) => now - m.at < 4600);
    for (const m of rocks) {
      const rgb = m.x.buy ? UP : DOWN, to = spot(m), q = (now - m.at) / 760, a = { x: to.x + m.from * h * 0.52, y: to.y - h * 0.95 };
      if (q < 1.25) {
        const e = clamp(q), b = Math.max(0, q * 1.15 - 0.42), hx = mix(a.x, to.x, e), hy = mix(a.y, to.y, e), tx = mix(a.x, to.x, Math.min(b, e)), ty = mix(a.y, to.y, Math.min(b, e));
        const g = ctx.createLinearGradient(tx, ty, hx, hy); g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(0.7, `rgba(${rgb},.5)`); g.addColorStop(1, "rgba(255,250,240,1)");
        ctx.globalAlpha = 1; ctx.strokeStyle = g; ctx.lineWidth = m.w * 1.5; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
        if (q < 1) { const s = 12 + m.w * 6; ctx.drawImage(glow(rgb), hx - s, hy - s, s * 2, s * 2); }
      }
      if (q >= 1 && !m.hit) {
        m.hit = true; scars.push({ f: m.f, d: m.d, at: now, rgb, w: 3 + m.w * 1.6 });
        for (let i = 0; i < 16; i++) { const t = (i / 16) * Math.PI - Math.PI, s = (34 + 60 * ((i * 0.618) % 1)) * (0.5 + m.w * 0.22); dust.push({ x: to.x, y: to.y, vx: Math.cos(t) * s, vy: Math.sin(t) * s * 1.15 - 20, at: now, rgb }); }
      }
      if (m.hit) {
        const z = (now - m.at - 760) / 900;
        if (z < 1) {
          const s = (26 + m.w * 16) * (0.5 + z); ctx.globalAlpha = (1 - z) ** 2; ctx.drawImage(glow("255,244,224"), to.x - s, to.y - s, s * 2, s * 2);
          ctx.globalAlpha = (1 - z) * 0.9; ctx.strokeStyle = `rgb(${rgb})`; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(to.x, to.y, z * (30 + m.w * 14), z * (11 + m.w * 5), m.f * 0.8, 0, 7); ctx.stroke();
        }
        const show = smooth(760, 1050, now - m.at) * (1 - smooth(3900, 4600, now - m.at));
        // one reading at a time in the same place
        const clash = rocks.some((o) => o !== m && o.at > m.at && o.hit && Math.abs(spot(o).x - to.x) < 170);
        m.dim = clamp((m.dim || 0) + (clash ? dt * 4 : 0)); label(m, to, show * (1 - m.dim), rgb, w, h);
      }
    }
    dust = dust.filter((d) => now - d.at < 1300);
    ctx.globalCompositeOperation = "lighter";
    for (const d of dust) { const t = (now - d.at) / 1000, x = d.x + d.vx * t, yy = d.y + d.vy * t + 46 * t * t; ctx.globalAlpha = clamp(1.3 - t) * 0.9; ctx.fillStyle = `rgb(${d.rgb})`; ctx.fillRect(x, yy, 1.8, 1.8); }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    return moon;
  }
  function label(m, p, show, rgb, w, h) {
    if (show <= 0) return;
    const fmt = window.ND.fmt, name = m.x.pair.split("/")[0], sum = fmt.usd(m.x.usd), what = `${m.x.buy ? "Bought" : "Sold"} ${name}, ${fmt.timeAgo(m.x.at)}`;
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = show; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.font = "500 13px Geist, system-ui, sans-serif"; const bw = Math.max(96, ctx.measureText(what).width) + 26, bh = 54;
    const x = clamp(p.x - bw / 2, 8, w - bw - 8), y0 = Math.min(h - bh - 60, p.y - bh - 24) - 8 * show;
    ctx.fillStyle = "rgba(9,10,26,.9)"; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y0, bw, bh, 13); else ctx.rect(x, y0, bw, bh); ctx.fill();
    ctx.fillStyle = "#d9d6e2"; ctx.fillText(what, x + 13, y0 + 38);
    ctx.font = "600 19px Geist, system-ui, sans-serif"; ctx.fillStyle = `rgb(${rgb})`; ctx.fillText(sum, x + 13, y0 + 18);
    ctx.globalCompositeOperation = "lighter";
  }
  const glows = {};
  function glow(rgb) {
    if (glows[rgb]) return glows[rgb];
    const c = document.createElement("canvas"), x = ((c.width = c.height = 96), c.getContext("2d")), g = x.createRadialGradient(48, 48, 0, 48, 48, 48);
    g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.16, `rgba(${rgb},.55)`); g.addColorStop(0.45, `rgba(${rgb},.12)`); g.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = g; x.fillRect(0, 0, 96, 96);
    return (glows[rgb] = c);
  }

  /* ——— A year of value locked ——— */
  let year = null, shown = "";
  function setTvl(history) { if (!history || history.length < 30) return; year = history.slice(-366); el.tide.hidden = false; }
  function tide() {
    const P = through(el.tide), k = reduce.matches ? 1 : smooth(0, 0.86, P) * 0.999 + 0.001, on = smooth(-0.55, 0, P) * (1 - smooth(1.0, 1.45, P));
    window.SWARM.show("tvl", year.map((p) => p.v), "year");
    const wide = W > 760;
    window.SWARM.stage = { scatter: 1 - on, fade: 0.25 + on * 1.05, px: 1 + on * (wide ? 0.55 : 0.25), cut: -1.5 + 3 * k, x: W / 2, y: el.tide.firstElementChild.getBoundingClientRect().top + H * (wide ? 0.60 : 0.55), scale: wide ? Math.min(W * 0.27, 470) : W * 0.33 };
    const p = year[Math.round(k * (year.length - 1))], text = window.ND.fmt.dollar(p.v) + "|" + new Date(p.t).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
    if (text !== shown) {
      shown = text; const [a, b] = text.split("|"), from = year[0].v;
      el.tideVal.textContent = a; el.tideDate.textContent = b;
      el.tideCh.textContent = k > 0.02 ? pct((p.v / from - 1) * 100) + " since " + new Date(year[0].t).toLocaleDateString("en-US", { month: "long", year: "numeric" }) : ""; el.tideCh.className = p.v >= from ? "up" : "down";
    }
  }

  function frame(now) {
    const dt = Math.min(0.06, (now - (frame.at || now)) / 1000); frame.at = now;
    step(now); H = innerHeight; W = innerWidth; panning = night(dt || 0.016);
    const sky = el.track.getBoundingClientRect();
    const was = covered; covered = route === "overview" && sky.bottom > H * 0.9 && lift < 0.34;
    stars = route !== "overview" ? 1 : sky.bottom > H * 0.9 ? smooth(0.34, 0.62, lift) : 1;
    if (was && !covered) window.SWARM.wake();
    if (route !== "overview") return;
    if (near(el.orbit) && planets.length) orbit(now, dt);
    if (window.MOON.failed) el.rain.hidden = true; // no ground for them to land on
    const r = el.rain.getBoundingClientRect(), t = el.tide.getBoundingClientRect();
    if (r.height && r.top < H * 2.5 && r.bottom > 0) window.MOON.closer();
    if (r.height && r.top < H && r.bottom > 0) { const m = rain(now, dt); if (sky.bottom < 0) window.MOON.draw(m); }
    else if (sky.bottom < 0) window.MOON.draw({ show: 0 });
    if (year && t.height && t.top < H && t.bottom > 0 && window.SWARM.ok) tide(); else { window.SWARM.stage = null; if (year) window.SWARM.show("overview"); }
  }
  /* A device that can't keep up gets softer scenes, one step at a time, and keeps
     that setting for the visit. Scenes read FLIGHT.q: 0 is full quality. */
  let q = 0, fixed = false, pace = 16, count = 0, prev = 0;
  try { const s = sessionStorage.getItem("nd-quality") || ""; fixed = s[0] === "f"; q = clamp(+s.replace("f", "") || 0, 0, 3); } catch (_) {}
  function watchPace(now) {
    const d = now - prev; prev = now;
    if (fixed || q > 2 || d > 250 || d <= 0) { count = 0; return; }
    pace += (d - pace) * 0.06;
    if (++count > 70 && pace > 27) {
      q++; count = 0; pace = 16;
      try { sessionStorage.setItem("nd-quality", q); } catch (_) {}
      window.MOON.size(); window.SKY.size(); document.body.classList.toggle("calm", q > 1);
    }
  }

  let covered = true, lastFrame = 0, panning = false, stars = 0;
  function loop(now) {
    raf = 0;
    if (document.hidden || reduce.matches) return;
    watchPace(now);
    const idle = Math.abs(scrollY - y) < 0.5;
    if (now - lastFrame > (idle ? 24 : 7)) { lastFrame = now; frame(now); }
    // off the homepage the loop only runs while the page is still gliding
    if (route === "overview" || !idle || panning) raf = requestAnimationFrame(loop);
  }
  const wake = () => { if (!raf && !document.hidden) { if (reduce.matches) frame(performance.now()); else raf = requestAnimationFrame(loop); } };

  function mount() {
    el = {
      night: $("#night"),
      track: $(".sky-track"), sky: $(".sky"), total: $(".totality"), copy: [...document.querySelectorAll(".sky-copy,.sky-key,.cue")],
      orbit: $("#chOrbit"), orbits: $("#orbits"), paths: $("#paths"), sun: $("#orbits .sun"), rain: $("#chRain"), rocks: $("#rocks"),
      tide: $("#chTide"), tideVal: $("#tideVal"), tideDate: $("#tideDate"), tideCh: $("#tideCh"),
    };
    addEventListener("scroll", wake, { passive: true });
    addEventListener("resize", () => { window.MOON.size(); wake(); });
    document.addEventListener("visibilitychange", wake);
    reduce.addEventListener("change", () => location.reload());
    wake();
  }
  return {
    mount, step, hero, setTokens, setTrades, setTvl, get tide() { return !!year; },
    route(r) { route = r; y = scrollY; covered = r === "overview" && scrollY < 40; if (r !== "overview") window.SWARM.stage = null; wake(); },
    get q() { return q; }, get stars() { return stars; }, get y() { return y; }, get v() { return v; }, get lift() { return lift; }, get covered() { return covered; }, get moving() { return Math.abs(v) > 4 || Math.abs(scrollY - y) > 1; },
  };
})();
