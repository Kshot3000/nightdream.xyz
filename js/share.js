/* NightDream: a picture of any token, ready to post.
   Drawn here in the browser from the figures on the page, as one big card in
   the token's own logo colour. */
window.SHARE = (function () {
  "use strict";
  const W = 1200, H = 630, F = "$px Gabarito, system-ui, sans-serif";
  const load = (src, cross) => new Promise((ok) => {
    const i = new Image(), stop = setTimeout(() => ok(null), 6000);
    if (cross) i.crossOrigin = "anonymous"; // a logo that forbids copying would lock the whole picture
    i.onload = () => { clearTimeout(stop); ok(i); }; i.onerror = () => { clearTimeout(stop); ok(null); };
    i.src = src;
  });
  function fit(c, text, font, size, max) { do { c.font = font.replace("$", size); size -= 2; } while (c.measureText(text).width > max && size > 18); }

  async function draw(t, look) {
    const fmt = window.ND.fmt, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const c = cv.getContext("2d"), src = look.logo, x = 70, r = 190, cx = 950, cy = 250;
    const [logo] = await Promise.all([src ? load(src, /^https/.test(src)) : null, document.fonts && document.fonts.load("800 60px Gabarito").catch(() => {})]);
    c.fillStyle = look.bg; c.fillRect(0, 0, W, H);

    // the logo, large, in a white ring
    c.fillStyle = "#fff"; c.beginPath(); c.arc(cx, cy, r + 14, 0, 7); c.fill();
    c.save(); c.beginPath(); c.arc(cx, cy, r, 0, 7); c.clip();
    if (logo) { const k = t.unit === "lovelace" ? 1.3 : 2; c.drawImage(logo, cx - (r * k) / 2, cy - (r * k) / 2, r * k, r * k); }
    else { c.fillStyle = look.bg; c.fillRect(cx - r, cy - r, r * 2, r * 2); c.fillStyle = look.ink; c.textAlign = "center"; c.textBaseline = "middle"; fit(c, t.ticker.slice(0, 6), "800 " + F, 150, r * 1.6); c.fillText(t.ticker.slice(0, 6), cx, cy + 6); }
    c.restore();

    // its last seven days along the foot
    const v = (t.spark || []).filter(Number.isFinite);
    c.strokeStyle = c.fillStyle = look.ink; c.textAlign = "left"; c.textBaseline = "alphabetic";
    if (v.length > 2) {
      const lo = Math.min(...v), d = Math.max(...v) - lo || 1, at = (i) => [(i / (v.length - 1)) * (W + 20) - 10, 530 - ((v[i] - lo) / d) * 96], line = new Path2D(), area = new Path2D();
      v.forEach((_, i) => { line.lineTo(...at(i)); area.lineTo(...at(i)); }); area.lineTo(W + 10, H); area.lineTo(-10, H); area.closePath();
      c.globalAlpha = 0.16; c.fill(area); c.globalAlpha = 1; c.lineWidth = 9; c.lineJoin = c.lineCap = "round"; c.stroke(line);
    }
    c.fillStyle = look.ink;
    fit(c, t.name, "700 " + F, 62, 600); c.fillText(t.name, x, 112);
    fit(c, fmt.pct(t.ch24), "800 " + F, 168, 620); c.fillText(fmt.pct(t.ch24), x - 8, 270);
    fit(c, fmt.price(t), "700 " + F, 62, 600); c.fillText(fmt.price(t), x, 350);
    c.font = "600 30px Gabarito, system-ui, sans-serif"; c.fillText("24 hours" + (t.mcap ? ", market cap " + fmt.usd(t.mcap) : ""), x, 396);
    c.font = "700 32px Gabarito, system-ui, sans-serif"; c.fillText("nightdream.xyz", x, 594);
    c.textAlign = "right"; c.font = "600 26px Gabarito, system-ui, sans-serif"; c.fillText((v.length > 2 ? "Last 7 days, " : "") + new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), W - x, 594);
    return cv;
  }

  async function open(t, look) {
    const fmt = window.ND.fmt, box = document.createElement("dialog"), link = "https://nightdream.xyz/#token/" + encodeURIComponent(t.id);
    const words = `${t.name} (${t.ticker}) is at ${fmt.price(t)}, ${fmt.pct(t.ch24)} in 24 hours.`;
    box.className = "share"; box.setAttribute("aria-label", "Share " + t.ticker);
    box.innerHTML = `<div class="share-pic"></div><div class="share-row"><button class="btn btn-primary" data-do="share" type="button" disabled>Share</button><button class="btn" data-do="save" type="button" disabled>Save picture</button><a class="btn" data-do="x" target="_blank" rel="noopener noreferrer">Post on X</a><button class="btn" data-do="close" type="button">Close</button></div>`;
    const q = (k) => box.querySelector(`[data-do=${k}]`);
    q("x").href = "https://x.com/intent/post?text=" + encodeURIComponent(words) + "&url=" + encodeURIComponent(link);
    box.addEventListener("close", () => box.remove());
    box.addEventListener("click", (e) => { if (e.target === box || e.target === q("close")) box.close(); });
    document.body.append(box); box.showModal();
    const cv = await draw(t, look); cv.setAttribute("role", "img"); cv.setAttribute("aria-label", words); box.querySelector(".share-pic").append(cv);
    const blob = await new Promise((ok) => { try { cv.toBlob(ok, "image/png"); } catch (_) { ok(null); } });
    if (!blob) return;
    const name = `nightdream-${t.ticker.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`, file = new File([blob], name, { type: "image/png" });
    const can = navigator.canShare && navigator.canShare({ files: [file] });
    q("share").hidden = !can; q("share").disabled = q("save").disabled = false; if (!can) q("save").classList.add("btn-primary");
    q("share").addEventListener("click", () => navigator.share({ files: [file], text: words + " " + link }).catch(() => {}));
    q("save").addEventListener("click", () => { const a = document.createElement("a"), u = URL.createObjectURL(blob); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 4000); });
  }
  return { draw, open };
})();
