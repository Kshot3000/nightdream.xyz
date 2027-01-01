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
uniform vec2 res; uniform float t, hz, mood, phase, mr, plain, glow; uniform vec2 moon, drift;
${window.MOON.CLOUD}
const vec3 MOON = vec3(1., .90, .70);

float above = 1., cov = 1.; // cov: how much of the night sky behind is hidden by lit air
vec3 sky(vec2 p){
  float y = max(p.y, 0.);
  vec3 c = mix(vec3(.225, .135, .235), vec3(.082, .080, .175), smoothstep(0., .30, y));
  c = mix(c, vec3(.027, .030, .066), smoothstep(.22, .85, y));
  c += vec3(.50, .21, .13) * exp(-y * 15.) * .55;
  cov = above > 0. ? mix(1., .10, smoothstep(.0, .36, y)) : 1.;
  c *= cov;
  // aurora: two folded curtains
  vec3 tint = mix(vec3(.95, .36, .28), vec3(.22, .82, .60), smoothstep(-.5, .5, mood));
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float w = fbm(vec2(p.x*(1.1 + fk*.7) + t*.018 + fk*9., t*.025 + fk*3.));
    float b = y - (.25 + fk*.15 + .30*(w - .5));
    float ray = .45 + .55*noise(vec2(p.x*(13. + fk*8.) + w*9., t*.12));
    float a = exp(-abs(b) * (b > 0. ? 6.5 : 24.)) * ray * smoothstep(.0, .16, y);
    c += mix(tint, vec3(.46, .34, .92), clamp(b*2.8 + fk*.25, 0., 1.)) * a * (.27 - fk*.10);
  }
  // moonlight in the air: a tight corona, a wide soft bloom, and the faint ring ice crystals make
  vec2 q = (p - moon)/mr; float d = length(q);
  vec2 sunward = vec2(.955, -.296)*sign(sin(phase*6.28318)); // leans with the disc
  float side = mix(smoothstep(-.35, 1., dot(q/max(d, .001), sunward)), .75, max(glow*glow, smoothstep(1.3, 3.6, d)*.6));
  float out1 = max(0., d - 1.);
  float air = (exp(-out1*7.)*.34 + exp(-out1*1.7)*.24)*(.06 + 1.25*side) + .11/(1. + d*d*.22);
  air *= mix(1., mix(.25, 1., smoothstep(.93, 1.02, d)), above); // the disc itself stays dark where the sun isn't
  c += mix(MOON, vec3(.50, .52, .92), smoothstep(.6, 4.5, d)*.75) * air * (.30 + .85*glow);
  c += vec3(.62, .60, .80) * (exp(-pow((d - 2.55)/.055, 2.)) + .5*exp(-max(0., d - 2.55)*3.)*step(2.55, d)) * .032 * (.4 + glow);
  if (d < 4.) c += mix(vec3(.50, .38, .46), MOON, exp(-out1*1.1)) * veil(q, t) * (exp(-out1*1.25)*.42 + .03) * (.35 + glow) * smoothstep(.0, .12, y) * smoothstep(4., 3., d) * smoothstep(.95, 1.02, d);
  // thin cloud across the horizon
  float cl = smoothstep(.50, .86, fbm(vec2(p.x*1.7 - t*.012, y*11.))) * exp(-y*5.);
  c = mix(c, vec3(.30, .20, .28), cl*.42); cov = mix(cov, 1., cl*.42);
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
    if (h > .987 && length(p - moon) > mr) {
      vec2 o = fract(g) - .5 - (vec2(hash(id+3.), hash(id+7.)) - .5)*.6;
      float tw = .55 + .45*sin(t*(1. + h*40.) + h*600.);
      c += vec3(.86, .88, 1.) * smoothstep(.22, .0, length(o)) * tw * (h - .987)*62. * smoothstep(.04, .4, p.y);
    }
    // moon
    vec2 m = (p - moon)/mr; float r = length(m);
    if (r < 1. && plain > 0.) {
      float z = sqrt(1. - r*r);
      float a = phase*6.28318;
      vec3 L = vec3(sin(a), .12, -cos(a));
      float lit = smoothstep(-.06, .24, dot(vec3(m, z), normalize(L)));
      vec2 s = m/(1. + z*.55);
      float tex = .80 + .34*fbm(s*3.4 + 4.) - .42*smoothstep(.46, .70, fbm(s*2.1 + 11.));
      float edge = smoothstep(1., .965, r);
      c = mix(c*.4, MOON*tex*(.045 + .80*lit), edge*(.55 + .45*lit)*plain);
    }
  } else {
    float dy = -p.y;
    float dist = 1./(dy*5.2 + .035);
    float x = p.x - asp*.5;
    float swell = fbm(vec2(x*dist*.9 + t*.04, dist*3.1 + t*.35));
    float chop = noise(vec2(x*dist*7., dist*17. + t*1.1));
    float n = (swell - .5)*.9 + (chop - .5)*.35;
    above = 0.; 
    c = sky(vec2(p.x + n*.10, dy*1.05 + abs(n)*.13));
    c *= mix(.72, .30, smoothstep(0., .42, dy));
    c += vec3(.010, .016, .040);
    // moon glitter
    float w = mr*.30 + dy*.42;
    float g = exp(-pow((p.x - moon.x + n*.05)/w, 2.));
    float sp = smoothstep(.56, .82, noise(vec2(x*dist*15., dist*30. + t*1.5))*.6 + swell*.55);
    float illum = .30 + .95*glow;
    c += MOON * g * (sp*1.15 + .09) * illum * exp(-dy*1.4);
    c += vec3(.34, .33, .52) * exp(-pow((p.x - moon.x)/(w*3.6), 2.)) * (.10 + .16*chop) * illum * exp(-dy*3.);
    c += vec3(.55, .30, .22) * exp(-dy*60.) * .22;
  }
  c += (hash(gl_FragCoord.xy + fract(t)) - .5)/190.; // dither, stops banding
  gl_FragColor = vec4(c, p.y > 0. ? clamp(cov, 0., 1.) : 1.);
}`;

  const HZ_WIDE = 0.36, HZ_TALL = 0.555; // horizon height, from the bottom
  // the moon: radius, across, above the horizon (radius and height as a share of the scene's height)
  const AT = { wide: { r: 0.182, x: 0.735, y: 0.405 }, tall: { r: 0.136, x: 0.66, y: 0.283 } }, LEAN = -0.30;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let host, track, glc, cv, ctx, tip, gl, U = null;
  let W = 0, H = 0, D = 1, wide = true, visible = true, raf = 0, last = 0, t0 = performance.now();
  let stars = [], mood = 0, moodNow = 0, hover = null, pointer = { x: 0, y: 0, tx: 0, ty: 0 }, born = 0;

  const phase = window.MOON.phaseAt(Date.now());
  let moon = { x: 0, y: 0, r: 0 }, moonc, sweep = { at: 0, from: phase > 0.5 ? 0.985 : 0.015, to: phase, ms: 3200 };
  /* The phase being shown: the light sweeps in when the page opens, and runs a whole month when the moon is tapped. */
  function phaseNow(now) {
    if (reduce.matches || !sweep.at) return sweep.at || reduce.matches ? phase : sweep.from;
    const k = Math.min(1, (now - sweep.at) / sweep.ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    return (sweep.from + (sweep.to - sweep.from) * e + 1) % 1;
  }

  function initGL() {
    gl = glc.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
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
    ["res", "t", "hz", "mood", "phase", "mr", "moon", "drift", "plain", "glow"].forEach((k) => { U[k] = gl.getUniformLocation(pr, k); });
  }

  function size() {
    W = host.clientWidth; H = host.clientHeight;
    if (!W || !H) return;
    wide = W > 760;
    D = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = W * D; cv.height = H * D;
    // the sea is soft by nature, so it is rendered below screen resolution
    const q = Math.min(1, Math.sqrt(900000 / (W * H))) * (wide ? 1 : 1.25) * [1, 0.8, 0.62, 0.48][window.FLIGHT.q];
    glc.width = Math.round(W * Math.min(q, D)); glc.height = Math.round(H * Math.min(q, D));
    if (gl) gl.viewport(0, 0, glc.width, glc.height);
    const a = wide ? AT.wide : AT.tall;
    moon = { x: W * a.x, y: H * (1 - (wide ? HZ_WIDE : HZ_TALL) - a.y), r: H * a.r };
    window.MOON.size();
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
      let x = x0 + (x1 - x0) * Math.min(1, Math.pow(k, 0.85)) + jitter * (wide ? 1.4 : 0.7) * (1 - k);
      const y = t.ch24 >= 0 ? hzY - 7 - m * upSpan : hzY + 12 + m * dnSpan;
      // no light sits on the moon's face: it steps sideways, so its height still tells the truth
      const rim = moon.r * 1.1 + 6, up = y - moon.y;
      if (Math.abs(up) < rim) { const half = Math.sqrt(rim * rim - up * up); if (Math.abs(x - moon.x) < half) x = x < moon.x || moon.x + half > W - 8 ? moon.x - half : moon.x + half; }
      const o = old.get(t.id);
      return {
        t, tx: x, ty: y, x: o ? o.x : x, y: o ? o.y : hzY,
        r: (wide ? 1 : 0.8) * (7 + 24 * Math.pow(k, 1.7)), seed: (i * 97) % 628 / 100, delay: (1 - k) * 900,
        rgb: Math.abs(t.ch24) < 0.05 ? FLAT : t.ch24 > 0 ? UP : DOWN,
      };
    });
    // label the ones people look for, then the day's biggest moves, where there is room
    // nothing is labelled across the moon's face
    const boxes = [{ x: moon.x - moon.r, y: moon.y - moon.r, w: moon.r * 2, h: moon.r * 2 }];
    const want = [...stars.filter((s) => s.t.ticker === "ADA" || s.t.ticker === "NIGHT"),
      ...stars.slice().sort((a, b) => Math.abs(b.t.ch24) - Math.abs(a.t.ch24)).slice(0, 14),
      ...stars.slice(0, 10)];
    let n = 0;
    for (const s of want) {
      if (s.label || n >= (wide ? 13 : 7)) continue;
      const w = s.t.ticker.length * 8 + 62, right = s.tx + 12 + w < W - 8;
      const b = { x: right ? s.tx + 8 : s.tx - 8 - w, y: s.ty - 11, w, h: 24 };
      if (!wide && (b.x < 4 || s.ty > H - 400)) continue; // never into the headline
      if (boxes.some((q) => b.x < q.x + q.w && q.x < b.x + b.w && b.y < q.y + q.h && q.y < b.y + b.h)) continue;
      boxes.push(b); s.label = right ? 1 : -1; n++;
    }
  }

  /* ——— Trades as shooting stars ———
     A buy streaks up into its token's light. A sell drops from the light into
     the sea and leaves a ripple. New trades jump the queue. */
  let trades = [], told = new Set(), turn = 0, card = null, meteor = null, meteor0 = "", nextAt = 0;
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
      card = { x, y, w: bw, a: show };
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
    const hz0 = wide ? HZ_WIDE : HZ_TALL;
    if ((window.MOON.ready || window.MOON.failed) && !sweep.at) sweep.at = now;
    const ph = phaseNow(now), come = reduce.matches || window.MOON.failed ? 1 : sweep.at ? Math.min(1, (now - (sweep.first || (sweep.first = now))) / 1400) : 0;
    // where the moon rests on this scene; the flight moves it from there as the page scrolls
    const rest = {
      busy: reduce.matches || now - sweep.at < sweep.ms + 100 || now - sweep.first < 1600 || Math.abs(pointer.tx - pointer.x) + Math.abs(pointer.ty - pointer.y) > 0.01,
      t: t + 40, phase: ph, show: come, turn: LEAN, ecl: 0, near: 0, x: moon.x - pointer.x * 0.012 * H, y: moon.y + pointer.y * 0.012 * H, r: moon.r,
      lib: reduce.matches ? [0, 0] : [Math.sin(t * 0.11) * 0.075 + pointer.x * 0.09, Math.sin(t * 0.083 + 1) * 0.055 - pointer.y * 0.07],
    };
    const { m, lift, up } = window.FLIGHT.hero(rest, W, H);
    window.MOON.draw(m);
    const sky = { x: m.x, y: m.y - m.top, r: m.r };
    const hz = hz0 - up * (hz0 + 0.42); // lifting off: the sea falls away below
    glc.style.opacity = lift > 0.7 ? 1 - Math.min(1, (lift - 0.7) / 0.2) : 1;
    if (gl && U && lift < 0.9) {
      gl.uniform2f(U.res, glc.width, glc.height);
      gl.uniform1f(U.t, t + 40); gl.uniform1f(U.hz, hz); gl.uniform1f(U.mood, moodNow);
      gl.uniform1f(U.phase, m.phase); gl.uniform1f(U.mr, sky.r / H); gl.uniform1f(U.plain, window.MOON.failed ? 1 : 0);
      gl.uniform1f(U.glow, (0.5 - 0.5 * Math.cos(m.phase * 2 * Math.PI)) * come);
      gl.uniform2f(U.moon, sky.x / H + pointer.x * 0.012, 1 - hz - sky.y / H + pointer.y * 0.012);
      gl.uniform2f(U.drift, pointer.x, pointer.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    ctx.setTransform(D, 0, 0, D, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const shown = 1 - Math.min(1, lift / 0.26);
    cv.style.opacity = shown;
    if (shown <= 0) return;
    if (lift > 0) ctx.translate(0, up * H * 1.1);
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
      const wide1 = s.t.ticker.length * 9 + 62, lx = s.label === -1 ? s.px - 12 - wide1 : s.px + 12;
      // a trade's card takes the space of the names it lands on
      const under = card && lx < card.x + card.w && card.x < lx + wide1 && s.py - 9 < card.y + 44 && card.y < s.py + 9 ? 1 - card.a : 1;
      ctx.globalAlpha = (reduce.matches ? 1 : ease((age - 1100 - s.delay) / 900)) * under;
      if (!under) continue;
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
    card = null;
    if (!reduce.matches && tip.dataset.moon !== "1") drawMeteor(now);
  }

  function loop(now) {
    raf = 0;
    if (!visible || document.hidden || reduce.matches) return;
    if (now - last > (window.FLIGHT.moving ? 12 : 30)) { last = now; frame(now); }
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
    hover = s; tip.dataset.moon = "";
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

  const onMoon = (e) => { if (window.FLIGHT.lift > 0.03) return false; const b = cv.getBoundingClientRect(); return Math.hypot(e.clientX - b.left - moon.x, e.clientY - b.top - moon.y) < moon.r; };
  const hideMoon = () => { tip.hidden = true; tip.dataset.moon = ""; meteor = null; };
  function showMoon() {
    hover = null; tip.dataset.moon = "1"; const d = window.MOON.describe(phase);
    tip.hidden = false; tip.replaceChildren();
    const add = (tag, text) => { const el = document.createElement(tag); el.textContent = text; tip.append(el); };
    add("strong", "Tonight: " + d.name.toLowerCase()); add("span", d.lit + "% lit");
    add("small", d.full > 1 ? `Full moon in about ${d.full} days` : "Full moon about now");
    tip.style.left = Math.max(8, Math.min(W - 218, moon.x - 105)) + "px"; tip.style.top = Math.min(H - 120, moon.y + moon.r + 14) + "px";
    if (!reduce.matches && window.MOON.ready) { const now = performance.now(); if (now - sweep.at > sweep.ms) sweep = { at: now, from: phase, to: phase + 1, ms: 7000, first: sweep.first }; }
    clearTimeout(showMoon.t); showMoon.t = setTimeout(() => { if (tip.dataset.moon === "1") hideMoon(); }, 7400);
  }

  function mount(el) {
    host = el; track = el.closest(".sky-track") || el;
    glc = host.querySelector(".sky-gl"); moonc = host.querySelector(".sky-moon"); cv = host.querySelector(".sky-stars"); tip = host.querySelector(".sky-tip");
    ctx = cv.getContext("2d");
    try { initGL(); } catch (_) { gl = null; }
    if (!gl) host.classList.add("no-gl"); // CSS paints a still sky instead
    glc.addEventListener("webglcontextlost", (e) => { e.preventDefault(); gl = null; host.classList.add("no-gl"); });
    new ResizeObserver(() => { size(); wake(); if (reduce.matches && W) frame(performance.now()); }).observe(host);
    new IntersectionObserver((en) => { visible = en[0].isIntersecting; wake(); }).observe(track);
    document.addEventListener("visibilitychange", wake);
    host.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") {
        pointer.tx = (e.clientX / innerWidth - 0.5) * 2; pointer.ty = (e.clientY / innerHeight - 0.5) * 2;
        const s = e.target.closest("a,button") ? null : nearest(e, 26); showTip(s);
        if (!s) host.style.cursor = onMoon(e) ? "pointer" : "";
      }
    });
    host.addEventListener("pointerleave", () => { pointer.tx = pointer.ty = 0; showTip(null); });
    host.addEventListener("click", (e) => {
      if (e.target.closest("a,button")) return;
      const s = nearest(e, 30);
      if (!s && onMoon(e)) { showMoon(); return; }
      if (!s) { showTip(null); hideMoon(); return; }
      // touch: first tap reads the star, second opens it
      if (window.matchMedia("(hover: none)").matches && hover !== s) { showTip(s); return; }
      location.hash = "#token/" + encodeURIComponent(s.t.id);
    });
    size(); wake();
    window.MOON.mount(moonc, wake);
  }
  return { mount, size, setTokens, setTrades, moonPhase: window.MOON.phaseAt };
})();
