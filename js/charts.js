/* NightDream — animated canvas charts, no dependencies.
   Lines draw themselves in, then morph when the range or the data changes.
   A chart only spends frames while something is actually moving; the pulsing
   live point is a DOM element, so an idle chart costs nothing. */
window.NDCharts = (function () {
  "use strict";
  const C = { up: "#00a866", down: "#f0325a", blue: "#0b43e0", grid: "#e7e5ee", text: "#645f76", ink: "#14121f", hole: "#fff" };
  const PALETTE = ["#2f62ff", "#ff6a3d", "#ffcf24", "#9a5cff", "#19c590", "#ff8ac2", "#45bdff", "#a39eb6"];
  /* Canvas text and lines follow the page's bright or dark colours. */
  function theme() {
    const s = getComputedStyle(document.documentElement), v = (k) => s.getPropertyValue(k).trim(), dark = document.documentElement.dataset.theme === "dark";
    Object.assign(C, { grid: v("--line"), text: v("--mut"), ink: v("--ink"), hole: v("--soft"), up: dark ? "#2fd991" : "#00a866", down: dark ? "#ff6b82" : "#f0325a", blue: dark ? "#7d9bff" : "#0b43e0" });
  }
  const FONT = "600 14px Gabarito, system-ui, sans-serif";
  const reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  const easeOut = (k) => 1 - Math.pow(1 - k, 3);
  const live = new WeakMap(); // canvas → chart state

  /* Trim a {t,v} series to the last N hours of real time. Feeds return series
     at different densities, so this goes by timestamp, never by point count. */
  const RANGE_HOURS = { "1H": 1, "24H": 24, "7D": 168, "30D": 720, "1Y": 8760 };
  function sliceRange(series, range) {
    if (!series || !series.length) return [];
    const hours = RANGE_HOURS[range];
    const last = series[series.length - 1].t;
    if (!hours || !Number.isFinite(last)) return series.slice();
    const from = last - hours * 3600e3 * 1.02; // slack for a feed that starts a few minutes late
    return series.filter((p) => p.t >= from);
  }

  let cur = "$"; // currency sign of the chart being drawn
  function axis(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return cur + (v / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return cur + (v / 1e6).toFixed(1) + "M";
    if (a >= 1e3) return cur + (v / 1e3).toFixed(1) + "K";
    if (a >= 1) return cur + v.toFixed(2);
    if (!a) return cur + "0";
    return cur + (a < 1e-6 ? v.toExponential(1) : Number(v.toPrecision(3)).toFixed(Math.min(10, 2 - Math.floor(Math.log10(a)))));
  }
  function exact(v) {
    if (v == null || !isFinite(v)) return "—";
    const a = Math.abs(v);
    if (a >= 1) return cur + v.toLocaleString("en-US", { maximumFractionDigits: a >= 1000 ? 0 : 2, minimumFractionDigits: a >= 1000 ? 0 : 2 });
    return a > 0 && a < 1e-7 ? cur + v.toExponential(3) : cur + Number(v.toPrecision(5)).toLocaleString("en-US", { maximumFractionDigits: 12 });
  }
  function timeLabel(t, spanMs) {
    const d = new Date(t);
    if (spanMs <= 36 * 3600e3) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    if (spanMs > 200 * 86400e3) return d.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  const fullTime = (t, spanMs) => new Date(t).toLocaleString(undefined, spanMs > 100 * 86400e3
    ? { year: "numeric", month: "short", day: "numeric" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  /* a11y: every canvas carries a text equivalent */
  function describe(canvas, label, summary) {
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", summary ? `${label}. ${summary}` : `${label}. No data available.`);
  }

  function prep(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 600, h = canvas.clientHeight || 260;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = FONT;
    return { ctx, w, h };
  }
  function noData(canvas, label) {
    const { ctx, w, h } = prep(canvas);
    ctx.fillStyle = C.text; ctx.textAlign = "center";
    ctx.fillText("No price history for this range", w / 2, h / 2);
    describe(canvas, label, null);
    overlay(canvas).hide();
  }

  /* Tooltip + live dot, placed over the canvas */
  function overlay(canvas) {
    const wrap = canvas.parentElement;
    let tip = wrap.querySelector(".chart-tip"), dot = wrap.querySelector(".chart-dot");
    if (!tip) {
      tip = document.createElement("div"); tip.className = "chart-tip"; tip.hidden = true;
      dot = document.createElement("i"); dot.className = "chart-dot"; dot.hidden = true;
      wrap.append(tip, dot);
    }
    return {
      tip, dot,
      hide() { tip.hidden = true; dot.hidden = true; },
      show(x, w, main, sub, cls) {
        tip.replaceChildren();
        const b = document.createElement("strong"), s = document.createElement("span");
        b.textContent = main; s.textContent = sub; if (cls) b.className = cls;
        tip.append(b, s); tip.hidden = false;
        const tw = tip.offsetWidth;
        tip.style.left = Math.max(4, Math.min(w - tw - 4, x - tw / 2)) + "px";
      },
    };
  }

  function animate(st, ms, step) {
    cancelAnimationFrame(st.raf);
    if (reduce.matches || document.hidden) { step(1); return; }
    const t0 = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      step(easeOut(k));
      if (k < 1) st.raf = requestAnimationFrame(tick);
    };
    st.raf = requestAnimationFrame(tick);
  }

  /* Pointer handling shared by line and candle charts. pan-y keeps vertical
     page scrolling working when a finger lands on a chart. */
  function bindHover(canvas, st) {
    if (st.bound) return;
    st.bound = true;
    canvas.style.touchAction = "pan-y";
    const move = (e) => {
      const x = e.clientX - canvas.getBoundingClientRect().left;
      const i = st.pick ? st.pick(x) : -1;
      if (i === st.hover) return;
      st.hover = i; st.paint(1);
    };
    const leave = () => { st.hover = -1; overlay(canvas).tip.hidden = true; st.paint && st.paint(1); };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerdown", move);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("pointercancel", leave);
    let first = true;
    new ResizeObserver(() => { if (first) { first = false; return; } if (st.paint && canvas.clientWidth) st.paint(1); }).observe(canvas);
  }
  function stateOf(canvas) {
    let st = live.get(canvas);
    if (!st) { st = { hover: -1, raf: 0 }; live.set(canvas, st); }
    return st;
  }

  function valueGrid(ctx, x0, y0, cw, ch, min, max, ticks) {
    ctx.lineWidth = 1; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    for (let i = 0; i <= ticks; i++) {
      const y = Math.round(y0 + (ch * i) / ticks) + 0.5;
      ctx.strokeStyle = C.grid;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + cw, y); ctx.stroke();
      ctx.fillStyle = C.text;
      ctx.fillText(axis(max - ((max - min) * i) / ticks), x0 + cw + 13, y);
    }
  }

  const N = 180; // samples used while morphing
  function sampleAt(data, k) {
    const f = k * (data.length - 1), i = Math.floor(f), a = data[i], b = data[Math.min(i + 1, data.length - 1)];
    return a.v + (b.v - a.v) * (f - i);
  }

  /* series: [{t,v}] · opts: { range, color, chartLabel, zero, live, onHover } */
  function drawLineChart(canvas, series, opts) {
    if (!canvas) return;
    opts = opts || {};
    const label = opts.chartLabel || "Price chart";
    const data = sliceRange(series, opts.range);
    const st = stateOf(canvas);
    cur = st.sym = opts.sym || "$";
    if (data.length < 2) { st.shape = null; st.paint = null; noData(canvas, label); return; }
    const first = data[0], last = data[data.length - 1], span = last.t - first.t;
    let min = Infinity, max = -Infinity;
    for (const d of data) { if (d.v < min) min = d.v; if (d.v > max) max = d.v; }
    const chg = first.v ? ((last.v - first.v) / Math.abs(first.v)) * 100 : 0;
    describe(canvas, label, `Range ${opts.range || "all"}: latest ${exact(last.v)}, ${chg >= 0 ? "up" : "down"} ${Math.abs(chg).toFixed(2)}%, high ${exact(max)}, low ${exact(min)}.`);
    const padV = (max - min || Math.abs(max) * 0.02 || 1) * 0.1;
    min = opts.zero ? 0 : min - padV; max += padV;
    const tone = opts.color || (last.v >= first.v ? "up" : "down");

    // where the line stands now → where it is going
    const from = st.shape, to = { min, max, v: Array.from({ length: N }, (_, i) => sampleAt(data, i / (N - 1))) };
    const entering = !from;
    st.shape = to; st.hover = -1;
    const ov = overlay(canvas);

    st.paint = (k) => {
      cur = st.sym;
      const color = C[tone] || tone;
      const { ctx, w, h } = prep(canvas);
      const x0 = 2, y0 = 12, cw = w - axisPad(ctx, min, max), ch = h - 42;
      const mn = entering ? min : from.min + (min - from.min) * k, mx = entering ? max : from.max + (max - from.max) * k;
      valueGrid(ctx, x0, y0, cw, ch, mn, mx, h < 200 ? 2 : 4);
      const Y = (v) => y0 + ch * (1 - (v - mn) / (mx - mn || 1));
      const settled = k >= 1, n = settled ? data.length : N;
      const X = (i) => x0 + (cw * i) / (n - 1);
      const val = (i) => settled ? data[i].v : entering ? to.v[i] : from.v[i] + (to.v[i] - from.v[i]) * k;
      ctx.save();
      if (entering && !settled) { ctx.beginPath(); ctx.rect(0, 0, x0 + cw * k + 1, h); ctx.clip(); }
      const line = new Path2D();
      for (let i = 0; i < n; i++) i ? line.lineTo(X(i), Y(val(i))) : line.moveTo(X(i), Y(val(i)));
      const area = new Path2D(line);
      area.lineTo(x0 + cw, y0 + ch); area.lineTo(x0, y0 + ch); area.closePath();
      ctx.fillStyle = color + "26"; ctx.fill(area);
      ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.stroke(line);
      ctx.restore();
      // time axis
      ctx.fillStyle = C.text; ctx.textBaseline = "alphabetic";
      const ticks = Math.max(2, Math.min(6, Math.floor(cw / 100)));
      for (let q = 0; q < ticks; q++) {
        const i = Math.round((q * (data.length - 1)) / (ticks - 1));
        ctx.textAlign = q === 0 ? "left" : q === ticks - 1 ? "right" : "center";
        ctx.fillText(timeLabel(data[i].t, span), x0 + (cw * q) / (ticks - 1), h - 6);
      }
      // live point
      ov.dot.hidden = !settled || opts.live === false;
      if (settled) { ov.dot.style.cssText = `left:${x0 + cw}px;top:${Y(last.v)}px;--c:${color}`; }
      const i = st.hover;
      if (settled && i >= 0 && data[i]) {
        const x = X(i), y = Y(data[i].v);
        ctx.strokeStyle = C.text; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + ch); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fillStyle = C.hole; ctx.fill();
        ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.stroke();
        ov.show(x, w, exact(data[i].v), fullTime(data[i].t, span));
      }
      if (settled) st.pick = (px) => (px < x0 - 8 || px > x0 + cw + 12 ? -1 : Math.max(0, Math.min(data.length - 1, Math.round(((px - x0) / cw) * (data.length - 1)))));
    };
    st.pick = null;
    bindHover(canvas, st);
    ov.tip.hidden = true;
    animate(st, entering ? 1300 : 650, st.paint);
  }

  /* OHLC candlesticks: [{t,o,h,l,c}] */
  /* Room for the widest price label, so long small prices never touch the line. */
  function axisPad(ctx, min, max) {
    ctx.font = FONT;
    return Math.ceil(Math.max(ctx.measureText(axis(min)).width, ctx.measureText(axis(max)).width, 42)) + 16;
  }
  function drawCandles(canvas, candles, opts) {
    if (!canvas) return;
    opts = opts || {};
    const label = opts.chartLabel || "Price chart";
    const st = stateOf(canvas), ov = overlay(canvas);
    st.shape = null; st.hover = -1; st.pick = null;
    cur = st.sym = opts.sym || "$";
    if (!candles || candles.length < 2) { st.paint = null; noData(canvas, label); return; }
    const data = candles.slice(-160);
    let min = Infinity, max = -Infinity;
    data.forEach((c) => { min = Math.min(min, c.l); max = Math.max(max, c.h); });
    const maxVol = Math.max(0, ...data.map((c) => c.vol || 0));
    const a = data[0], z = data[data.length - 1], span = z.t - a.t, chg = a.o ? ((z.c - a.o) / a.o) * 100 : 0;
    describe(canvas, label, `${data.length} candles, range ${opts.range || "all"}: opened ${exact(a.o)}, closed ${exact(z.c)}, ${chg >= 0 ? "up" : "down"} ${Math.abs(chg).toFixed(2)}%, high ${exact(max)}, low ${exact(min)}.`);
    const padV = (max - min || max * 0.02 || 1) * 0.08; min -= padV; max += padV;
    ov.dot.hidden = true; ov.tip.hidden = true;
    st.paint = (k) => {
      cur = st.sym;
      const { ctx, w, h } = prep(canvas);
      const x0 = 2, y0 = 12, cw = w - axisPad(ctx, min, max), full = h - 42, ch = maxVol ? full * 0.8 : full, step = cw / data.length, bw = Math.max(1.5, Math.min(14, step * 0.64));
      const Y = (v) => y0 + ch * (1 - (v - min) / (max - min));
      valueGrid(ctx, x0, y0, cw, ch, min, max, h < 200 ? 2 : 4);
      if (maxVol) data.forEach((c, i) => { // volume, along the foot of the chart
        const bh = (c.vol / maxVol) * full * 0.16 * Math.max(0, Math.min(1, k * 1.6 - (i / data.length) * 0.6));
        ctx.globalAlpha = st.hover === i ? 0.75 : 0.34; ctx.fillStyle = c.c >= c.o ? C.up : C.down;
        ctx.fillRect(x0 + step * (i + 0.5) - bw / 2, y0 + full - bh, bw, bh);
      });
      ctx.globalAlpha = 1;
      data.forEach((c, i) => {
        const q = Math.max(0, Math.min(1, k * 1.6 - (i / data.length) * 0.6)); // left to right
        if (!q) return;
        const x = x0 + step * (i + 0.5), mid = Y((c.o + c.c) / 2), g = (y) => mid + (y - mid) * q;
        ctx.globalAlpha = q * (st.hover >= 0 && st.hover !== i ? 0.55 : 1);
        ctx.fillStyle = ctx.strokeStyle = c.c >= c.o ? C.up : C.down; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, g(Y(c.h))); ctx.lineTo(x, g(Y(c.l))); ctx.stroke();
        const top = g(Math.min(Y(c.o), Y(c.c)));
        ctx.fillRect(x - bw / 2, top, bw, Math.max(1.5, g(Math.max(Y(c.o), Y(c.c))) - top));
      });
      ctx.globalAlpha = 1; ctx.fillStyle = C.text; ctx.textBaseline = "alphabetic";
      const ticks = Math.max(2, Math.min(6, Math.floor(cw / 100)));
      for (let q = 0; q < ticks; q++) {
        const i = Math.round((q * (data.length - 1)) / (ticks - 1));
        ctx.textAlign = q === 0 ? "left" : q === ticks - 1 ? "right" : "center";
        ctx.fillText(timeLabel(data[i].t, span), x0 + (cw * q) / (ticks - 1), h - 6);
      }
      const c = data[st.hover];
      if (k >= 1 && c) ov.show(x0 + step * (st.hover + 0.5), w, exact(c.c),
        `Open ${exact(c.o)}, high ${exact(c.h)}, low ${exact(c.l)}${maxVol ? `, volume ${axis(c.vol)}` : ""}. ${fullTime(c.t, span)}`, c.c >= c.o ? "up" : "down");
      if (k >= 1) st.pick = (px) => { const i = Math.floor((px - x0) / step); return i < 0 || i >= data.length ? -1 : i; };
    };
    bindHover(canvas, st);
    animate(st, 1100, st.paint);
  }

  /* slices: [{label, pct}] */
  function drawDonut(canvas, slices, opts) {
    if (!canvas) return;
    opts = opts || {};
    const label = opts.chartLabel || "Share chart";
    if (!slices || !slices.length) { describe(canvas, label, null); return; }
    describe(canvas, label, `Largest shares: ${slices.slice(0, 5).map((s) => `${s.label} ${(+s.pct).toFixed(1)}%`).join(", ")}.`);
    const st = stateOf(canvas), total = slices.reduce((s, x) => s + x.pct, 0) || 1;
    animate(st, 1000, (st.paint = (k) => {
      const { ctx, w, h } = prep(canvas), r = Math.min(w, h) / 2 - 4;
      let ang = -Math.PI / 2;
      slices.forEach((s, i) => {
        const a = (s.pct / total) * Math.PI * 2 * k, gap = Math.min(0.025, a / 3);
        ctx.beginPath(); ctx.arc(w / 2, h / 2, r, ang + gap, ang + a - gap);
        ctx.arc(w / 2, h / 2, r * 0.58, ang + a - gap, ang + gap, true); ctx.closePath();
        ctx.fillStyle = PALETTE[Math.min(i, PALETTE.length - 1)]; ctx.fill();
        ang += a;
      });
    }));
  }

  /* Inline SVG sparkline: a string, so a 100-row table stays one innerHTML. */
  function spark(values, w, h) {
    const v = (values || []).filter(Number.isFinite);
    if (v.length < 8) return "";
    w = w || 104; h = h || 30;
    const step = Math.max(1, Math.floor(v.length / 42)), pts = v.filter((_, i) => i % step === 0 || i === v.length - 1);
    const min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
    const xy = pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(h - 3 - ((p - min) / span) * (h - 6)).toFixed(1)}`);
    const col = v[v.length - 1] >= v[0] ? "var(--up)" : "var(--down)";
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polygon points="0,${h} ${xy.join(" ")} ${w},${h}" fill="${col}" opacity=".14"/><polyline points="${xy.join(" ")}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/></svg>`;
  }

  /* Squarified treemap: items [{size}] → [{x,y,w,h,item}] filling w × h */
  function treemap(items, w, h) {
    const list = items.filter((i) => i.size > 0).sort((a, b) => b.size - a.size);
    const total = list.reduce((s, i) => s + i.size, 0), out = [];
    let box = { x: 0, y: 0, w, h }, i = 0;
    const scale = (w * h) / (total || 1);
    while (i < list.length) {
      const side = Math.min(box.w, box.h);
      let row = [], sum = 0, worst = Infinity;
      while (i < list.length) {
        const a = list[i].size * scale, s2 = sum + a;
        const big = Math.max(a, ...row.map((r) => r.a)), small = Math.min(a, ...row.map((r) => r.a));
        const ratio = Math.max((side * side * big) / (s2 * s2), (s2 * s2) / (side * side * small));
        if (row.length && ratio > worst) break;
        row.push({ a, item: list[i++] }); sum = s2; worst = ratio;
      }
      const thick = sum / side;
      let off = 0;
      for (const r of row) {
        const len = r.a / thick;
        out.push(box.w >= box.h ? { x: box.x, y: box.y + off, w: thick, h: len, item: r.item } : { x: box.x + off, y: box.y, w: len, h: thick, item: r.item });
        off += len;
      }
      box = box.w >= box.h ? { x: box.x + thick, y: box.y, w: box.w - thick, h: box.h } : { x: box.x, y: box.y + thick, w: box.w, h: box.h - thick };
    }
    return out;
  }

  return { theme, drawLineChart, drawCandles, drawDonut, spark, treemap, sliceRange, PALETTE, COLORS: C };
})();
