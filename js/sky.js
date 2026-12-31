/* NightDream — the opening scene.
   A moonlit sea drawn on the GPU, with every tracked token as a light in it.
   The picture is a chart: a token that gained today is a star above the
   horizon (higher = bigger gain), one that fell is a light sinking below it,
   further right = larger market cap, and the aurora takes its colour from how
   many tokens are up. The moon shows tonight's real phase. */
window.SKY = (function () {
  "use strict";
  const FRAG = `
precision highp float;
uniform vec2 res; uniform float t, hz, mood, phase, mr; uniform vec2 moon, drift;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a*noise(p); p = p*2.03 + 17.; a *= .5; } return v; }
const vec3 MOON = vec3(1., .88, .64);

vec3 sky(vec2 p){
  float y = max(p.y, 0.);
  vec3 c = mix(vec3(.225, .135, .235), vec3(.082, .080, .175), smoothstep(0., .30, y));
  c = mix(c, vec3(.027, .030, .066), smoothstep(.22, .85, y));
  c += vec3(.50, .21, .13) * exp(-y * 15.) * .55;
  // aurora: two folded curtains
  vec3 tint = mix(vec3(.95, .36, .28), vec3(.22, .82, .60), smoothstep(-.5, .5, mood));
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float w = fbm(vec2(p.x*(1.1 + fk*.7) + t*.018 + fk*9., t*.025 + fk*3.));
    float b = y - (.25 + fk*.15 + .30*(w - .5));
    float ray = .45 + .55*noise(vec2(p.x*(13. + fk*8.) + w*9., t*.12));
    float a = exp(-abs(b) * (b > 0. ? 6.5 : 24.)) * ray * smoothstep(.0, .16, y);
    c += mix(tint, vec3(.46, .34, .92), clamp(b*2.8 + fk*.25, 0., 1.)) * a * (.34 - fk*.12);
  }
  float d = length(p - moon);
  c += MOON * (.016/(d*d*3. + .035)) * .55;
  // thin cloud across the horizon
  float cl = smoothstep(.50, .86, fbm(vec2(p.x*1.7 - t*.012, y*11.))) * exp(-y*5.);
  c = mix(c, vec3(.30, .20, .28), cl*.42);
  return c;
}

void main(){
  vec2 uv = gl_FragCoord.xy / res;
  float asp = res.x/res.y;
  vec2 p = vec2(uv.x*asp, uv.y - hz) + drift*.012;
  vec3 c;
  if (p.y > 0.) {
    c = sky(p);
    // field stars
    vec2 g = p*res.y/7.; vec2 id = floor(g); float h = hash(id);
    if (h > .987) {
      vec2 o = fract(g) - .5 - (vec2(hash(id+3.), hash(id+7.)) - .5)*.6;
      float tw = .55 + .45*sin(t*(1. + h*40.) + h*600.);
      c += vec3(.86, .88, 1.) * smoothstep(.22, .0, length(o)) * tw * (h - .987)*62. * smoothstep(.04, .4, p.y);
    }
    // moon
    vec2 m = (p - moon)/mr; float r = length(m);
    if (r < 1.) {
      float z = sqrt(1. - r*r);
      float a = phase*6.28318;
      vec3 L = vec3(sin(a), .12, -cos(a));
      float lit = smoothstep(-.06, .24, dot(vec3(m, z), normalize(L)));
      vec2 s = m/(1. + z*.55);
      float tex = .80 + .34*fbm(s*3.4 + 4.) - .42*smoothstep(.46, .70, fbm(s*2.1 + 11.));
      float edge = smoothstep(1., .965, r);
      c = mix(c, MOON*tex*(.045 + 1.06*lit), edge*(.55 + .45*lit));
    }
  } else {
    float dy = -p.y;
    float dist = 1./(dy*5.2 + .035);
    float x = p.x - asp*.5;
    float swell = fbm(vec2(x*dist*.9 + t*.04, dist*3.1 + t*.35));
    float chop = noise(vec2(x*dist*7., dist*17. + t*1.1));
    float n = (swell - .5)*.9 + (chop - .5)*.35;
    c = sky(vec2(p.x + n*.10, dy*1.05 + abs(n)*.13));
    c *= mix(.72, .30, smoothstep(0., .42, dy));
    c += vec3(.010, .016, .040);
    // moon glitter
    float w = .022 + dy*.42;
    float g = exp(-pow((p.x - moon.x + n*.05)/w, 2.));
    float sp = smoothstep(.56, .82, noise(vec2(x*dist*15., dist*30. + t*1.5))*.6 + swell*.55);
    float illum = .25 + .75*abs(sin(phase*3.14159));
    c += MOON * g * (sp*1.05 + .10) * illum * exp(-dy*1.4);
    c += vec3(.55, .30, .22) * exp(-dy*60.) * .22;
  }
  c += (hash(gl_FragCoord.xy + fract(t)) - .5)/190.; // dither, stops banding
  gl_FragColor = vec4(c, 1.);
}`;

  const HZ_WIDE = 0.36, HZ_TALL = 0.485; // horizon height, from the bottom
  const MR_TALL = 0.118, MX_TALL = 0.68, MY_TALL = 0.335; // the moon on a phone: radius, across, above the horizon
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let host, glc, cv, ctx, tip, gl, U = null;
  let W = 0, H = 0, D = 1, wide = true, visible = true, raf = 0, last = 0, t0 = performance.now();
  let stars = [], mood = 0, moodNow = 0, hover = null, pointer = { x: 0, y: 0, tx: 0, ty: 0 }, born = 0;

  /* Moon age as a fraction of the synodic month: 0 new, .5 full. */
  function moonPhase(now) {
    const days = (now - Date.UTC(2000, 0, 6, 18, 14)) / 86400e3;
    return ((days / 29.530588853) % 1 + 1) % 1;
  }
  const phase = moonPhase(Date.now());

  function initGL() {
    gl = glc.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!gl) return;
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, mk(gl.VERTEX_SHADER, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }"));
    gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.warn("sky shader:", gl.getProgramInfoLog(pr)); gl = null; return; }
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, "a");
    gl.vertexAttribPointer(gl.getAttribLocation(pr, "a"), 2, gl.FLOAT, false, 0, 0);
    U = {};
    ["res", "t", "hz", "mood", "phase", "mr", "moon", "drift"].forEach((k) => { U[k] = gl.getUniformLocation(pr, k); });
  }

  function size() {
    W = host.clientWidth; H = host.clientHeight;
    if (!W || !H) return;
    wide = W > 760;
    D = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = W * D; cv.height = H * D;
    // the sea is soft by nature, so it is rendered below screen resolution
    const q = Math.min(1, Math.sqrt(900000 / (W * H))) * (wide ? 1 : 1.25);
    glc.width = Math.round(W * Math.min(q, D)); glc.height = Math.round(H * Math.min(q, D));
    if (gl) gl.viewport(0, 0, glc.width, glc.height);
    layout();
  }

  /* Soft glow sprites, painted once per colour */
  const sprites = {};
  function sprite(rgb) {
    if (sprites[rgb]) return sprites[rgb];
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.07, `rgba(${rgb},.85)`);
    g.addColorStop(0.18, `rgba(${rgb},.26)`); g.addColorStop(0.5, `rgba(${rgb},.06)`); g.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    return (sprites[rgb] = c);
  }
  const UP = "150,240,203", DOWN = "255,150,124", FLAT = "240,224,190";

  let rows = [];
  function setTokens(tokens) {
    rows = tokens.filter((t) => t.mcap > 0 && Number.isFinite(t.ch24)).sort((a, b) => b.mcap - a.mcap).slice(0, 110);
    if (!rows.length) return;
    const up = rows.filter((t) => t.ch24 > 0.2).length, dn = rows.filter((t) => t.ch24 < -0.2).length;
    mood = up + dn ? (up - dn) / (up + dn) : 0;
    if (!born) born = performance.now();
    layout();
    if (reduce.matches) frame(performance.now());
  }
  function layout() {
    if (!rows.length || !W) return;
    const hzY = H * (1 - (wide ? HZ_WIDE : HZ_TALL));
    const lo = Math.log(rows[rows.length - 1].mcap), hi = Math.log(rows[0].mcap);
    const x0 = wide ? W * 0.44 : W * 0.07, x1 = wide ? W * 0.965 : W * 0.93;
    const upSpan = H * (wide ? 0.46 : 0.41), dnSpan = H * (wide ? HZ_WIDE * 0.62 : 0.085);
    const old = new Map(stars.map((s) => [s.t.id, s]));
    stars = rows.map((t, i) => {
      const k = hi > lo ? (Math.log(t.mcap) - lo) / (hi - lo) : 0.5;
      const m = Math.sqrt(Math.min(Math.abs(t.ch24), 25) / 25);
      const jitter = ((i * 137.5) % 23) - 11;
      const x = x0 + (x1 - x0) * Math.min(1, Math.pow(k, 0.85)) + jitter * (wide ? 1.4 : 0.7) * (1 - k);
      const y = t.ch24 >= 0 ? hzY - 7 - m * upSpan : hzY + 12 + m * dnSpan;
      const o = old.get(t.id);
      return {
        t, tx: x, ty: y, x: o ? o.x : x, y: o ? o.y : hzY,
        r: (wide ? 1 : 0.8) * (7 + 24 * Math.pow(k, 1.7)), seed: (i * 97) % 628 / 100, delay: (1 - k) * 900,
        rgb: Math.abs(t.ch24) < 0.05 ? FLAT : t.ch24 > 0 ? UP : DOWN,
      };
    });
    // label the ones people look for, then the day's biggest moves, where there is room
    // nothing is labelled across the moon's face
    const mr = H * (wide ? 0.13 : MR_TALL);
    const boxes = [{ x: W * (wide ? 0.72 : MX_TALL) - mr, y: hzY - H * (wide ? 0.42 : MY_TALL) - mr, w: mr * 2, h: mr * 2 }];
    const want = [...stars.filter((s) => s.t.ticker === "ADA" || s.t.ticker === "NIGHT"),
      ...stars.slice().sort((a, b) => Math.abs(b.t.ch24) - Math.abs(a.t.ch24)).slice(0, 14),
      ...stars.slice(0, 10)];
    let n = 0;
    for (const s of want) {
      if (s.label || n >= (wide ? 13 : 7)) continue;
      const w = s.t.ticker.length * 8 + 62, right = s.tx + 12 + w < W - 8;
      const b = { x: right ? s.tx + 8 : s.tx - 8 - w, y: s.ty - 11, w, h: 24 };
      if (!wide && (b.x < 4 || s.ty > H - 296)) continue; // never into the headline
      if (boxes.some((q) => b.x < q.x + q.w && q.x < b.x + b.w && b.y < q.y + q.h && q.y < b.y + b.h)) continue;
      boxes.push(b); s.label = right ? 1 : -1; n++;
    }
  }

  /* ——— Trades as shooting stars ———
     A buy streaks up into its token's light. A sell drops from the light into
     the sea and leaves a ripple. New trades jump the queue. */
  let trades = [], told = new Set(), turn = 0, meteor = null, meteor0 = "", nextAt = 0;
  function setTrades(list) {
    trades = list.filter((x) => x.usd >= 5).slice(0, 40);
  }
  function launch(now) {
    if (!trades.length || !stars.length) return;
    let x = trades.find((t) => !told.has(t.id));
    if (!x) { // nothing new: replay the latest ones, not the same token twice running
      for (let i = 0; i < trades.length; i++) { x = trades[turn++ % trades.length]; if (!meteor0 || x.pair !== meteor0) break; }
    }
    meteor0 = x.pair;
    told.add(x.id);
    const names = x.pair.toUpperCase().split("/"), s = stars.find((q) => q.t.ticker.toUpperCase() === names[0]) || stars.find((q) => q.t.ticker.toUpperCase() === names[1]);
    if (!s) return;
    const reach = (wide ? 230 : 130) + 42 * Math.min(4, Math.log10(1 + x.usd)) * (wide ? 1 : 0.6);
    meteor = { x, s, at: now, reach, name: names[0], w: 1.3 + Math.log10(1 + x.usd) * 0.65 };
  }
  function drawMeteor(now) {
    if (!meteor || now - meteor.at > 4400) {
      if (now > nextAt && now - born > 2400) { meteor = null; launch(now); nextAt = now + 4500; }
      if (!meteor) return;
    }
    const m = meteor, s = m.s, buy = m.x.buy, age = now - m.at, hzY = H * (1 - (wide ? HZ_WIDE : HZ_TALL));
    const left = wide ? W * 0.44 : 14, sunk = s.py > hzY; // clear of the headline
    // a buy climbs out of the sea to its token; a sale comes down out of the sky into the water
    const to = buy ? { x: s.px, y: s.py } : { x: s.px, y: sunk ? s.py : hzY + 34 };
    const from = buy ? { x: Math.max(left, s.px - m.reach), y: Math.min(H - 40, Math.max(hzY + 60, s.py + m.reach * 0.55)) }
      : sunk ? { x: Math.max(left, s.px - m.reach * 0.9), y: hzY - m.reach * 0.62 } : { x: s.px, y: s.py };
    const rgb = buy ? UP : DOWN, k = Math.min(1, age / 950), head = 1 - Math.pow(1 - k, 2.2), tail = Math.max(0, age / 1500 - 0.12);
    const at = (q) => ({ x: from.x + (to.x - from.x) * q, y: from.y + (to.y - from.y) * (buy ? q * (1.7 - 0.7 * q) : q * q * 0.5 + q * 0.5) });
    ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round";
    if (tail < 1) {
      const n = 40;
      for (let i = 0; i < n; i++) {
        const a = Math.min(tail + ((head - tail) * i) / n, head), b = Math.min(tail + ((head - tail) * (i + 1)) / n, head);
        if (b <= a) continue;
        const p = at(a), q = at(b);
        ctx.globalAlpha = 1; ctx.strokeStyle = `rgba(${rgb},${((i + 1) / n) ** 1.8 * 0.95})`; ctx.lineWidth = m.w * (0.35 + (0.65 * i) / n) * 1.6;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      }
      const p = at(head), r = 10 + m.w * 5;
      ctx.drawImage(sprite(rgb), p.x - r, p.y - r, r * 2, r * 2);
    }
    const after = Math.max(0, Math.min(1, (age - 850) / 1700));
    if (after > 0 && after < 1) {
      ctx.strokeStyle = `rgba(${rgb},${(1 - after) * 0.8})`; ctx.lineWidth = 1.4;
      for (const lag of [0, 0.28]) {
        const q = Math.max(0, after - lag), r = q * (26 + m.w * 9);
        if (!q) continue;
        ctx.beginPath(); ctx.ellipse(to.x, to.y, r * (buy ? 1 : 1.9), buy ? r : r * 0.36, 0, 0, 7); ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = "source-over";
    const show = Math.min(1, Math.max(0, (age - 500) / 350)) * Math.min(1, Math.max(0, (4500 - age) / 600));
    if (show > 0) {
      const text = `${buy ? "Buy" : "Sell"} ${m.name}`, sum = window.ND.fmt.usd(m.x.usd), when = window.ND.fmt.timeAgo(m.x.at);
      ctx.font = "600 13px Geist, system-ui, sans-serif"; const a = ctx.measureText(text + " ").width, b = ctx.measureText(sum).width;
      ctx.font = "400 12px Geist, system-ui, sans-serif"; const c = ctx.measureText(when).width, bw = Math.max(a + b, c) + 24;
      const x = Math.max(8, Math.min(W - bw - 8, to.x - bw / 2)), y = buy || !wide ? Math.max(8, to.y - 66) : Math.min(H - 52, to.y + 20); // phones keep the text under the sea clear
      ctx.globalAlpha = show; ctx.fillStyle = "rgba(12,13,30,.94)";
      ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, bw, 44, 11); else ctx.rect(x, y, bw, 44); ctx.fill();
      ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.font = "600 13px Geist, system-ui, sans-serif";
      ctx.fillStyle = "#f4efe4"; ctx.fillText(text, x + 12, y + 15);
      ctx.fillStyle = `rgb(${rgb})`; ctx.fillText(sum, x + 12 + a, y + 15);
      ctx.font = "400 12px Geist, system-ui, sans-serif"; ctx.fillStyle = "#b9b6c6"; ctx.fillText(when, x + 12, y + 31);
    }
    ctx.globalAlpha = 1;
  }

  const ease = (k) => 1 - Math.pow(1 - Math.max(0, Math.min(1, k)), 3);
  const pct = (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%";

  function frame(now) {
    const t = (now - t0) / 1000;
    pointer.x += (pointer.tx - pointer.x) * 0.05; pointer.y += (pointer.ty - pointer.y) * 0.05;
    moodNow += (mood - moodNow) * 0.03;
    if (reduce.matches) moodNow = mood;
    const hz = wide ? HZ_WIDE : HZ_TALL, asp = W / H;
    if (gl && U) {
      gl.uniform2f(U.res, glc.width, glc.height);
      gl.uniform1f(U.t, t + 40); gl.uniform1f(U.hz, hz); gl.uniform1f(U.mood, moodNow);
      gl.uniform1f(U.phase, phase); gl.uniform1f(U.mr, wide ? 0.13 : MR_TALL);
      gl.uniform2f(U.moon, asp * (wide ? 0.72 : MX_TALL), wide ? 0.42 : MY_TALL);
      gl.uniform2f(U.drift, pointer.x, pointer.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    ctx.setTransform(D, 0, 0, D, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const age = now - born;
    ctx.globalCompositeOperation = "lighter";
    for (const s of stars) {
      const k = reduce.matches ? 1 : ease((age - s.delay) / 1500);
      s.x += (s.tx - s.x) * 0.09; s.y += (s.ty - s.y) * 0.05;
      if (reduce.matches) { s.x = s.tx; s.y = s.ty; }
      const sunk = s.t.ch24 < 0;
      const bob = Math.sin(t * (sunk ? 1.1 : 0.6) + s.seed) * (sunk ? 2.2 : 1.2);
      s.px = s.x - pointer.x * (4 + s.r * 0.25); s.py = s.y + bob + pointer.y * 3;
      const tw = 0.82 + 0.18 * Math.sin(t * 2.1 + s.seed * 5);
      const r = s.r * (hover === s ? 1.7 : 1) * tw;
      ctx.globalAlpha = k * (sunk ? 0.82 : 1);
      if (sunk) ctx.drawImage(sprite(s.rgb), s.px - r * 1.7, s.py - r * 0.62, r * 3.4, r * 1.24); // flattened by the water
      ctx.drawImage(sprite(s.rgb), s.px - r, s.py - r, r * 2, r * 2);
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.textBaseline = "middle";
    for (const s of stars) {
      if (!s.label && hover !== s) continue;
      const big = s.t.ticker === "ADA" || s.t.ticker === "NIGHT";
      ctx.globalAlpha = reduce.matches ? 1 : ease((age - 1100 - s.delay) / 900);
      ctx.textAlign = s.label === -1 ? "right" : "left";
      const x = s.px + (s.label === -1 ? -12 : 12);
      ctx.font = `600 ${big ? 15 : 13}px Geist, system-ui, sans-serif`;
      ctx.shadowColor = "rgba(8,8,18,.9)"; ctx.shadowBlur = 7;
      const name = s.t.ticker, val = pct(s.t.ch24), wn = ctx.measureText(name).width;
      ctx.fillStyle = "#f4efe4";
      ctx.fillText(name, x, s.py);
      ctx.font = `500 ${big ? 14 : 12.5}px Geist, system-ui, sans-serif`;
      ctx.fillStyle = `rgb(${s.rgb})`;
      ctx.fillText(val, x + (s.label === -1 ? -wn - 6 : wn + 6), s.py);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    if (!reduce.matches) drawMeteor(now);
  }

  function loop(now) {
    raf = 0;
    if (!visible || document.hidden || reduce.matches) return;
    if (now - last > 30) { last = now; frame(now); }
    raf = requestAnimationFrame(loop);
  }
  function wake() {
    if (reduce.matches) { frame(performance.now()); return; }
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(loop);
  }

  function nearest(e, reach) {
    const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    let best = null, bd = reach * reach;
    for (const s of stars) {
      const d = (s.px - x) ** 2 + (s.py - y) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  function showTip(s) {
    if (hover === s) return;
    hover = s;
    host.style.cursor = s ? "pointer" : "";
    tip.hidden = !s;
    if (s) {
      tip.replaceChildren();
      const add = (tag, text, cls) => { const el = document.createElement(tag); el.textContent = text; if (cls) el.className = cls; tip.append(el); };
      add("strong", s.t.name); add("span", window.ND.fmt.price(s.t));
      add("span", pct(s.t.ch24) + " today", s.t.ch24 >= 0 ? "up" : "down");
      add("small", "Market cap " + window.ND.fmt.usd(s.t.mcap));
      const w = 210;
      tip.style.left = Math.max(8, Math.min(W - w - 8, s.px - w / 2)) + "px";
      tip.style.top = (s.py > H * 0.55 ? s.py - 118 : s.py + 22) + "px";
    }
    if (reduce.matches) frame(performance.now());
  }

  function mount(el) {
    host = el;
    glc = host.querySelector(".sky-gl"); cv = host.querySelector(".sky-stars"); tip = host.querySelector(".sky-tip");
    ctx = cv.getContext("2d");
    try { initGL(); } catch (_) { gl = null; }
    if (!gl) host.classList.add("no-gl"); // CSS paints a still sky instead
    glc.addEventListener("webglcontextlost", (e) => { e.preventDefault(); gl = null; host.classList.add("no-gl"); });
    new ResizeObserver(() => { size(); wake(); if (reduce.matches && W) frame(performance.now()); }).observe(host);
    new IntersectionObserver((en) => { visible = en[0].isIntersecting; wake(); }).observe(host);
    document.addEventListener("visibilitychange", wake);
    host.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") {
        pointer.tx = (e.clientX / innerWidth - 0.5) * 2; pointer.ty = (e.clientY / innerHeight - 0.5) * 2;
        showTip(e.target.closest("a,button") ? null : nearest(e, 26));
      }
    });
    host.addEventListener("pointerleave", () => { pointer.tx = pointer.ty = 0; showTip(null); });
    host.addEventListener("click", (e) => {
      if (e.target.closest("a,button")) return;
      const s = nearest(e, 30);
      if (!s) { showTip(null); return; }
      // touch: first tap reads the star, second opens it
      if (window.matchMedia("(hover: none)").matches && hover !== s) { showTip(s); return; }
      location.hash = "#token/" + encodeURIComponent(s.t.id);
    });
    size(); wake();
  }
  return { mount, setTokens, setTrades, moonPhase };
})();
