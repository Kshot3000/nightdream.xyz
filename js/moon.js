/* NightDream — the moon.
   The real near side: colour from NASA's Lunar Reconnaissance Orbiter mosaic,
   and the slope of the ground from its laser altimeter, so craters near the
   line between day and night catch the sun and throw shade the way they do
   through a telescope. Its canvas covers the screen, so the moon can travel as
   the page scrolls, but only the square around it is ever drawn. Colour map: RGB. Relief map: how the
   ground tilts east (left half) and north (right half), .5 is level. */
window.MOON = (function () {
  "use strict";
  const PAD = 1.03, CROWN = 2.5; // how far from the centre to draw, in radii: the disc, and the corona in an eclipse

  // thin cloud, shared with the sky so wisps run unbroken across the moon's edge
  const CLOUD = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a*noise(p); p = p*2.03 + 17.; a *= .5; } return v; }
// q: moon radii from the moon's centre
float veil(vec2 q, float t){
  float a = fbm(vec2(q.x*.55 - t*.022, q.y*2.1 + q.x*.35));
  float band = exp(-pow((q.y + .62 + .16*sin(q.x*.8 + t*.03))/.42, 2.)) + .45*exp(-pow((q.y - 1.05)/.5, 2.));
  return smoothstep(.40, .82, a) * band;
}`;

  const FRAG = `
precision highp float;
uniform sampler2D map, rel; uniform float t, phase, show, turn, rad, ecl, near; uniform vec2 lib, cen;
${CLOUD}
void main(){
  vec2 q = (gl_FragCoord.xy - cen)/rad;
  float r = length(q);
  float px = 1./rad;
  // the sun's corona, seen only when the moon stands in front of it
  vec3 crown = vec3(0.);
  if (ecl > 0. && r > .97) {
    float o = max(0., r - 1.), f = atan(q.y, q.x);
    vec2 d = q/r;
    float ray = fbm(d*2.6 + vec2(t*.012, 4.)), fine = noise(vec2(f*26. + ray*3., o*1.2 - t*.05));
    float arms = pow(.35 + .95*ray, 3.)*(.75 + .5*fine);
    crown = vec3(1., .93, .84)*arms*(exp(-o*2.9)*.85 + exp(-o*11.)*.7) + vec3(1., .42, .36)*exp(-o*70.)*.8 + vec3(1., .96, .9)*exp(-o*34.)*.55;
    crown *= ecl*smoothstep(CROWN, CROWN*.55, r)*smoothstep(.985, 1.004, r);
  }
  float edge = 1. - smoothstep(1. - px*1.6, 1. + px*.2, r);
  if (edge <= 0.) { gl_FragColor = vec4(crown*show, 0.); return; }
  // turn the disc so north leans, as it does above a real horizon
  float cs = cos(turn), sn = sin(turn);
  vec2 m = mat2(cs, -sn, sn, cs) * q; m *= min(1., .9985/max(r, .0001));
  vec3 v = vec3(m, sqrt(max(0., 1. - dot(m, m))));
  // libration: the moon rocks a few degrees, which is what makes it read as a ball
  vec3 s = v;
  s.xz = mat2(cos(lib.x), sin(lib.x), -sin(lib.x), cos(lib.x)) * s.xz;
  s.yz = mat2(cos(lib.y), sin(lib.y), -sin(lib.y), cos(lib.y)) * s.yz;
  float over = length(s.xy); if (s.z < 0.) s.xy /= over;
  s.z = max(s.z, 0.);
  vec2 uv = vec2(s.x, -s.y)*.4941 + .5;
  vec3 alb = texture2D(map, uv).rgb;
  if (near > 0.) { // seen from low above: ground the maps are too coarse to hold
    float g = fbm(s.xy*46.) - .5, h = noise(s.xy*150.) - .5;
    alb *= 1. + near*(g*.34 + h*.14);
  }
  vec2 tilt = vec2(texture2D(rel, vec2(uv.x*.5, uv.y)).r, texture2D(rel, vec2(uv.x*.5 + .5, uv.y)).r)*2. - 1.;
  float cl = sqrt(max(.0004, 1. - s.y*s.y)), so = s.x/cl, co = s.z/cl;
  vec3 east = vec3(co, 0., -so), north = vec3(-s.y*so, cl, -s.y*co);
  float a = phase*6.28318;
  vec3 L = normalize(vec3(sin(a), .05, -cos(a)));
  float flatSun = dot(s, L);
  // low sun makes long shadows: relief counts most beside the terminator
  float k = mix(1.35, .55, smoothstep(.0, .75, flatSun));
  vec3 n = normalize(s + (east*tilt.x + north*tilt.y)*k);
  float sun = max(0., dot(n, L)) * smoothstep(-.10, .05, flatSun);
  float see = max(.06, s.z);
  // moon dust scatters light straight back, so the disc stays bright right to its edge
  float lit = sun/(sun + see*.55 + .10)*1.28;
  lit = mix(lit, sun, .30);
  vec3 dust = pow(alb, vec3(1.15))*1.9 + .10;
  vec3 c = dust * lit * vec3(1.50, 1.36, 1.14);
  c = 1. - exp(-c*2.15);
  c = mix(c, c*vec3(1.05, .93, .74), smoothstep(.5, -1.1, q.y)*.75);  // lower air warms the lower limb
  // earthshine: sunlight off the Earth, faint and blue, on the night side
  float frac = .5 - .5*cos(a);
  float night = 1. - smoothstep(.0, .25, lit);
  night *= 1. - ecl*.8;
  c += (dust*.9 + .05) * vec3(.30, .40, .72) * (.15 + .12*(1. - frac)) * night * (.55 + .45*s.z);
  float solid = max(ecl, mix(.80, 1., smoothstep(0., .18, lit)));
  // wisps drift in front: they dim the disc a little and glow with it
  float w = ecl + near > 0. ? 0. : veil(q, t);
  c = mix(c, vec3(.62, .52, .52)*(.25 + .75*smoothstep(-.35, .5, dot(vec3(m, v.z), L))), w*.62);
  solid = mix(solid, 1., w*.3);
  gl_FragColor = vec4(mix(crown, c*solid, edge), solid*edge) * show;
}`;

  let cv, gl, U, D = 1, ready = false, failed = false, tick = 0, drawn = "", fine = 0;

  const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.decoding = "async"; i.src = src; });

  function paint(img, i) {
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, i ? gl.LUMINANCE : gl.RGB, i ? gl.LUMINANCE : gl.RGB, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  }
  /* A sharper surface, fetched only by those who scroll far enough to see it up close. */
  function closer() {
    if (fine || !ready || (navigator.connection && navigator.connection.saveData)) return;
    fine = 1;
    load("assets/moon-color-2k.webp?" + ver()).then((img) => { if (ready && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 2048) { paint(img, 0); drawn = ""; } }).catch(() => {});
  }
  const ver = () => document.querySelector('script[src*="js/moon.js"]').src.split("?")[1] || "";

  async function mount(canvas, done) {
    cv = canvas;
    const v = ver();
    try {
      const pair = await Promise.all(["assets/moon-color.webp", "assets/moon-relief.webp"].map((f) => load(f + "?" + v)));
      gl = cv.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
      if (!gl) throw new Error("no WebGL here");
      const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      const pr = gl.createProgram();
      gl.attachShader(pr, mk(gl.VERTEX_SHADER, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }"));
      gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, FRAG.replace(/CROWN/g, CROWN.toFixed(2))));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(pr, "a"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      U = {};
      ["map", "rel", "t", "phase", "show", "turn", "lib", "cen", "rad", "ecl", "near"].forEach((k) => { U[k] = gl.getUniformLocation(pr, k); });
      pair.forEach((img, i) => paint(img, i));
      gl.uniform1i(U.map, 0); gl.uniform1i(U.rel, 1);
      cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); ready = false; failed = true; done(); });
      ready = true;
    } catch (e) { failed = true; console.warn("moon:", e && e.message ? e.message : "images did not load"); }
    done();
  }

  function size() {
    if (!cv) return;
    const w = innerWidth, h = cv.clientHeight || innerHeight;
    D = Math.min(devicePixelRatio || 1, 2.5, Math.sqrt(3.2e6 / (w * h))) * [1, 0.74, 0.55, 0.42][window.FLIGHT.q];
    const a = Math.round(w * D), b = Math.round(h * D);
    if (cv.width !== a || cv.height !== b) { cv.width = a; cv.height = b; drawn = ""; }
  }
  /* o: where the moon is on the screen (x, y, r in CSS pixels) and how it is lit */
  function draw(o) {
    if (!ready) return;
    if (!cv.width || cv.width === 300) size();
    const on = o.show > 0.002 && o.y + o.r * (o.ecl ? CROWN : PAD) > 0 && o.y - o.r * (o.ecl ? CROWN : PAD) < cv.height / D;
    const key = on ? [o.x, o.y, o.r, o.phase, o.show, o.ecl, o.turn].map((v) => v.toFixed(2)).join() : "off";
    if (!on) { if (drawn !== "off") { gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); drawn = "off"; } return; }
    if (drawn === key && !o.busy && tick++ % 3) return; // it turns slowly, so a resting moon needs few frames
    drawn = key;
    const reach = o.r * (o.ecl ? CROWN : PAD) * D, x = o.x * D, y = cv.height - o.y * D;
    gl.viewport(0, 0, cv.width, cv.height);
    gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(Math.floor(x - reach), Math.floor(y - reach), Math.ceil(reach * 2) + 1, Math.ceil(reach * 2) + 1);
    gl.uniform2f(U.cen, x, y); gl.uniform1f(U.rad, o.r * D);
    gl.uniform1f(U.t, o.t % 4000); gl.uniform1f(U.phase, o.phase); gl.uniform1f(U.show, o.show); gl.uniform1f(U.ecl, o.ecl || 0); gl.uniform1f(U.near, o.near || 0);
    gl.uniform1f(U.turn, o.turn); gl.uniform2f(U.lib, o.lib[0], o.lib[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const SYNODIC = 29.530588853;
  /* Moon age as a fraction of the synodic month: 0 new, .5 full. */
  function phaseAt(now) { const d = (now - Date.UTC(2000, 0, 6, 18, 14)) / 86400e3; return ((d / SYNODIC) % 1 + 1) % 1; }
  function describe(p) {
    const names = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
    // the four named moments last about two days; the stretches between them fill the rest
    const q = Math.round(p * 4) / 4, near = Math.abs(p - q) < 0.034;
    const name = names[near ? (q * 8) % 8 : Math.floor(p * 4) * 2 + 1];
    return { name, lit: Math.round((0.5 - 0.5 * Math.cos(p * 2 * Math.PI)) * 100), full: Math.round(((1.5 - p) % 1) * SYNODIC) };
  }
  return { CLOUD, mount, size, draw, closer, phaseAt, describe, get ready() { return ready; }, get failed() { return failed; } };
})();
