/* NightDream — the moon.
   The real near side: colour from NASA's Lunar Reconnaissance Orbiter mosaic,
   and the slope of the ground from its laser altimeter, so craters near the
   line between day and night catch the sun and throw shade the way they do
   through a telescope. It has its own small canvas at full screen sharpness;
   the sky behind it is drawn softer. Colour map: RGB. Relief map: how the
   ground tilts east (left half) and north (right half), .5 is level. */
window.MOON = (function () {
  "use strict";
  const PAD = 1.06; // the canvas reaches this many moon radii from the centre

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
uniform sampler2D map, rel; uniform float t, phase, show, turn; uniform vec2 lib;
${CLOUD}
void main(){
  vec2 q = (gl_FragCoord.xy/SIZE*2. - 1.) * PAD;
  float r = length(q);
  float px = 2.*PAD/SIZE;
  float edge = 1. - smoothstep(1. - px*1.6, 1. + px*.2, r);
  if (edge <= 0.) { gl_FragColor = vec4(0.); return; }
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
  c += (dust*.9 + .05) * vec3(.30, .40, .72) * (.15 + .12*(1. - frac)) * night * (.55 + .45*s.z);
  float solid = mix(.80, 1., smoothstep(0., .18, lit));
  // wisps drift in front: they dim the disc a little and glow with it
  float w = veil(q, t);
  c = mix(c, vec3(.62, .52, .52)*(.25 + .75*smoothstep(-.35, .5, dot(vec3(m, v.z), L))), w*.62);
  solid = mix(solid, 1., w*.3);
  gl_FragColor = vec4(c*solid, solid) * edge * show;
}`;

  let cv, gl, U, size = 0, ready = false, failed = false, tick = 0, drawn = 0;

  const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.decoding = "async"; i.src = src; });

  async function mount(canvas, done) {
    cv = canvas;
    const v = (document.currentScript || document.querySelector('script[src*="js/moon.js"]')).src.split("?")[1] || "";
    try {
      const pair = await Promise.all(["assets/moon-color.webp", "assets/moon-relief.webp"].map((f) => load(f + "?" + v)));
      gl = cv.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
      if (!gl) throw new Error("no WebGL here");
      const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      const pr = gl.createProgram();
      gl.attachShader(pr, mk(gl.VERTEX_SHADER, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }"));
      gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, FRAG.replace(/PAD/g, PAD.toFixed(3)).replace("uniform sampler2D", "uniform float SIZE; uniform sampler2D")));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(pr, "a"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      U = {};
      ["SIZE", "map", "rel", "t", "phase", "show", "turn", "lib"].forEach((k) => { U[k] = gl.getUniformLocation(pr, k); });
      const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
      pair.forEach((img, i) => {
        gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texImage2D(gl.TEXTURE_2D, 0, i ? gl.LUMINANCE : gl.RGB, i ? gl.LUMINANCE : gl.RGB, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      });
      gl.uniform1i(U.map, 0); gl.uniform1i(U.rel, 1);
      cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); ready = false; failed = true; done(); });
      ready = true;
    } catch (e) { failed = true; console.warn("moon:", e && e.message ? e.message : "images did not load"); }
    done();
  }

  function place(canvas, r) {
    cv = canvas;
    const css = r * PAD * 2, px = Math.round(Math.min(900, css * Math.min(window.devicePixelRatio || 1, 2.5)));
    cv.style.width = cv.style.height = css + "px";
    if (px !== size) { size = px; cv.width = cv.height = px; }
    place.r = css / 2;
  }
  /* o.x, o.y: the centre, in CSS pixels */
  function draw(o) {
    if (!size) return;
    cv.style.transform = `translate(${(o.x - place.r).toFixed(2)}px,${(o.y - place.r).toFixed(2)}px)`;
    // it turns slowly, so most frames only move the finished picture
    if (!ready || (!o.busy && drawn === size && tick++ % 3)) return;
    drawn = size;
    gl.viewport(0, 0, size, size);
    gl.uniform1f(U.SIZE, size); gl.uniform1f(U.t, o.t); gl.uniform1f(U.phase, o.phase); gl.uniform1f(U.show, o.show);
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
  return { CLOUD, mount, place, draw, phaseAt, describe, get ready() { return ready; }, get failed() { return failed; } };
})();
