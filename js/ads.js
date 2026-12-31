/* NightDream.xyz — advertising layer (AdSense LIVE since 2026-09-27).
 *
 * Publisher: ca-pub-3316742664595468 (verified).
 * The AdSense library tag + google-adsense-account meta tag live in <head>
 * (index.html) per Google's instructions; this loader only fills the slots.
 * It injects the library tag itself ONLY as a fallback if <head> lacks it —
 * never load adsbygoogle.js twice.
 * /ads.txt: google.com, pub-3316742664595468, DIRECT, f08c47fec0942fa0
 *
 * Ad slots are plain containers; this loader injects the AdSense tag + <ins> units.
 * Keep slots out of the way of charts/tables so layout never jumps (CLS-safe:
 * slots reserve min-height only when ads are enabled).
 */
(function () {
  "use strict";

  var ADS_CLIENT = "ca-pub-3316742664595468"; // AdSense publisher ID (live)

  // Per-slot ad unit IDs (created in AdSense 2026-09-27).
  var AD_UNITS = {
    "ov-top": "3123419917",
    "ov-bottom": "8156254747",
    "mk-top": "6843173077",
    "tk-bottom": "6634280358",
    "ft-top": "6027027266",
  };

  function fill(el) {
    var key = el.getAttribute("data-ad");
    var ins = document.createElement("ins");
    ins.className = "adsbygoogle";
    ins.style.display = "block";
    ins.setAttribute("data-ad-client", ADS_CLIENT);
    if (AD_UNITS[key]) ins.setAttribute("data-ad-slot", AD_UNITS[key]);
    ins.setAttribute("data-ad-format", "auto");
    ins.setAttribute("data-full-width-responsive", "true");
    var label = document.createElement("span");
    label.className = "ad-label";
    label.textContent = "Advertisement";
    el.appendChild(label);
    el.appendChild(ins);
    el.classList.add("ad-live");
    // No ad came back: give the space back instead of leaving an empty box.
    new MutationObserver(function () {
      el.classList.toggle("ad-none", ins.getAttribute("data-ad-status") === "unfilled");
    }).observe(ins, { attributes: true, attributeFilter: ["data-ad-status"] });
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {}
  }

  /* Fill a slot only once its page is open. AdSense measures the slot when it is
     requested, so asking while the page is hidden (width 0) always failed. */
  function setupSlots() {
    var slots = [].slice.call(document.querySelectorAll(".ad-slot[data-ad]"));
    function sweep() {
      slots = slots.filter(function (el) {
        var page = el.closest(".section");
        if (page && !page.classList.contains("visible")) return true;
        fill(el);
        return false;
      });
    }
    sweep();
    window.addEventListener("hashchange", function () { setTimeout(sweep, 400); });
  }

  function ready() {
    if (!ADS_CLIENT) return; // ads disabled until a publisher ID is configured
    // The AdSense library tag lives in <head> (see index.html). Only inject it
    // here as a fallback if some page forgot it — never load it twice.
    var existing = document.querySelector(
      'script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]');
    if (existing) {
      // Wait for the library: with an ad blocker it never loads, and no slot opens.
      if (window.adsbygoogle && window.adsbygoogle.loaded) setupSlots();
      else existing.addEventListener("load", setupSlots);
      return;
    }

    var s = document.createElement("script");
    s.async = true;
    s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" +
      encodeURIComponent(ADS_CLIENT);
    s.crossOrigin = "anonymous";
    s.onload = setupSlots;
    document.head.appendChild(s);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ready);
  } else {
    ready();
  }
})();
