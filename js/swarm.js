/* NightDream: one swarm of light behind every page.
   A single WebGL canvas lives for the whole visit. Changing page doesn't swap a
   picture, it re-forms the same particles into a new body, and each body is built
   from that page's own figures:
     markets    a crown of light, one beam per token, green up and coral down
     activity   a double helix, buys on one strand and sales on the other
     tvl        a tide whose crest is Cardano's value locked over time
     dex        rings around a moon, as thick as each exchange's liquidity
     staking    a golden globe, one flare per pool, as large as its stake
     governance a chamber, seats coloured by the votes cast
     midnight   a crescent shedding dust
     token      the token's own seven days
   Scrolling lets go of the shape and the particles drift off as stars. */
window.SWARM = (function () {
  const VERT = `
attribute vec3 a, b, ca, cb; attribute vec4 r;
uniform float k, t, scatter, fade, wave, px, burst; uniform vec2 res, center; uniform float scale; uniform vec3 turn;
varying vec3 vc; varying float va;
void main(){
  float q = clamp(k*1.7 - r.z*.7, 0., 1.); q = q*q*(3. - 2.*q);
  vec3 p = mix(a, b, q);
  float mid = sin(q*3.14159);
  // while re-forming, particles ride a loose vortex instead of a straight line
  vec3 w = vec3(sin(p.y*3.1 + t*.9 + r.x*6.3), cos(p.x*2.7 - t*.7 + r.y*6.3), sin(p.z*3.3 + r.z*6.3 + t));
  p += w*mid*(.34 + burst*.4);
  p += w*.012;
  p.y += wave*(sin(p.x*4.2 + t*1.15 + p.z*2.) + .6*sin(p.x*7.1 - t*.8 + p.z*5.));
  float cy = cos(turn.x), sy = sin(turn.x); p.xz = mat2(cy, -sy, sy, cy)*p.xz;
  float cx = cos(turn.y), sx = sin(turn.y); p.yz = mat2(cx, -sx, sx, cx)*p.yz;
  float cz = cos(turn.z), sz = sin(turn.z); p.xy = mat2(cz, -sz, sz, cz)*p.xy;
  float persp = 3.4/(3.4 - p.z);
  vec2 s = center + vec2(p.x, -p.y)*persp*scale;
  // let go: each particle has a place among the stars, and falls toward it at its own pace
  vec2 star = vec2(fract(r.x*7.31 + r.y*3.7 + t*.0016*(r.z + .3)), fract(r.y*5.17 + r.w*2.9 - t*.0022*(r.x + .3)))*res;
  float g = clamp(scatter*1.6 - r.w*.6, 0., 1.); g = g*g*(3. - 2.*g);
  s = mix(s, star, g);
  gl_Position = vec4(s.x/res.x*2. - 1., 1. - s.y/res.y*2., 0., 1.);
  float tw = .72 + .28*sin(t*(1.2 + r.x*2.) + r.y*40.);
  gl_PointSize = px*(1.1 + 2.9*r.w*r.w*r.w*r.w)*mix(persp, 1., g)*(1. + mid*.5);
  vc = mix(ca, cb, q);
  va = tw*fade*mix(clamp(.25 + persp*.55, 0., 1.4), step(.8, r.x)*.55, g);
}`;
  const FRAG = `
precision mediump float; varying vec3 vc; varying float va;
void main(){ float d = length(gl_PointCoord - .5)*2.; float s = max(0., 1. - d); gl_FragColor = vec4(vc*(s*s*.85 + smoothstep(.45, 0., d)*.6)*va, 0.); }`;

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const C = { up: [.36, .98, .70], down: [1, .43, .30], moon: [1, .83, .50], blue: [.38, .60, 1], ice: [.78, .90, 1], violet: [.66, .50, 1], dim: [.30, .32, .52], rose: [1, .48, .62], teal: [.28, .88, .92] };
  const RINGS = [C.moon, C.up, C.blue, C.down, C.violet, C.teal, C.rose, C.dim];
  let cv, gl, U, N = 0, draw = 0, W = 0, H = 0, D = 1, raf = 0, last = 0, t0 = performance.now();
  let pos, col, posB, colB, buf = {}, k = 1, from = 0, cur = null, key = "", slow = 0;
  const pose = { turn: [0, .3, 0], wave: 0, scale: 1 };
  let yaw = 0, ptr = { x: 0, y: 0, tx: 0, ty: 0 };

  /* a steady pseudo-random stream, so a shape looks the same each time */
  function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 >>> 0), ((s ^ (s >>> 13)) >>> 0) / 4294967296); }
  const tint = (c, m) => [c[0] * m, c[1] * m, c[2] * m];
  const mixc = (a, b, m) => a.map((v, i) => v + (b[i] - v) * m);
  /* picks an index with probability proportional to its weight */
  function picker(weights) {
    const sum = []; let s = 0;
    for (const w of weights) sum.push((s += Math.max(0, w)));
    return (u) => { const x = u * s; let i = 0; while (i < sum.length - 1 && sum[i] < x) i++; return i; };
  }
  function onSphere(R) { const z = R() * 2 - 1, f = R() * 6.2832, q = Math.sqrt(1 - z * z); return [q * Math.cos(f), z, q * Math.sin(f)]; }
  /* value of a series at 0…1, scaled to 0…1 */
  function curve(v) {
    const lo = Math.min(...v), hi = Math.max(...v), d = hi - lo || 1;
    return (x) => { const f = Math.max(0, Math.min(1, x)) * (v.length - 1), i = Math.floor(f), j = Math.min(i + 1, v.length - 1); return (v[i] + (v[j] - v[i]) * (f - i) - lo) / d; };
  }

  const SHAPES = {
    markets: { spin: .16, tilt: .40, scale: .94, make(d) {
      const T = d && d.length ? d : Array.from({ length: 44 }, (_, i) => Math.sin(i * 1.7) * 6), n = T.length;
      const hs = T.map((c) => .1 + .95 * Math.sqrt(Math.min(Math.abs(c), 18) / 18)), pick = picker(hs.map((h) => h + .05));
      return (R) => {
        if (R() < .13) { const f = R() * 6.2832, q = 1 + (R() - .5) * .05; return [Math.cos(f) * q, 0, Math.sin(f) * q, tint(C.moon, .8)]; }
        const i = pick(R()), f = (i / n) * 6.2832, u = Math.pow(R(), .8), up = T[i] >= 0, w = .026 * (1.25 - u);
        return [Math.cos(f) + (R() - .5) * w * 2, (up ? 1 : -.72) * u * hs[i], Math.sin(f) + (R() - .5) * w * 2, tint(up ? C.up : C.down, .45 + .75 * u)];
      };
    } },
    activity: { spin: .5, tilt: .1, roll: 1.02, scale: 1.12, make(d) {
      const share = d ? d.share : .5, beads = d ? d.beads : [], pick = beads.length ? picker(beads.map((b) => b.w)) : null;
      const at = (y, buy, q) => { const f = y * 4.6 + (buy ? 0 : Math.PI); return [Math.cos(f) * .46 * q, y * 1.35, Math.sin(f) * .46 * q]; };
      return (R) => {
        const y = R() * 2 - 1, u = R();
        if (u < .2) { const step = Math.round(y * 15) / 15, q = R() * 2 - 1, p = at(step, true, q); return [...p, tint(q > 0 ? C.up : C.down, .4)]; }
        if (pick && u < .5) { const b = beads[pick(R())], p = at(b.y, b.buy, 1), s = .03 + .1 * b.w, o = onSphere(R), z = Math.cbrt(R()) * s; return [p[0] + o[0] * z, p[1] + o[1] * z, p[2] + o[2] * z, tint(b.buy ? C.up : C.down, 1.2)]; }
        const buy = R() < share, p = at(y, buy, 1 + (R() - .5) * .16);
        return [p[0], p[1] + (R() - .5) * .05, p[2] + (R() - .5) * .07, tint(buy ? C.up : C.down, .5 + R() * .5)];
      };
    } },
    tvl: { sway: .3, tilt: .44, wave: .028, scale: 1, make(d) {
      const f = curve(d && d.length > 1 ? d : Array.from({ length: 40 }, (_, i) => Math.sin(i / 5) + 2));
      return (R) => {
        const x = R(), z = (R() + R() + R()) / 1.5 - 1, h = f(x) * (1 - Math.abs(z) * .75), shore = R() < .3;
        return [(x - .5) * 3, -.42 + h * (shore ? R() : 1), shore ? .02 : z * .95, mixc(tint(C.blue, .55), C.ice, Math.pow(h, 1.4) * .9)];
      };
    } },
    dex: { spin: .22, tilt: 1.02, roll: -.28, scale: 1.08, make(d) {
      const L = d && d.length ? d : [5, 3, 2, 1, 1], tot = L.reduce((a, b) => a + b, 0), w = L.map((v) => .035 + .24 * (v / tot)), pick = picker(L.map((v) => v / tot + .05));
      const r0 = []; let r = .46; w.forEach((q) => { r0.push(r); r += q + .045; });
      const fit = 1.2 / r;
      return (R) => {
        if (R() < .24) { const o = onSphere(R), lit = Math.max(0, o[0] * .7 + o[1] * .2 + o[2] * .7); return [o[0] * .29, o[1] * .29, o[2] * .29, tint(C.moon, .15 + lit)]; }
        const i = pick(R()), a = R() * 6.2832 + Math.sin(R() * 6.28) * .5, q = (r0[i] + R() * w[i]) * fit;
        return [Math.cos(a) * q, (R() - .5) * .02, Math.sin(a) * q, tint(RINGS[Math.min(i, RINGS.length - 1)], .55 + .5 * Math.pow(.5 + .5 * Math.sin(a * 2 + i), 2))];
      };
    } },
    staking: { spin: .2, tilt: .3, scale: .98, make(d) {
      const L = d && d.length ? d : Array.from({ length: 150 }, () => ({ s: .6, over: false })), n = L.length, pick = picker(L.map((p) => p.s + .1));
      const spot = L.map((_, i) => { const y = 1 - (2 * (i + .5)) / n, q = Math.sqrt(1 - y * y), f = i * 2.39996; return [Math.cos(f) * q, y, Math.sin(f) * q]; });
      return (R) => {
        if (R() < .22) { const o = onSphere(R); return [o[0] * .84, o[1] * .84, o[2] * .84, tint(C.moon, .22)]; }
        const i = pick(R()), c = spot[i], u = Math.pow(R(), 1.6), o = onSphere(R), s = .045 * L[i].s * (1 - u * .7), h = .84 + u * .3 * L[i].s;
        return [c[0] * h + o[0] * s, c[1] * h + o[1] * s, c[2] * h + o[2] * s, tint(L[i].over ? C.down : C.moon, .55 + .6 * (1 - u))];
      };
    } },
    governance: { sway: .34, tilt: .74, scale: 1.05, make(d) {
      const v = d || { yes: 1, no: 1, abstain: 1 }, tot = v.yes + v.no + v.abstain || 1, y = v.yes / tot, ab = v.abstain / tot;
      return (R) => {
        if (R() < .1) { const o = onSphere(R), z = Math.cbrt(R()) * .1; return [o[0] * z, -.32 + o[1] * z, .3 + o[2] * z, tint(C.moon, 1.1)]; }
        const row = Math.floor(R() * 9), rad = .42 + row * .092, seats = Math.round(rad * 46), s = (Math.floor(R() * seats) + .5) / seats, a = Math.PI * (1 - s), o = onSphere(R), z = Math.cbrt(R()) * .021;
        const c = s < y ? C.up : s < y + ab ? C.violet : C.down;
        return [Math.cos(a) * rad * 1.12 + o[0] * z, -.36 + row * .1 + o[1] * z, .3 - Math.sin(a) * rad + o[2] * z, tint(c, .6 + row * .06)];
      };
    } },
    midnight: { sway: .22, tilt: .06, scale: .98, make() {
      return (R) => {
        if (R() < .2) { const y = R(); return [-.2 + (R() - .5) * (.5 + y * 1.4), -.5 - y * 1.1, (R() - .5) * .8, tint(mixc(C.moon, C.violet, y), .9 - y * .6)]; }
        for (let i = 0; i < 12; i++) { const o = onSphere(R), lit = -o[0] * .82 + o[1] * .16 + o[2] * .22; if (lit > .22 || R() < .035) return [o[0] * .86, o[1] * .86 + .12, o[2] * .86, lit > .22 ? mixc(tint(C.moon, .6 + lit * .8), C.ice, .18) : tint(C.violet, .5)]; }
        return [-.86, .12, 0, C.moon];
      };
    } },
    portfolio: { sway: .5, tilt: .08, scale: 1, make() { // Cardano's mark: circles thinning outward
      const dots = [];
      [[.25, .118, 0], [.47, .082, 30], [.54, .062, 0], [.72, .05, 30], [.79, .056, 0], [1.0, .036, 30]].forEach(([rad, s, off], ring) => { for (let i = 0; i < 6; i++) { const f = ((i * 60 + off) * Math.PI) / 180; dots.push([Math.cos(f) * rad, Math.sin(f) * rad, s, ring]); } });
      const pick = picker(dots.map((q) => q[2] * q[2]));
      return (R) => { const q = dots[pick(R())], o = onSphere(R); return [q[0] + o[0] * q[2], q[1] + o[1] * q[2], o[2] * q[2], mixc(tint(C.blue, .85), C.ice, .25 + .6 * Math.max(0, o[2] * .6 + o[1] * .5))]; };
    } },
    watchlist: { sway: .6, tilt: .05, scale: .95, make() {
      const P = Array.from({ length: 11 }, (_, i) => { const f = Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? .42 : 1; return [Math.cos(f) * q, Math.sin(f) * q]; });
      return (R) => { const i = Math.floor(R() * 10), u = R(), inn = R() < .45 ? 1 : Math.sqrt(R()), x = P[i][0] + (P[i + 1][0] - P[i][0]) * u, y = P[i][1] + (P[i + 1][1] - P[i][1]) * u; return [x * inn, y * inn, (R() - .5) * .34 * (1 - inn * .7), tint(C.moon, .4 + .7 * inn)]; };
    } },
    token: { sway: .3, tilt: .2, wave: .008, scale: 1, make(d) {
      const f = curve(d && d.v.length > 1 ? d.v : [1, 1.2, 1.1, 1.4, 1.3]), c = !d || d.up ? C.up : C.down;
      return (R) => { const x = R(), h = f(x) * .95, u = R(), line = u < .46, y = line ? 1 : Math.pow(R(), .55); return [(x - .5) * 2.9, -.45 + h * y, line ? (R() - .5) * .05 : (R() - .5) * .5, line ? mixc(c, [1, 1, 1], .25) : tint(c, .12 + .42 * y * y)]; };
    } },
    overview: { sway: .12, tilt: .34, wave: .085, scale: 1, ambient: true, make() {
      return (R) => { const x = R() * 2 - 1, z = R() * 2 - 1, g = Math.exp(-Math.pow(x * 2.2 - .5, 2)); return [x * 2.6, 0, z * 1.5, mixc(tint(C.violet, .5), C.moon, g * .9)]; };
    } },
  };

  function init() {
    gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: "low-power" });
    if (!gl) return false;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn("swarm:", gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, "precision highp float;" + VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return false;
    gl.useProgram(pr);
    U = {}; ["k", "t", "scatter", "fade", "wave", "px", "burst", "res", "center", "scale", "turn"].forEach((n) => { U[n] = gl.getUniformLocation(pr, n); });
    N = draw = innerWidth < 760 ? 11000 : 22000;
    pos = new Float32Array(N * 3); posB = new Float32Array(N * 3); col = new Float32Array(N * 3); colB = new Float32Array(N * 3);
    const R = rng(7), r = new Float32Array(N * 4).map(() => R());
    for (let i = 0; i < N * 3; i++) { posB[i] = (R() - .5) * 5; colB[i] = .1; } // the first shape gathers out of the dark
    for (const [n, arr, size] of [["a", pos, 3], ["b", posB, 3], ["ca", col, 3], ["cb", colB, 3], ["r", r, 4]]) {
      buf[n] = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf[n]); gl.bufferData(gl.ARRAY_BUFFER, arr, n === "r" ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
      const loc = gl.getAttribLocation(pr, n); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.clearColor(0, 0, 0, 0);
    return true;
  }
  function put(n, arr) { gl.bindBuffer(gl.ARRAY_BUFFER, buf[n]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr); }

  /* name: a shape. data: what it is built from. id: changes when the data does. */
  function show(name, data, id) {
    const next = name + "|" + (id == null ? "" : id);
    if (!gl || !SHAPES[name] || next === key) return;
    const again = cur === SHAPES[name];
    // whatever is on screen becomes the starting point, even mid-change
    for (let i = 0; i < N * 3; i++) { pos[i] += (posB[i] - pos[i]) * k; col[i] += (colB[i] - col[i]) * k; }
    cur = SHAPES[name]; key = next;
    const make = cur.make(data), R = rng(name.length * 7919 + 13);
    for (let i = 0; i < N; i++) { const p = make(R); posB[i * 3] = p[0]; posB[i * 3 + 1] = p[1]; posB[i * 3 + 2] = p[2]; colB.set(p[3], i * 3); }
    put("a", pos); put("b", posB); put("ca", col); put("cb", colB);
    k = reduce.matches ? 1 : 0; from = performance.now(); pose.burst = again ? 0 : 1;
    wake();
  }

  function size() {
    W = innerWidth; H = cv.clientHeight || innerHeight; D = Math.min(devicePixelRatio || 1, W < 760 ? 1.75 : 1.5) * (slow > 1 ? .7 : 1);
    cv.width = Math.round(W * D); cv.height = Math.round(H * D);
    if (gl) gl.viewport(0, 0, cv.width, cv.height);
  }
  /* the opening scene covers this canvas completely, so there is nothing to draw */
  const hidden = () => document.hidden || !cur || (cur.ambient && scrollY < 40);

  function frame(now) {
    const t = (now - t0) / 1000, wide = W > 900, dt = Math.min(.05, (now - last) / 1000 || .016);
    k = reduce.matches ? 1 : Math.min(1, (now - from) / 1900);
    const go = reduce.matches ? 1 : Math.min(1, dt * 3.2), to = (a, b) => a + (b - a) * go;
    ptr.x += (ptr.tx - ptr.x) * .06; ptr.y += (ptr.ty - ptr.y) * .06;
    if (cur.spin) yaw += cur.spin * dt; else yaw = to(Math.atan2(Math.sin(yaw), Math.cos(yaw)), Math.sin(t * .35) * (cur.sway || 0));
    pose.turn = [yaw + ptr.x * .25, to(pose.turn[1], -(cur.tilt || 0) + ptr.y * .12), to(pose.turn[2], cur.roll || 0)];
    pose.wave = to(pose.wave, cur.wave || 0); pose.scale = to(pose.scale, cur.scale);
    const amb = !!cur.ambient, s = amb ? 0 : Math.max(0, Math.min(1, scrollY / (H * .62)));
    const base = wide ? Math.min(250, W * .17) : Math.min(148, W * .36);
    gl.uniform1f(U.k, k); gl.uniform1f(U.t, t % 4000); gl.uniform1f(U.burst, pose.burst || 0);
    gl.uniform1f(U.scatter, s); gl.uniform1f(U.fade, amb ? .5 : 1 - s * .45); gl.uniform1f(U.wave, pose.wave);
    gl.uniform1f(U.px, D * (wide ? 2.5 : 2.3)); gl.uniform2f(U.res, W, H);
    gl.uniform2f(U.center, amb ? W * .5 : wide ? W * .73 : W * .5, amb ? H * .72 : (wide ? (cur === SHAPES.token ? 236 : 318) : 238) - scrollY * .85);
    gl.uniform1f(U.scale, amb ? Math.max(W * .42, 300) : base * pose.scale); gl.uniform3f(U.turn, ...pose.turn);
    gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.POINTS, 0, draw);
  }
  let late = 0;
  function loop(now) {
    raf = 0;
    if (hidden()) return;
    if (now - last >= 30) {
      // a phone that can't keep up gets fewer particles, then fewer pixels
      late = late * .95 + (now - last > 58 && now - last < 400 ? .05 : 0);
      if (late > .5 && slow < 2) { slow++; late = 0; draw = Math.round(draw * .6); size(); }
      frame(now); last = now;
    }
    raf = requestAnimationFrame(loop);
  }
  function wake() {
    if (!gl || !W || hidden()) return;
    if (reduce.matches) { frame(performance.now()); return; }
    if (!raf) raf = requestAnimationFrame(loop);
  }
  function mount(canvas) {
    cv = canvas;
    try { if (!init()) gl = null; } catch (_) { gl = null; }
    if (!gl) { cv.remove(); document.body.classList.add("no-swarm"); return; }
    cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); gl = null; cv.hidden = true; document.body.classList.add("no-swarm"); });
    size();
    let w = innerWidth;
    addEventListener("resize", () => { if (innerWidth !== w || innerWidth > 900) { w = innerWidth; size(); wake(); } }); // a phone's address bar must not restart it
    addEventListener("scroll", wake, { passive: true });
    document.addEventListener("visibilitychange", wake);
    addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") { ptr.tx = e.clientX / W - .5; ptr.ty = e.clientY / H - .5; } }, { passive: true });
  }
  return { mount, show, SHAPES, rng };
})();
