/* NightDream: a picture of any token, ready to post.
   Drawn here in the browser from the figures on the page, over the same
   eclipse as the site's own share card, with the token's logo in the dark disc. */
window.SHARE = (function () {
  "use strict";
  const W = 1200, H = 630, SUN = { x: 905, y: 318, r: 225 };
  const ver = () => document.querySelector('script[src*="js/share.js"]').src.split("?")[1] || "";
  const load = (src, cross) => new Promise((ok) => {
    const i = new Image(), stop = setTimeout(() => ok(null), 6000);
    if (cross) i.crossOrigin = "anonymous"; // a logo that forbids copying would lock the whole picture
    i.onload = () => { clearTimeout(stop); ok(i); }; i.onerror = () => { clearTimeout(stop); ok(null); };
    i.src = src;
  });
  function fit(c, text, font, size, max) { do { c.font = font.replace("$", size); size -= 2; } while (c.measureText(text).width > max && size > 18); }

  async function draw(t) {
    const fmt = window.ND.fmt, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const c = cv.getContext("2d"), src = window.ND.safeImg(t.image);
    const [bg, logo] = await Promise.all([load("assets/share-token.jpg?" + ver()), src ? load(src, true) : null, document.fonts && document.fonts.load('600 60px "Bodoni Moda"').catch(() => {})]);
    c.fillStyle = "#090b1a"; c.fillRect(0, 0, W, H);
    if (bg) c.drawImage(bg, 0, 0, W, H);
    const shade = c.createLinearGradient(0, 0, 700, 0); shade.addColorStop(0, "rgba(6,7,20,.62)"); shade.addColorStop(0.7, "rgba(6,7,20,.34)"); shade.addColorStop(1, "rgba(6,7,20,0)");
    c.fillStyle = shade; c.fillRect(0, 0, 700, H);

    // the token inside the eclipse
    const r = 118;
    c.save(); c.beginPath(); c.arc(SUN.x, SUN.y, r, 0, 7); c.clip();
    if (logo) c.drawImage(logo, SUN.x - r, SUN.y - r, r * 2, r * 2);
    else { c.fillStyle = "#1a1d3c"; c.fillRect(SUN.x - r, SUN.y - r, r * 2, r * 2); c.fillStyle = "#f0d79a"; c.textAlign = "center"; c.textBaseline = "middle"; fit(c, t.ticker.slice(0, 6), "600 $px Geist, system-ui, sans-serif", 96, r * 1.6); c.fillText(t.ticker.slice(0, 6), SUN.x, SUN.y + 4); }
    c.restore();

    const up = (t.ch24 || 0) >= 0, ink = up ? "#8ff0c4" : "#ff9a82", x = 70;
    c.textAlign = "left"; c.textBaseline = "alphabetic"; c.shadowColor = "rgba(6,7,20,.9)"; c.shadowBlur = 18;
    c.fillStyle = "#fff6e2"; fit(c, t.name, '600 $px "Bodoni Moda", Didot, serif', 74, 560); c.fillText(t.name, x, 140);
    c.fillStyle = "#d9d6e6"; c.font = "500 30px Geist, system-ui, sans-serif"; c.fillText(t.ticker + (t.mcap ? "   Market cap " + fmt.usd(t.mcap) : ""), x, 190);
    c.fillStyle = "#ffffff"; fit(c, fmt.price(t), "600 $px Geist, system-ui, sans-serif", 104, 570); c.fillText(fmt.price(t), x - 4, 318);
    c.fillStyle = ink; c.font = "600 40px Geist, system-ui, sans-serif"; c.fillText(fmt.pct(t.ch24) + " in 24 hours", x, 376);

    // its last seven days
    const v = (t.spark || []).filter(Number.isFinite);
    if (v.length > 2) {
      const lo = Math.min(...v), hi = Math.max(...v), d = hi - lo || 1, at = (i) => [x + (i / (v.length - 1)) * 520, 512 - ((v[i] - lo) / d) * 90];
      const rising = v[v.length - 1] >= v[0], line = rising ? "#8ff0c4" : "#ff9a82";
      c.shadowColor = line; c.shadowBlur = 16; c.strokeStyle = line; c.lineWidth = 4; c.lineJoin = "round"; c.beginPath(); v.forEach((_, i) => (i ? c.lineTo(...at(i)) : c.moveTo(...at(i)))); c.stroke();
      c.shadowColor = "rgba(6,7,20,.9)"; c.shadowBlur = 14;
    }
    c.fillStyle = "#f0d79a"; c.font = "600 28px Geist, system-ui, sans-serif"; c.fillText("nightdream.xyz", x, 578);
    c.fillStyle = "#c9c6d8"; c.font = "500 24px Geist, system-ui, sans-serif"; c.fillText((v.length > 2 ? "Last 7 days, " : "") + new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), x + 220, 578);
    return cv;
  }

  async function open(t) {
    const fmt = window.ND.fmt, box = document.createElement("dialog"), link = "https://nightdream.xyz/#token/" + encodeURIComponent(t.id);
    const words = `${t.name} (${t.ticker}) is at ${fmt.price(t)}, ${fmt.pct(t.ch24)} in 24 hours.`;
    box.className = "share"; box.setAttribute("aria-label", "Share " + t.ticker);
    box.innerHTML = `<div class="share-pic"></div><div class="share-row"><button class="btn btn-primary" data-do="share" type="button" disabled>Share</button><button class="btn" data-do="save" type="button" disabled>Save picture</button><a class="btn" data-do="x" target="_blank" rel="noopener noreferrer">Post on X</a><button class="btn" data-do="close" type="button">Close</button></div>`;
    const q = (k) => box.querySelector(`[data-do=${k}]`);
    q("x").href = "https://x.com/intent/post?text=" + encodeURIComponent(words) + "&url=" + encodeURIComponent(link);
    box.addEventListener("close", () => box.remove());
    box.addEventListener("click", (e) => { if (e.target === box || e.target === q("close")) box.close(); });
    document.body.append(box); box.showModal();
    const cv = await draw(t); cv.setAttribute("role", "img"); cv.setAttribute("aria-label", words); box.querySelector(".share-pic").append(cv);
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
